import assert from "node:assert/strict";
import { after, mock, test } from "node:test";
import type { BillingPayment } from "@cohub/billing";
import * as schema from "@cohub/db";
import { drizzle } from "drizzle-orm/pglite";
import { createTestDatabase } from "../../../scripts/test/database.mjs";

process.env.LOG_LEVEL = "silent";

const client = await createTestDatabase();
after(() => client.close());

const paidUsers = new Set<string>();
mock.module("../src/db/index.js", { namedExports: { db: drizzle(client, { schema }) } });
mock.module("@cohub/billing", {
  namedExports: {
    billingOperations: {
      status: { configured: false, reason: "test" },
      hasPaid: async ({ userId }: { userId: string }) => paidUsers.has(userId),
      getPaymentAmountUsd: async (payment: BillingPayment) => payment.paidAmountUsd,
    },
  },
});

const { claimReferral, ensureReferralCode, getReferralDashboard, qualifyReferralPayment } = await import("../src/referrals.js");

const DAY_MS = 24 * 60 * 60_000;
const user = (uuid: string) => ({ uuid }) as Parameters<typeof claimReferral>[1];
const invite = async (inviter: string, count: number) => {
  const { code } = await ensureReferralCode(inviter);
  const invitees = Array.from({ length: count }, (_, index) => `${inviter}-invitee-${index}`);
  const results = await Promise.all(invitees.map((invitee) => claimReferral(code, user(invitee))));
  return { code, invitees, results };
};
const pay = (userId: string, paidAmountUsd: number, paidAt = new Date(), productKey = "addon") =>
  qualifyReferralPayment({ userId, paidAt, productKey, paidAmountUsd });
const statusOf = async (invitee: string) =>
  (await getReferralDashboard(invitee)).received?.status;

test("anyone who has never paid can claim, once, for the payment window", async () => {
  const { code, invitees, results } = await invite("claims", 7);

  paidUsers.add("paid");
  assert.equal((await claimReferral(code, user("paid")))?.status, "already_paid");
  assert.equal((await claimReferral(code, user("claims")))?.status, "self");

  assert.ok(results.every((result) => result?.status === "pending" && result.created));
  const [first] = invitees;
  assert.deepEqual(await claimReferral(code, user(first ?? "")), { referralId: results[0]?.referralId, status: "pending" });

  const dashboard = await getReferralDashboard("claims");
  assert.equal(dashboard.summary.pending, 7);
  for (const item of dashboard.items) {
    const windowMs = new Date(item.expiresAt ?? 0).getTime() - new Date(item.claimedAt).getTime();
    assert.equal(windowMs, 30 * DAY_MS);
  }
});

test("a first payment at the minimum qualifies and redeliveries are no-ops", async () => {
  const { invitees } = await invite("payments", 7);
  const paidAt = new Date();

  await Promise.all(invitees.map((invitee) => pay(invitee, 10, paidAt)));
  await Promise.all(invitees.map((invitee) => pay(invitee, 10, new Date(paidAt.getTime() + 1000))));

  const dashboard = await getReferralDashboard("payments");
  assert.deepEqual(dashboard.summary, { total: 7, pending: 0, qualified: 7, rewarded: 0, earnedUsd: 0 });
  assert.deepEqual(new Set(dashboard.items.map((item) => item.qualifiedAt)), new Set([paidAt.toISOString()]));
});

test("a first payment below the minimum settles the referral as ineligible", async () => {
  const { invitees } = await invite("minimum", 1);
  const [small = ""] = invitees;

  await pay(small, 7.99);
  await pay(small, 20);
  assert.equal(await statusOf(small), "ineligible");
});

test("only a first payment made between claiming and the deadline qualifies", async () => {
  const { invitees } = await invite("window", 3);
  const [early = "", late = "", delayed = ""] = invitees;
  const now = Date.now();

  await pay(early, 10, new Date(now - DAY_MS));
  await pay(early, 10);
  assert.equal(await statusOf(early), "ineligible");

  await client.query(
    `UPDATE v2.referrals SET status = 'expired', claimed_at = $2, expires_at = $3 WHERE invitee_user_id = ANY($1)`,
    [[late, delayed], new Date(now - DAY_MS), new Date(now - 60_000)],
  );
  await pay(late, 10, new Date(now));
  assert.equal(await statusOf(late), "expired");

  // A delivery retried after the deadline still counts the payment made before it.
  await pay(delayed, 10, new Date(now - 2 * 60_000));
  assert.equal(await statusOf(delayed), "qualified");
});

test("gift card shell orders do not settle referrals, while a later self-payment still qualifies", async () => {
  const { invitees } = await invite("gift-guard", 2);
  const [giftOnly = "", giftThenSelf = ""] = invitees;
  const paidAt = new Date();

  await pay(giftOnly, 10, paidAt, "studio_credit_gift_usd10_v1");
  await pay(giftOnly, 500, new Date(paidAt.getTime() + 1000), "studio_credit_gift_usd500_v1");
  assert.equal(await statusOf(giftOnly), "pending");

  await pay(giftThenSelf, 10, paidAt, "studio_credit_gift_usd10_v1");
  assert.equal(await statusOf(giftThenSelf), "pending");
  await pay(giftThenSelf, 10, new Date(paidAt.getTime() + 2000), "studio_credits_pack_1000_v1");
  assert.equal(await statusOf(giftThenSelf), "qualified");
});
