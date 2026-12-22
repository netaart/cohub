import { COHUB_BILLING_USAGE_TYPES, type BillingCreditGrantStatus, type BillingOperations } from "@cohub/billing";
import { randomUUID } from "node:crypto";
import { isPaidCreditGrant } from "./space-wallet/policy.js";
import { SPACE_WALLET_TRANSFER_USAGE_TYPE } from "./space-wallet/transfer-policy.js";

const OUTGOING_USAGE_TYPES = [SPACE_WALLET_TRANSFER_USAGE_TYPE, COHUB_BILLING_USAGE_TYPES.giftSend];
const LOCK_TTL_MS = 5 * 60_000;
const UNLOCK_SCRIPT = "if redis.call('GET', KEYS[1]) == ARGV[1] then return redis.call('DEL', KEYS[1]) end return 0";

export type BalanceTransferRedis = {
  get(key: string): Promise<string | null>;
  set(key: string, value: string, px: "PX", ttl: number, nx: "NX"): Promise<unknown>;
  eval(script: string, numKeys: number, ...args: (string | number)[]): Promise<unknown>;
};

export type BalanceTransferGuard = () => Promise<void>;

const isLive = (grant: BillingCreditGrantStatus) => grant.status === "active" && grant.availableNow !== false;

// Lapsed subscription periods keep only what was spent from them.
function keptUsd(grant: BillingCreditGrantStatus) {
  if (isLive(grant) || grant.status === "depleted") return grant.originalAmountUsd ?? grant.remainingAmountUsd;
  if (grant.status === "revoked") return 0;
  return (grant.usageConsumedAmountUsd ?? 0) + (grant.settledOverageAmountUsd ?? 0);
}

export function transferableUsd(netUsd: number, grants: BillingCreditGrantStatus[], transferredUsd: number): number {
  let remaining = 0;
  let kept = 0;
  for (const grant of grants) {
    if (!isPaidCreditGrant(grant)) continue;
    if (isLive(grant)) remaining += grant.remainingAmountUsd;
    kept += keptUsd(grant);
  }
  const available = Math.min(remaining, kept - transferredUsd, netUsd);
  return Math.max(0, Math.floor(available * 100) / 100);
}

export async function balanceTransferAllowance(
  billing: Pick<BillingOperations, "getCreditStatus" | "listCreditGrants" | "sumTransactions">,
  userId: string,
): Promise<number> {
  const [credit, purchased, subscribed, ...totals] = await Promise.all([
    billing.getCreditStatus({ userId, grants: "none" }),
    billing.listCreditGrants({ userId, grantKind: "purchased" }),
    billing.listCreditGrants({ userId, grantKind: "plan_period" }),
    ...OUTGOING_USAGE_TYPES.map((usageType) => billing.sumTransactions({ userId, usageType })),
  ]);
  const transferred = totals.reduce((sum, total) => sum + total.consumeUsd - total.reversalUsd, 0);
  return transferableUsd(credit.netUsd, [...purchased, ...subscribed], transferred);
}

export async function withBalanceTransferLock<T>(
  redis: BalanceTransferRedis,
  userId: string,
  busy: () => Error,
  run: (guard: BalanceTransferGuard) => Promise<T>,
): Promise<T> {
  // The key predates gifts; keeping it lets Space transfers and gifts exclude each other across deploys.
  const key = `space-wallet:transfer-lock:${userId}`;
  const token = randomUUID();
  if (!await redis.set(key, token, "PX", LOCK_TTL_MS, "NX")) throw busy();
  try {
    return await run(async () => {
      if (await redis.get(key) !== token) throw busy();
    });
  } finally {
    await redis.eval(UNLOCK_SCRIPT, 1, key, token).catch(() => undefined);
  }
}

export function isPermanentBillingError(error: unknown): boolean {
  const status = (error as { status?: unknown } | null)?.status;
  return typeof status === "number" && status >= 400 && status < 500 && status !== 408 && status !== 429;
}
