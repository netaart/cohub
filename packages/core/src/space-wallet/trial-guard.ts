import { createBillingConversionIntent, type BillingAccessDecision, type BillingCreditGrantStatus, type BillingOperations, type BillingUsageGateInput } from "@cohub/billing";
import { sessionTurns, spaces } from "@cohub/db";
import { and, eq } from "drizzle-orm";
import type { PostgresJsDatabase } from "drizzle-orm/postgres-js";
import { promptAuthAppId } from "../sessions/prompt-auth.js";
import { isPurchasedOrderGrant } from "./policy.js";

type Log = (message: string, context: Record<string, unknown>) => void;

export type TrialCreditRequest = Pick<BillingUsageGateInput, "userId" | "spaceId" | "appId" | "turnId" | "source">;

export type TrialCreditGuard = {
  allows(request: TrialCreditRequest): Promise<boolean>;
  forget(userId: string): Promise<void>;
};

export type TrialCreditCache = {
  get(key: string): Promise<string | null>;
  set(key: string, value: string, mode: "EX", seconds: number): Promise<unknown>;
  del(key: string): Promise<unknown>;
};

const PAID_TTL_SECONDS = 7 * 24 * 60 * 60;
const UNPAID_TTL_SECONDS = 60;
const MAX_CACHED_OWNERS = 1024;

export const isPaidCreditGrant = (grant: Pick<BillingCreditGrantStatus, "grantKind" | "sourceType">) =>
  isPurchasedOrderGrant(grant) || (grant.grantKind === "plan_period" && grant.sourceType === "subscription_paid_period");

export function trialCreditBlocked(source: string, netUsd: number): Extract<BillingAccessDecision, { status: "blocked" }> {
  return {
    status: "blocked",
    code: "billing_credit_limit_exceeded",
    balanceState: netUsd > 0 ? "positive" : netUsd < 0 ? "negative" : "zero",
    netUsd,
    conversion: createBillingConversionIntent({
      level: "hard",
      reason: "trial_credit_owner_only",
      source,
      audience: "free",
      title: "Free credit works in your own Spaces",
      message: "Free signup credit can only be used in Spaces you own. Add credits, or ask the owner to fund this Space's wallet.",
    }),
  };
}

export function createTrialCreditGuard(input: {
  db: PostgresJsDatabase<Record<string, unknown>>;
  billing: Pick<BillingOperations, "getCreditStatus">;
  cache: TrialCreditCache;
  info?: Log;
  warn?: Log;
}): TrialCreditGuard {
  const { db, billing, cache } = input;
  const owners = new Map<string, string | null>();

  async function ownerOf(spaceId: string) {
    if (owners.has(spaceId)) return owners.get(spaceId) ?? null;
    const [row] = await db.select({ userUuid: spaces.userUuid }).from(spaces).where(eq(spaces.id, spaceId)).limit(1);
    const oldest = owners.keys().next().value;
    if (owners.size >= MAX_CACHED_OWNERS && oldest) owners.delete(oldest);
    owners.set(spaceId, row?.userUuid ?? null);
    return row?.userUuid ?? null;
  }

  const paidKey = (userId: string) => `billing:trial-credit:paid:${userId}`;

  async function hasPaid(userId: string) {
    const key = paidKey(userId);
    const cached = await cache.get(key).catch(() => null);
    if (cached !== null) return cached === "1";
    const credit = await billing.getCreditStatus({ userId, grants: "all", createCustomer: false });
    const paid = credit.groups.some((group) => group.grants.some(isPaidCreditGrant));
    await cache.set(key, paid ? "1" : "0", "EX", paid ? PAID_TTL_SECONDS : UNPAID_TTL_SECONDS).catch(() => undefined);
    return paid;
  }

  // Only agent Turns carry server-written prompt auth; the user must have started the Turn.
  async function turnAppId(turnId: string, userId: string, spaceId: string) {
    const [row] = await db.select({ meta: sessionTurns.meta }).from(sessionTurns)
      .where(and(eq(sessionTurns.id, turnId), eq(sessionTurns.userUuid, userId), eq(sessionTurns.executionKind, "agent"))).limit(1);
    const context = (row?.meta as { context?: { auth?: unknown } } | null | undefined)?.context;
    return promptAuthAppId(context?.auth, spaceId);
  }

  return {
    async allows(request) {
      const { userId, spaceId } = request;
      if (!spaceId) return true;
      try {
        if (await ownerOf(spaceId) === userId) return true;
        if (await hasPaid(userId)) return true;
        const appId = request.appId ?? (request.turnId ? await turnAppId(request.turnId, userId, spaceId) : null);
        if (appId) {
          input.info?.("[TrialCredit] allowed through an App", { userId, spaceId, appId, source: request.source });
          return true;
        }
        input.info?.("[TrialCredit] blocked", { userId, spaceId, source: request.source });
        return false;
      } catch (error) {
        input.warn?.("[TrialCredit] check failed; allowing", { userId, spaceId, source: request.source, error });
        return true;
      }
    },
    async forget(userId) {
      await cache.del(paidKey(userId)).catch(() => undefined);
    },
  };
}
