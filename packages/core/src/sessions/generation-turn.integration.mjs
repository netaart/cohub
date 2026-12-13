import assert from "node:assert/strict";
import { after, test } from "node:test";
import { eq } from "drizzle-orm";
import { getTableConfig } from "drizzle-orm/pg-core";
import { sessionMessages, sessionTurns, spaceSessions } from "@cohub/db";
import { drizzle } from "drizzle-orm/pglite";
import { generationResultMessageKey, recordGenerationTurnTaskBilling, settleGenerationTurnTask } from "./generation-turn.ts";
import { createBlankTestDatabase } from "../../../../scripts/test/database.mjs";

const engine = await createBlankTestDatabase();
after(() => engine.close());
const db = drizzle(engine);
await engine.exec("create schema v2");
for (const table of [spaceSessions, sessionTurns, sessionMessages]) {
  const config = getTableConfig(table);
  const columns = config.columns.map((column) => `"${column.name}" ${column.getSQLType()}${column.name === "id" ? " primary key default gen_random_uuid()" : column.name === "created_at" || column.name === "updated_at" ? " default now()" : ""}`);
  await engine.exec(`create table "${config.schema}"."${config.name}" (${columns.join(",")})`);
}

const image = (url) => ({ type: "image", source: { type: "url", url } });
const billing = (amountUsd, status = "recorded") => ({ amountUsd, status, usageType: "image", ...(status === "skipped" ? { reason: "record_failed" } : {}) });

async function generationTurn(count) {
  const [session] = await db.insert(spaceSessions).values({ spaceId: crypto.randomUUID(), title: "t" }).returning();
  const taskIds = Array.from({ length: count }, () => crypto.randomUUID());
  const [turn] = await db.insert(sessionTurns).values({
    sessionId: session.id, sequence: 1, intent: "followup", executionKind: "direct_generation", status: "running",
    startedAt: new Date(), meta: { generationTaskId: taskIds[0], generationTaskIds: taskIds, clientMessageId: "c" },
  }).returning();
  await db.insert(sessionMessages).values(taskIds.map((id, index) => ({
    sessionId: session.id, turnId: turn.id, role: "assistant", sequence: index + 1, content: [{ type: "text", text: "queued" }],
    idempotencyKey: generationResultMessageKey(id), meta: { generationTaskId: id, generationStatus: "queued" },
  })));
  return { sessionId: session.id, turnId: turn.id, taskIds };
}

const completed = (taskRunId, url, facts = {}) => ({ taskRunId, status: "completed", model: "m", output: [image(url)], facts });
const failed = (taskRunId, error = "boom") => ({ taskRunId, status: "failed", model: "m", error });
const settle = (turn, outcome) => settleGenerationTurnTask(db, { sessionId: turn.sessionId, turnId: turn.turnId, outcome });
const images = (row) => row.assistantContent.filter((block) => block.type === "image").map((block) => block.source.url);

test("a turn stays running until every task finishes and shows results in request order", async () => {
  const turn = await generationTurn(3);
  const [a, b, c] = turn.taskIds;
  const first = await settle(turn, completed(c, "c.png", { officialCostUsd: 1, billing: billing(0.5) }));
  assert.equal(first.settled, false);
  assert.equal(first.turn.status, "running");
  assert.deepEqual(images(first.turn), ["c.png"]);
  assert.equal(first.turn.completedAt, null);

  await settle(turn, completed(a, "a.png", { officialCostUsd: 2, billing: billing(1) }));
  const last = await settle(turn, completed(b, "b.png", { officialCostUsd: 3, billing: billing(1.5, "overage") }));
  assert.equal(last.settled, true);
  assert.equal(last.turn.status, "completed");
  assert.deepEqual(images(last.turn), ["a.png", "b.png", "c.png"]);
  assert.deepEqual(last.turn.finalUsage, { cost: { total: 3 } });
  assert.equal(last.turn.meta.generation.officialCostUsd, 6);
  assert.equal(last.turn.meta.generation.billing.status, "overage");
  assert.equal(last.turn.meta.generation.billing.amountUsd, 3);
  assert.equal(last.turn.meta.clientMessageId, "c");
  assert.notEqual(last.turn.completedAt, null);
});

test("a turn with any result completes; one where every task failed fails", async () => {
  const partial = await generationTurn(2);
  await settle(partial, failed(partial.taskIds[0]));
  const done = await settle(partial, completed(partial.taskIds[1], "ok.png"));
  assert.equal(done.turn.status, "completed");
  assert.equal(done.turn.errorMessage, null);

  const lost = await generationTurn(2);
  await settle(lost, failed(lost.taskIds[0], "first"));
  const gone = await settle(lost, failed(lost.taskIds[1], "second"));
  assert.equal(gone.turn.status, "failed");
  assert.equal(gone.turn.errorMessage, "second");
  assert.equal(await settle(lost, completed(lost.taskIds[0], "late.png")), null);
});

test("a late charge updates its task and the turn's sum", async () => {
  const turn = await generationTurn(2);
  const [a, b] = turn.taskIds;
  await settle(turn, completed(a, "a.png", { officialCostUsd: 1, billing: billing(1) }));
  await settle(turn, completed(b, "b.png", { officialCostUsd: 1, billing: billing(2, "skipped") }));
  const pending = (await db.select().from(sessionTurns).where(eq(sessionTurns.id, turn.turnId)))[0];
  assert.equal(pending.meta.generation.billing.status, "skipped");
  assert.equal(pending.meta.generation.billing.amountUsd, 3);
  assert.deepEqual(pending.finalUsage, { cost: { total: 1 } });

  const charged = await recordGenerationTurnTaskBilling(db, { sessionId: turn.sessionId, turnId: turn.turnId, taskRunId: b, billing: billing(2) });
  assert.equal(charged.meta.generation.billing.status, "recorded");
  assert.equal(charged.meta.generation.officialCostUsd, 2);
  assert.deepEqual(charged.finalUsage, { cost: { total: 3 } });
});
