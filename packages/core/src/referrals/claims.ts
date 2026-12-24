import { referrals } from "@cohub/db";
import { and, eq, lt } from "drizzle-orm";
import type { PostgresJsDatabase } from "drizzle-orm/postgres-js";

const DAY_MS = 24 * 60 * 60_000;

export const REFERRAL_CLAIM = {
  paymentWindowDays: 30,
  minFirstPaymentUsd: 8,
} as const;

const NON_QUALIFYING_GIFT_PRODUCT_KEY_PREFIX = "studio_credit_gift_";

export const isReferralQualifyingProductKey = (productKey: string): boolean =>
  !productKey.startsWith(NON_QUALIFYING_GIFT_PRODUCT_KEY_PREFIX);

export const referralClaimExpiresAt = (claimedAt: Date) =>
  new Date(claimedAt.getTime() + REFERRAL_CLAIM.paymentWindowDays * DAY_MS);

export async function expireReferralClaims(db: PostgresJsDatabase<Record<string, unknown>>, now = new Date()) {
  const expired = await db
    .update(referrals)
    .set({ status: "expired", updatedAt: now })
    .where(and(eq(referrals.status, "pending"), lt(referrals.expiresAt, now)))
    .returning({ id: referrals.id });
  return expired.length;
}
