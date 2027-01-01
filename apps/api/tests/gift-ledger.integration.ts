import assert from "node:assert/strict";
import { mock, test } from "node:test";
import type { BillingBalanceActivity } from "@cohub/billing";

const orderId = crypto.randomUUID();
const receivedByOrder = mock.fn(async () => new Map([[orderId, { id: "gift", issuerId: "sender" }]]));
mock.module("../src/gifts.js", { exports: { gifts: { receivedByOrder } } });
mock.module("../src/user-profiles.js", { exports: {
  fallbackPublicUserProfile() {}, getProfilesByUuids: async () => new Map([["sender", { username: "alice" }]]),
} });
const { labelGiftActivities } = await import("../src/gift-ledger.js");

test("gift lookup groups order grants without labeling refunds", async () => {
  const grant: BillingBalanceActivity = {
    id: "a", kind: "grant", tokenType: "usd_micro_cent", amountUsd: 1, title: "Credits", description: null,
    sourceType: "order", sourceId: orderId, createdAt: new Date().toISOString(), operationId: null, usageType: null, status: null,
  };
  const benefit = { ...grant, id: "b", sourceId: `${orderId}:${crypto.randomUUID()}` };
  const refund = { ...grant, id: "c", kind: "refund" as const };
  const result = await labelGiftActivities("user", [grant, benefit, refund]);
  assert.deepEqual(receivedByOrder.mock.calls.map((call) => call.arguments), [["user", [orderId]]]);
  assert.deepEqual(result.map((row) => row.description), ["@alice", "@alice", null]);
  assert.equal(result[2], refund);
});
