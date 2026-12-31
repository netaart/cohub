import assert from "node:assert/strict";
import { test } from "node:test";
import { contributions } from "@cohub/db";
import { drizzle } from "drizzle-orm/pglite";
import { createTestDatabase } from "../../../../scripts/test/database.mjs";
import { saveContributions } from "./index.js";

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
