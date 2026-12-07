import assert from "node:assert/strict";
import { test } from "node:test";
import { drizzle } from "drizzle-orm/pglite";
import { createBlankTestDatabase } from "../../../../scripts/test/database.mjs";
import { pinMessageBillingPayer, readMessageBillingPayers } from "./message-payer.js";

test("the first pinned payer of a charge wins across replays and concurrent jobs without overwriting metadata", async () => {
  const engine = await createBlankTestDatabase();
  try {
    await engine.exec(`CREATE SCHEMA v2; CREATE TABLE v2.session_messages (id uuid PRIMARY KEY, meta jsonb, usage_aggregated_at timestamptz);`);
    const id = "11111111-1111-4111-8111-111111111111";
    await engine.query("INSERT INTO v2.session_messages (id, meta) VALUES ($1, $2)", [id, { actorUserId: "actor", original: { retained: true } }]);
    const db = drizzle(engine) as unknown as Parameters<typeof pinMessageBillingPayer>[0];
    const winners = await Promise.all([
      pinMessageBillingPayer(db, id, "llm:a", "space_wallet"),
      pinMessageBillingPayer(db, id, "llm:a", "personal"),
      pinMessageBillingPayer(db, id, "llm:b", "personal"),
    ]);
    assert.equal(winners[0], winners[1]);
    assert.equal(await pinMessageBillingPayer(db, id, "llm:a", winners[0] === "personal" ? "space_wallet" : "personal"), winners[0]);
    const result = await engine.query<{ meta: unknown }>("SELECT meta FROM v2.session_messages WHERE id = $1", [id]);
    assert.deepEqual(result.rows[0]?.meta, { actorUserId: "actor", original: { retained: true }, billingPayers: { "llm:a": winners[0], "llm:b": "personal" } });
    assert.deepEqual(readMessageBillingPayers(result.rows[0]?.meta), { "llm:a": winners[0], "llm:b": "personal" });
    await assert.rejects(pinMessageBillingPayer(db, "22222222-2222-4222-8222-222222222222", "llm:a", "personal"), /not found/);
  } finally { await engine.close(); }
});
