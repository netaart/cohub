import assert from "node:assert/strict";
import { test } from "node:test";
import { contributions } from "@cohub/db";
import { drizzle } from "drizzle-orm/pglite";
import { createTestDatabase } from "../../../../scripts/test/database.mjs";
import { spaceWalletCustomerId } from "../space-wallet/customer.js";
import { saveContributions, syncWallet, type Contribution } from "./index.js";

test("wallet grants group by order and count each transaction once", async () => {
  const orderId = crypto.randomUUID();
  const spaceId = crypto.randomUUID();
  const paidAt = new Date().toISOString();
  const grant = (id: string, benefit: string = crypto.randomUUID()) => ({
    id, source: "order" as const, sourceId: `${orderId}:${benefit}`, customerId: "wallet",
    amount: 5, createdAt: paidAt, operationId: null, reason: null,
  });
  const a = grant("a");
  const rows: Contribution[] = [];
  const skipped = await syncWallet({
    listWalletCredits: async () => ({ items: [a, grant("b"), a, grant("bad", "invalid")], hasMore: false }),
    getWalletOrder: async (id) => {
      assert.equal(id, orderId);
      return { id, spaceId, paidAt, userId: spaceWalletCustomerId(spaceId), customerId: "wallet", actorUserId: "alice", refunded: false, appId: null };
    },
    listWalletRefunds: async () => ({ items: [], hasMore: false }),
  }, { to: paidAt }, async (batch) => { rows.push(...batch); });
  assert.deepEqual(skipped, { invalidOrderSource: 1 });
  assert.deepEqual(rows.map((row) => [row.sourceId, row.amount, row.creditParts]), [[orderId, 10n, { a: 5, b: 5 }]]);
});

test("overlapping wallet credits count once and cannot revive a refund", async (t) => {
  const client = await createTestDatabase();
  t.after(() => client.close());
  const db = drizzle(client) as unknown as Parameters<typeof saveContributions>[0];
  const order = { source: "checkout" as const, sourceId: "order", senderId: "alice", recipientSpaceId: crypto.randomUUID(), settledAt: new Date() };
  const save = (amount: bigint, creditParts: Record<string, number>) => saveContributions(db, [{ ...order, amount, creditParts }]);
  await save(20n, { a: 20 });
  await save(5n, { b: 5 });
  assert.deepEqual(await save(20n, { a: 20 }), []);
  assert.deepEqual(await db.select({ amount: contributions.amount }).from(contributions), [{ amount: 25n }]);
  await save(0n, {});
  await save(7n, { late: 7 });
  assert.deepEqual(await db.select({ amount: contributions.amount }).from(contributions), [{ amount: 0n }]);
});
