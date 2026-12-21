import {
  BillingAccessBlockedError,
  COHUB_BILLING_TOKEN_TYPES,
  createBillingConversionIntent,
  type BillingAccessDecision,
  type BillingOperations,
  type SpaceWalletBillingOperations,
} from "@cohub/billing";
import type { GenerationReserveHold } from "@cohub/protocol/generation";
import { spaceWalletCustomerId, trialCreditBlocked, walletCreditsUsable, type TrialCreditGuard } from "../space-wallet/index.js";

// Renewable holds are refreshed by the worker while their job is live.
const HOLD_TTL_MS = 5 * 60 * 1000;
/** Billing's usd_micro_cent precision: eight USD decimal places. */
const UNITS_PER_USD = 100_000_000;

// Hash per payer: field = taskRunId, value = "<amountUnits>|<expiresAtMs>". Prunes expired holds,
// then adds this one only if every live hold plus it fits the balance. Returns {held, otherHoldsUnits}.
const HOLD_SCRIPT = `
local now = tonumber(ARGV[4])
local total = 0
local values = redis.call('HGETALL', KEYS[1])
for i = 1, #values, 2 do
  local amount, expiresAt = string.match(values[i + 1], '^(%d+)|(%d+)$')
  if not expiresAt or tonumber(expiresAt) <= now then
    redis.call('HDEL', KEYS[1], values[i])
  elseif values[i] ~= ARGV[1] then
    total = total + tonumber(amount)
  end
end
if ARGV[1] == '' then return {0, total} end
if total + tonumber(ARGV[2]) > tonumber(ARGV[3]) then return {0, total} end
redis.call('HSET', KEYS[1], ARGV[1], ARGV[2] .. '|' .. ARGV[5])
-- Relative TTL so the key's lifetime does not depend on the Redis clock matching the caller's.
local ttl = tonumber(ARGV[5]) - now
if redis.call('PTTL', KEYS[1]) < ttl then redis.call('PEXPIRE', KEYS[1], ttl) end
return {1, total}
`;

// Only extend an existing lease. A delayed refresh must never recreate a released hold.
const RENEW_SCRIPT = `
local value = redis.call('HGET', KEYS[1], ARGV[1])
if not value then return 0 end
local amount, expiresAt = string.match(value, '^(%d+)|(%d+)$')
if not expiresAt or tonumber(expiresAt) <= tonumber(ARGV[2]) then return 0 end
redis.call('HSET', KEYS[1], ARGV[1], amount .. '|' .. ARGV[3])
local ttl = tonumber(ARGV[3]) - tonumber(ARGV[2])
if redis.call('PTTL', KEYS[1]) < ttl then redis.call('PEXPIRE', KEYS[1], ttl) end
return 1
`;

const RELEASE_SCRIPT = "return redis.call('HDEL', KEYS[1], ARGV[1])";

export type GenerationReserveRedis = {
  eval(script: string, numKeys: number, ...args: (string | number)[]): Promise<unknown>;
};

export type { GenerationReserveHold };
export type GenerationReservePayer = GenerationReserveHold["payer"];

export type GenerationReserveHoldResult =
  | { status: "held"; hold: GenerationReserveHold }
  | { status: "blocked"; error: BillingAccessBlockedError };

/** Why a hold was released, for the release log. */
export type GenerationReserveReleaseReason =
  | "charged"
  | "retry_charged"
  | "task_failed"
  | "turn_cancelled"
  | "enqueue_failed"
  | "batch_rejected"
  | "session_creation_failed"
  | "duplicate_client_message";

type Log = (message: string, context: Record<string, unknown>) => void;

export class GenerationBillingUnavailableError extends Error {
  constructor(message = "Generation billing is temporarily unavailable. Please try again.", options?: ErrorOptions) {
    super(message, options);
    this.name = "GenerationBillingUnavailableError";
  }
}

const holdKey = (payer: GenerationReservePayer) => `generation:reserve-holds:${payer.type}:${payer.id}`;
const toUnits = (usd: number) => Math.round(usd * UNITS_PER_USD);
const toUsd = (units: number) => units / UNITS_PER_USD;
const roundUsd = (usd: number) => Math.round(usd * UNITS_PER_USD) / UNITS_PER_USD;

export async function readGenerationHeldUsd(redis: GenerationReserveRedis, payer: GenerationReservePayer) {
  const [, units] = await redis.eval(HOLD_SCRIPT, 1, holdKey(payer), "", 0, 0, Date.now()) as [number, number];
  return toUsd(units);
}

export function hasGenerationHolds(redis: { exists(...keys: string[]): Promise<number> }, userId: string, spaceId: string) {
  return redis.exists(holdKey({ type: "personal", id: userId }), holdKey({ type: "space_wallet", id: spaceWalletCustomerId(spaceId) }));
}

function blockedError(reserveUsd: number, availableUsd: number): BillingAccessBlockedError {
  const available = Math.max(0, availableUsd);
  const shortfall = Math.max(0, reserveUsd - available);
  const decision: Extract<BillingAccessDecision, { status: "blocked" }> = {
    status: "blocked",
    code: "billing_credit_limit_exceeded",
    balanceState: available > 0 ? "positive" : "zero",
    netUsd: available,
    minimumBalanceUsd: reserveUsd,
    conversion: createBillingConversionIntent({
      level: "hard",
      reason: "minimum_balance_not_met",
      source: "generation_task",
      title: "Insufficient balance for this generation",
      message: `This generation reserves $${reserveUsd.toFixed(2)}. Available balance is $${available.toFixed(2)}; add $${shortfall.toFixed(2)} to continue.`,
    }),
  };
  return new BillingAccessBlockedError(decision, decision.conversion.message);
}

export function parseGenerationReserveHold(value: unknown): GenerationReserveHold | null {
  if (!value || typeof value !== "object") return null;
  const { payer, amountUsd, renewable } = value as Record<string, unknown>;
  if (!payer || typeof payer !== "object" || typeof amountUsd !== "number" || !(amountUsd > 0)) return null;
  const { type, id } = payer as Record<string, unknown>;
  if ((type !== "personal" && type !== "space_wallet") || typeof id !== "string" || !id) return null;
  return { payer: { type, id }, amountUsd, ...(renewable === true && { renewable }) };
}

export function createGenerationReserveHolds(input: {
  redis: GenerationReserveRedis;
  billing: BillingOperations;
  walletBilling: SpaceWalletBillingOperations;
  trialCredit: Pick<TrialCreditGuard, "allows">;
  /** Every hold, block, and release is logged under `[GenerationReserve]` for troubleshooting. */
  info?: Log;
  warn?: Log;
}) {
  const { redis, billing, walletBilling, trialCredit, info, warn } = input;

  /** Spendable balance after outstanding overage, which billing settles before any new usage. */
  async function availableBalance(payer: GenerationReservePayer, amountUsd: number, usageType: string): Promise<number> {
    const operations = payer.type === "space_wallet" ? walletBilling : billing;
    const preview = await operations.preflightUsage({
      userId: payer.id,
      tokenType: COHUB_BILLING_TOKEN_TYPES.usdMicroCent,
      usageType,
      estimatedAmountUsd: amountUsd,
    });
    return preview.netBalance;
  }

  async function tryHold(payer: GenerationReservePayer, taskRunId: string, amountUsd: number, balanceUsd: number) {
    const now = Date.now();
    let result: [number, number];
    try {
      result = await redis.eval(
        HOLD_SCRIPT,
        1,
        holdKey(payer),
        taskRunId,
        toUnits(amountUsd),
        Math.floor(balanceUsd * UNITS_PER_USD),
        now,
        now + HOLD_TTL_MS,
      ) as [number, number];
    } catch (error) {
      // A timed-out script may still have run; the caller falls back without a hold, so drop it.
      await redis.eval(RELEASE_SCRIPT, 1, holdKey(payer), taskRunId).catch(() => undefined);
      throw error;
    }
    const otherHeldUsd = toUsd(Number(result[1]));
    return { held: Number(result[0]) === 1, otherHeldUsd, availableUsd: roundUsd(balanceUsd - otherHeldUsd) };
  }

  /**
   * Holds `amountUsd` against the Space wallet when it is usable and covers the amount on top of its
   * live holds, otherwise against the personal balance. Billing failures throw
   * GenerationBillingUnavailableError; Redis failures propagate so callers can fall back.
   */
  async function hold(request: {
    taskRunId: string;
    userId: string;
    spaceId: string | null;
    turnId?: string | null;
    appId?: string | null;
    model: string;
    usageType: string;
    amountUsd: number;
    /** What the Space wallet would hold, since personal benefits never discount wallet charges. */
    walletAmountUsd: number;
    renewable?: boolean;
  }): Promise<GenerationReserveHoldResult> {
    const context = {
      taskRunId: request.taskRunId,
      userId: request.userId,
      spaceId: request.spaceId,
      model: request.model,
      amountUsd: request.amountUsd,
    };
    // Set when the Space wallet was tried and its live holds left too little.
    let walletAvailableUsd: number | null = null;
    const { walletAmountUsd } = request;
    const held = (payer: GenerationReservePayer, amountUsd: number, balanceUsd: number, otherHeldUsd: number): GenerationReserveHoldResult => {
      info?.("[GenerationReserve] held", { ...context, amountUsd, payerType: payer.type, payerId: payer.id, balanceUsd, otherHeldUsd, walletAvailableUsd });
      return { status: "held", hold: { payer, amountUsd, ...(request.renewable && { renewable: true }) } };
    };
    if (request.spaceId && walletAmountUsd > 0 && walletBilling.status.configured && billing.status.configured) {
      const payer: GenerationReservePayer = { type: "space_wallet", id: spaceWalletCustomerId(request.spaceId) };
      let balanceUsd: number | null = null;
      try {
        const credit = await walletBilling.getCreditStatus({ userId: payer.id, createCustomer: false });
        if (walletCreditsUsable(credit)) balanceUsd = await availableBalance(payer, walletAmountUsd, request.usageType);
      } catch (error) {
        warn?.("[GenerationReserve] Space wallet preview failed; trying the personal balance", { ...context, error });
      }
      if (balanceUsd !== null) {
        const attempt = await tryHold(payer, request.taskRunId, walletAmountUsd, balanceUsd);
        if (attempt.held) return held(payer, walletAmountUsd, balanceUsd, attempt.otherHeldUsd);
        walletAvailableUsd = attempt.availableUsd;
      }
    }

    const payer: GenerationReservePayer = { type: "personal", id: request.userId };
    let balanceUsd: number;
    try {
      balanceUsd = await availableBalance(payer, request.amountUsd, request.usageType);
    } catch (error) {
      throw new GenerationBillingUnavailableError(undefined, { cause: error });
    }
    if (billing.status.configured && !(await trialCredit.allows({ ...request, source: "generation_task" }))) {
      const decision = trialCreditBlocked("generation_task", balanceUsd);
      return { status: "blocked", error: new BillingAccessBlockedError(decision) };
    }
    const attempt = await tryHold(payer, request.taskRunId, request.amountUsd, balanceUsd);
    if (attempt.held) return held(payer, request.amountUsd, balanceUsd, attempt.otherHeldUsd);
    // Report the personal shortfall: the wallet price can differ, so mixing its balance in would misstate it.
    const availableUsd = attempt.availableUsd;
    info?.("[GenerationReserve] blocked", {
      ...context,
      availableUsd,
      shortfallUsd: roundUsd(Math.max(0, request.amountUsd - Math.max(0, availableUsd))),
      personalBalanceUsd: balanceUsd,
      personalHeldUsd: attempt.otherHeldUsd,
      walletAvailableUsd,
    });
    return { status: "blocked", error: blockedError(request.amountUsd, availableUsd) };
  }

  /** Best effort: a failed release only leaves the hold until its TTL. */
  async function release(taskRunId: string, payer: GenerationReservePayer, reason: GenerationReserveReleaseReason) {
    const context = { taskRunId, payerType: payer.type, payerId: payer.id, reason };
    try {
      const found = Number(await redis.eval(RELEASE_SCRIPT, 1, holdKey(payer), taskRunId)) === 1;
      info?.("[GenerationReserve] released", { ...context, found });
    } catch (error) {
      warn?.("[GenerationReserve] release failed; the hold expires on its TTL", { ...context, error });
    }
  }

  async function renew(taskRunId: string, payer: GenerationReservePayer) {
    const now = Date.now();
    await redis.eval(RENEW_SCRIPT, 1, holdKey(payer), taskRunId, now, now + HOLD_TTL_MS);
  }

  return { hold, renew, release };
}

export type GenerationReserveHolds = ReturnType<typeof createGenerationReserveHolds>;
export { consumeGenerationQuota, refundGenerationQuota, type GenerationQuotaUse } from "./quota.js";
