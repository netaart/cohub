import { COHUB_BILLING_USAGE_TYPES, type BillingCreditStatus, type BillingOperations } from "@cohub/billing";
import { randomUUID } from "node:crypto";
import { isPurchasedOrderGrant } from "./space-wallet/policy.js";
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

export function transferableUsd(credit: BillingCreditStatus, transferredUsd: number): number {
  let remaining = 0;
  let purchased = 0;
  for (const group of credit.groups) {
    for (const grant of group.grants) {
      if (!isPurchasedOrderGrant(grant)) continue;
      purchased += grant.originalAmountUsd ?? grant.remainingAmountUsd;
      if (grant.status === "active" && grant.availableNow !== false) remaining += grant.remainingAmountUsd;
    }
  }
  const available = Math.min(remaining, purchased - transferredUsd, credit.netUsd);
  return Math.max(0, Math.floor(available * 100) / 100);
}

export async function balanceTransferAllowance(billing: Pick<BillingOperations, "getCreditStatus" | "sumTransactions">, userId: string): Promise<number> {
  const [credit, ...totals] = await Promise.all([
    billing.getCreditStatus({ userId, grants: "all", grantKind: "purchased" }),
    ...OUTGOING_USAGE_TYPES.map((usageType) => billing.sumTransactions({ userId, usageType })),
  ]);
  const transferred = totals.reduce((sum, total) => sum + total.consumeUsd - total.reversalUsd, 0);
  return transferableUsd(credit, transferred);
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
