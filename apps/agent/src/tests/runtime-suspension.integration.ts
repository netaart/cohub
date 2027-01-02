import assert from "node:assert/strict";
import { after, mock, test } from "node:test";
import { eq, is } from "drizzle-orm";
import { drizzle } from "drizzle-orm/pglite";
import type { AgentTool } from "@earendil-works/pi-agent-core";
import { getTableConfig, PgTable } from "drizzle-orm/pg-core";
import * as schema from "@cohub/db";
import { createBlankTestDatabase } from "../../../../scripts/test/database.mjs";

const engine = await createBlankTestDatabase();
const database = drizzle(engine, { schema });
await engine.exec("create schema v2");
for (const table of Object.values(schema).filter((table) => is(table, PgTable))) {
  const config = getTableConfig(table);
  const columns = config.columns.map((column) => `"${column.name}" ${column.getSQLType()}${column.name === "id" && column.getSQLType() === "uuid" ? " primary key default gen_random_uuid()" : column.name === "created_at" || column.name === "updated_at" ? " default now()" : ""}`);
  await engine.exec(`create table if not exists "${config.schema}"."${config.name}" (${columns.join(",")})`);
}

const db = new Proxy(database, { get(target, key) {
  if (key === "transaction") return (callback: (tx: unknown) => Promise<unknown>) => target.transaction((tx) => callback(new Proxy(tx, { get(transaction, method) {
    if (method === "execute") return async (query: unknown) => (await transaction.execute(query as never)).rows;
    const value = transaction[method as keyof typeof transaction];
    return typeof value === "function" ? value.bind(transaction) : value;
  } })));
  if (key === "execute") return async (query: unknown) => (await target.execute(query as never)).rows;
  const value = target[key as keyof typeof target];
  return typeof value === "function" ? value.bind(target) : value;
} });

mock.module("../db.js", { exports: { db } });
mock.module("../env.js", { exports: { env: { ENV: "test", AGENT_STALE_ACTIVE_TURN_MS: 60_000 } } });
const claims = new Map<string, unknown>();
const redis = { async eval(_script: string, _keys: number, key: string, by: string) {
  if (!claims.has(key)) claims.set(key, by);
  return claims.get(key);
} };
mock.module("../redis.js", { exports: { redis, publishRealtimeEnvelope: async () => {} } });
const { claimNextTurnBatch, hasPendingAgentTurn } = await import("../batch.js");
const { withAskSuspension } = await import("../ask-suspension.js");
const { getCurrentToolExecutionContext, runWithToolExecutionContext } = await import("../tool-context.js");
const { claimAskCall } = await import("@cohub/core/asks");

after(async () => {
  await engine.close();
});

const question = { pick: { kind: "choice", instructions: "Pick one", options: [{ id: "a", label: "A" }] } };

async function suspendedSession(input: { askStatus?: string; suspendedAt?: string; stopRequested?: boolean } = {}) {
  const sessionId = crypto.randomUUID();
  const spaceId = crypto.randomUUID();
  const turnId = crypto.randomUUID();
  const askId = crypto.randomUUID();
  await database.insert(schema.spaceSessions).values({ id: sessionId, spaceId, meta: {} });
  await database.insert(schema.sessionAsks).values({
    id: askId, spaceId, sessionId, turnId, toolCallId: "c3", initiator: "agent", requestedBy: "agent", answererId: "user",
    questions: question as never, status: (input.askStatus ?? "pending") as never, continuation: "suspend", continuationAttempts: 0,
    ...(input.askStatus === "answered" ? { answers: { pick: { type: "choice", optionIds: ["a"] } } as never } : {}),
  });
  await database.insert(schema.sessionTurns).values({
    id: turnId, sessionId, userUuid: "user", sequence: 1, status: "suspended", intent: "steer", executionKind: "agent",
    userContent: [{ type: "text", text: "go" }],
    meta: { suspension: { askId, toolCallId: "c3", output: "partial", messageId: crypto.randomUUID(), ordinal: 0, suspendedAt: input.suspendedAt ?? new Date().toISOString(), ...(input.stopRequested ? { stopRequested: true } : {}) } },
  });
  return { sessionId, turnId, askId };
}

async function queue(sessionId: string, sequence: number, intent: "steer" | "followup") {
  const id = crypto.randomUUID();
  await database.insert(schema.sessionTurns).values({
    id, sessionId, userUuid: "user", sequence, status: "queued", intent, executionKind: "agent", userContent: [{ type: "text", text: intent }], meta: {},
  });
  return id;
}

async function turnOf(id: string) {
  const [turn] = await database.select().from(schema.sessionTurns).where(eq(schema.sessionTurns.id, id));
  assert.ok(turn);
  return turn;
}

async function askOf(id: string) {
  const [ask] = await database.select().from(schema.sessionAsks).where(eq(schema.sessionAsks.id, id));
  assert.ok(ask);
  return ask;
}

test("an answered Ask resumes the same Turn once and counts the pause out of its active time", async () => {
  const suspendedAt = new Date(Date.now() - 40 * 24 * 3600_000).toISOString();
  const { sessionId, turnId } = await suspendedSession({ askStatus: "answered", suspendedAt });
  assert.equal(await hasPendingAgentTurn({ sessionId }), true);
  const followup = await queue(sessionId, 2, "followup");
  const claim = await claimNextTurnBatch({ sessionId });
  assert.equal(claim.kind, "claimed");
  if (claim.kind !== "claimed") return;
  assert.equal(claim.batch.ownerTurn.id, turnId);
  assert.equal(claim.resume?.ask.status, "answered");
  assert.equal(claim.resume?.suspension.toolCallId, "c3");
  const turn = await turnOf(turnId);
  assert.equal(turn.status, "running");
  const meta = turn.meta as Record<string, unknown>;
  assert.equal(meta.suspension, undefined);
  assert.ok(Number(meta.pausedMs) >= 40 * 24 * 3600_000);
  assert.equal((await turnOf(followup)).status, "queued");
  assert.equal((await claimNextTurnBatch({ sessionId })).kind, "busy");
});

test("a steer takes the open Ask's place and the Turn resumes to close its batch", async () => {
  const { sessionId, turnId, askId } = await suspendedSession();
  await queue(sessionId, 2, "followup");
  assert.equal(await hasPendingAgentTurn({ sessionId }), false);
  const steer = await queue(sessionId, 3, "steer");
  assert.equal(await hasPendingAgentTurn({ sessionId }), true);
  const claim = await claimNextTurnBatch({ sessionId });
  assert.equal(claim.kind === "claimed" ? claim.batch.ownerTurn.id : null, turnId);
  assert.deepEqual(claim.kind === "claimed" ? [claim.resume?.ask.status, claim.resume?.ask.cancelReason, claim.resume?.steeredByTurnId] : [], ["cancelled", "steered", steer]);
  const ask = await askOf(askId);
  assert.deepEqual([ask.status, ask.cancelReason], ["cancelled", "steered"]);
  assert.equal((await turnOf(steer)).status, "queued");
});

test("a Stop wins over an answer that arrived before the Turn resumed", async () => {
  const { sessionId } = await suspendedSession({ askStatus: "answered", stopRequested: true });
  assert.equal(await hasPendingAgentTurn({ sessionId }), true, "a deferred wake must retry without a new prompt");
  const claim = await claimNextTurnBatch({ sessionId });
  assert.deepEqual(claim.kind === "claimed" ? [claim.resume?.ask.status, claim.resume?.ask.cancelReason] : [], ["cancelled", "stopped"]);
});

test("a call pauses on the question its own run asked, even when the provider reuses the call id", async () => {
  const { sessionId, turnId } = await suspendedSession();
  let asks = true;
  const tool = withAskSuspension<AgentTool>({
    name: "bash", label: "bash", description: "", parameters: {} as never,
    async execute() {
      const { askKey } = getCurrentToolExecutionContext() ?? {};
      if (asks && askKey && await claimAskCall(redis, askKey, "ask") === "ask") {
        await database.insert(schema.sessionAsks).values({
          spaceId: crypto.randomUUID(), sessionId, turnId, toolCallId: askKey, initiator: "agent", requestedBy: "agent", answererId: "user",
          questions: question as never, status: "pending", continuation: "suspend", continuationAttempts: 0,
        });
      }
      return { content: [], details: {} };
    },
  });
  const run = (detached = false) => runWithToolExecutionContext({ spaceId: "s", sessionId, turnId, detached }, () => tool.execute("call_0", {}));
  const first = await run() as { suspend?: boolean; details: { askId?: string } };
  assert.equal(first.suspend, true);
  assert.ok(first.details.askId);
  asks = false;
  assert.equal((await run() as { suspend?: boolean }).suspend, undefined, "an earlier question under the same call id is not this run's");
  asks = true;
  assert.equal((await run(true) as { suspend?: boolean }).suspend, undefined, "a background or direct command does not pause the Turn");
});
