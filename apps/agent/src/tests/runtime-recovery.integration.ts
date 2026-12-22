import assert from "node:assert/strict";
import { mock, test } from "node:test";
import { PgDialect } from "drizzle-orm/pg-core";
import type { SQL } from "drizzle-orm";
import { readRuntimeRecovery } from "@cohub/core/sessions";
import type { AgentRuntimeRecoveryJobData } from "@cohub/infra/agent-queue";
import type { RuntimeRecoveryState } from "@cohub/protocol";
import type { ClaimedTurnBatch } from "../batch.js";
import { RuntimeNotStartedError, RuntimeResultUnavailableError } from "../runtime/exchange.js";

const spaceId = crypto.randomUUID();
const dialect = new PgDialect();
const rows = new Map<string, ReturnType<typeof makeTurn>>();
const locked = new Set<string>();
const drained: string[] = [];
const recoveredBatches: ClaimedTurnBatch[] = [];
const persistedBatches: ClaimedTurnBatch[] = [];
const failures: string[] = [];
const published: Array<string | undefined> = [];
const stops: string[] = [];
let stopRequested = false;

function makeTurn(outcome: "saved" | "unknown" | "offline" | "not_started" | "running" | "running_lost" = "unknown") {
  return {
    id: crypto.randomUUID(), sessionId: crypto.randomUUID(), userUuid: "owner", sequence: 1,
    status: "running", intent: "followup", userContent: [{ type: "text", text: "original" }],
    userText: "original", updatedAt: new Date(), outcome,
    meta: { harness: "pi", runtimeRecovery: { state: "attention", ownerUserId: "owner" } as RuntimeRecoveryState },
  };
}

function params(where: SQL) { return dialect.sqlToQuery(where).params; }
function matchingTurns(where: SQL, requireSession = true) {
  const values = params(where);
  return [...rows.values()].filter((row) => values.includes(row.id) && (!requireSession || values.includes(row.sessionId)) && ["running", "abort_requested"].includes(row.status));
}

const db = {
  select() {
    const query = {
      from: () => query,
      innerJoin: () => query,
      where: (where: SQL) => ({
        limit: async () => {
          const turns = matchingTurns(where);
          if (turns.length) return turns;
          const values = params(where);
          const session = [...rows.values()].find((row) => values.includes(row.sessionId) && values.includes(spaceId));
          return session ? [{ id: session.sessionId }] : [];
        },
        orderBy: () => Promise.resolve([...rows.values()].filter((row) => params(where).includes(row.id)).sort((a, b) => a.sequence - b.sequence)),
      }),
    };
    return query;
  },
  update() {
    return { set: (value: { meta: SQL }) => ({ where: (where: SQL) => ({ returning: async () => {
      const patch = params(value.meta).find((param): param is string => typeof param === "string" && param.startsWith("{"));
      assert(patch);
      const updated = matchingTurns(where, false);
      for (const row of updated) Object.assign(row.meta, JSON.parse(patch));
      return updated.map((row) => ({ id: row.id }));
    } }) }) };
  },
};

mock.module("../db.js", { exports: { db } });
mock.module("../env.js", { exports: { env: { AGENT_STALE_ACTIVE_TURN_MS: 60_000 } } });
mock.module("../session-lock.js", { exports: { acquireSessionLock: async (sessionId: string) => locked.has(sessionId) ? null : { signal: new AbortController().signal, release: async () => {} } } });
mock.module("../persistence.js", { exports: {
  persistBatchUserMessages: async ({ batch }: { batch: ClaimedTurnBatch }) => { persistedBatches.push(batch); },
  publishSessionTurnsUpdated: async ({ turnIds }: { turnIds: string[] }) => { for (const id of turnIds) published.push(readRuntimeRecovery(rows.get(id)?.meta)?.state); },
  persistAssistantMessage: async ({ turnId }: { turnId: string }) => { const turn = rows.get(turnId); assert(turn); turn.status = "interrupted"; },
  failSessionTurn: async ({ turnId, errorMessage }: { turnId: string; errorMessage: string }) => { const turn = rows.get(turnId); assert(turn); turn.status = "failed"; failures.push(errorMessage); },
} });
mock.module("../queue.js", { exports: { enqueueAgentTurnJob: async ({ sessionId }: { sessionId: string }) => { drained.push(sessionId); } } });
mock.module("../abort.js", { exports: { getAbortEvent: async (turnId: string) => stopRequested ? { turnId, reason: "abort" } : null } });
mock.module("../redis.js", { exports: { publishRealtimeEnvelope: async () => {}, redis: { publish: async (_channel: string, raw: string) => { stops.push(JSON.parse(raw).turnId); } } } });
mock.module("../logger.js", { exports: { logger: { warn: () => {}, debug: () => {} } } });
mock.module("../runtime/remote-runtime.js", { exports: {
  markRuntimeRecovery: async (id: string, state: RuntimeRecoveryState) => { const row = rows.get(id); assert(row); row.meta.runtimeRecovery = { ...row.meta.runtimeRecovery, ...state }; },
  executeRemoteHarnessTurn: async (input: { recovery: boolean; batch: ClaimedTurnBatch; onRunning: () => Promise<void> }) => {
    recoveredBatches.push(input.batch);
    assert.equal(input.recovery, true, "recovery must never dispatch new work");
    const row = rows.get(input.batch.ownerTurn.id); assert(row);
    if (row.outcome === "offline") throw new Error("offline");
    if (row.outcome === "unknown") throw new RuntimeResultUnavailableError("no result");
    if (row.outcome === "not_started") throw new RuntimeNotStartedError("never received");
    if (row.outcome.startsWith("running")) await input.onRunning();
    if (row.outcome === "running_lost") throw new Error("Runtime disconnected");
    row.status = "completed";
  },
} });

const { recoverRuntime } = await import("../runtime/recovery.js");
const job = (turn: ReturnType<typeof makeTurn>, confirmation?: AgentRuntimeRecoveryJobData["confirmation"]): AgentRuntimeRecoveryJobData => ({
  spaceId, sessionId: turn.sessionId, expectedTurnId: turn.id, expectedHarness: "pi", expectedOwnerUserId: "owner", confirmation,
});

test("Session recovery restores a saved result and marks an unavailable result for attention", async () => {
  rows.clear(); drained.length = 0;
  const saved = makeTurn("saved"); rows.set(saved.id, saved);
  assert.deepEqual(await recoverRuntime(job(saved)), { recovered: 1, attention: 0 });
  assert.equal(saved.status, "completed");
  assert.deepEqual(drained, [saved.sessionId]);

  const unknown = makeTurn("unknown"); rows.set(unknown.id, unknown);
  assert.deepEqual(await recoverRuntime(job(unknown)), { recovered: 0, attention: 1 });
  assert.equal(readRuntimeRecovery(unknown.meta)?.state, "attention");
});

test("a Turn the Runtime reports as running stops asking for attention until the Runtime is lost again", async () => {
  rows.clear(); drained.length = 0; published.length = 0;
  const running = makeTurn("running"); rows.set(running.id, running);
  assert.deepEqual(await recoverRuntime(job(running)), { recovered: 1, attention: 0 });
  assert.equal(running.status, "completed");
  assert.deepEqual([published, drained], [["executing"], [running.sessionId]]);

  published.length = 0;
  const lost = makeTurn("running_lost"); rows.set(lost.id, lost);
  assert.deepEqual(await recoverRuntime(job(lost)), { recovered: 0, attention: 1 });
  assert.equal(lost.status, "running");
  assert.deepEqual(published, ["executing", "attention"]);
});

test("a stop asked for while the Runtime was away is sent again once it reports the Turn running", async (t) => {
  rows.clear(); stops.length = 0; stopRequested = true;
  t.after(() => { stopRequested = false; });
  const running = makeTurn("running"); rows.set(running.id, running);
  await recoverRuntime(job(running));
  assert.deepEqual(stops, [running.id]);
});

test("Session recovery fails a Turn the Runtime never started, without asking for a stop, and drains the queue", async () => {
  rows.clear(); drained.length = 0; failures.length = 0;
  const turn = makeTurn("not_started"); rows.set(turn.id, turn);
  assert.deepEqual(await recoverRuntime(job(turn)), { recovered: 1, attention: 0 });
  assert.equal(turn.status, "failed");
  assert.deepEqual([failures, drained], [["never received"], [turn.sessionId]]);
});

test("Session recovery asks BullMQ to retry transient transport failures", async () => {
  rows.clear();
  const offline = makeTurn("offline"); rows.set(offline.id, offline);
  await assert.rejects(() => recoverRuntime(job(offline)), /transport is unavailable/);
  assert.equal(offline.status, "running");
});

test("a Turn left executing by a recovery that died asks for attention when its Runtime is offline", async () => {
  rows.clear();
  const orphan = makeTurn("offline"); orphan.meta.runtimeRecovery = { state: "executing", ownerUserId: "owner" }; rows.set(orphan.id, orphan);
  await assert.rejects(() => recoverRuntime(job(orphan)), /transport is unavailable/);
  assert.equal(readRuntimeRecovery(orphan.meta)?.state, "attention");
});

test("Session recovery reconstructs only the original merged follow-up batch", async () => {
  rows.clear(); recoveredBatches.length = 0;
  const owner = makeTurn("saved");
  const first = makeTurn(); first.sessionId = owner.sessionId; first.status = "merged"; first.sequence = 1;
  first.meta = { ...first.meta, harness: "cohub", mergedIntoTurnId: owner.id } as typeof first.meta;
  owner.sequence = 2;
  owner.meta = { ...owner.meta, executionBatch: { ownerTurnId: owner.id, turnIds: [first.id, owner.id] } } as typeof owner.meta;
  rows.set(first.id, first); rows.set(owner.id, owner);
  await recoverRuntime(job(owner));
  assert.deepEqual(recoveredBatches[0]?.executionBatch.turnIds, [first.id, owner.id]);
  assert.equal(first.status, "merged");
  assert.equal(owner.status, "completed");
});

test("Session confirmation terminalizes the owner without reading a late local result", async () => {
  rows.clear(); recoveredBatches.length = 0; persistedBatches.length = 0;
  const owner = makeTurn(); rows.set(owner.id, owner);
  await recoverRuntime(job(owner, { actorUserId: "manager", revision: "snapshot" }));
  assert.equal(owner.status, "interrupted");
  assert.equal(readRuntimeRecovery(owner.meta)?.resolvedBy, "manager");
  assert.equal(recoveredBatches.length, 0);
  assert.deepEqual(persistedBatches[0]?.executionBatch.turnIds, [owner.id]);
});

test("a confirmation for a Turn that reported in since leaves it running", async () => {
  rows.clear(); recoveredBatches.length = 0;
  const owner = makeTurn(); owner.meta.runtimeRecovery = { state: "executing", ownerUserId: "owner" }; rows.set(owner.id, owner);
  assert.deepEqual(await recoverRuntime(job(owner, { actorUserId: "manager", revision: "snapshot" })), { recovered: 0, attention: 0 });
  assert.equal(owner.status, "running");
  assert.equal(readRuntimeRecovery(owner.meta)?.state, "executing");
  assert.equal(recoveredBatches.length, 0, "no orphan recovery of a live Turn");
});

test("Session recovery waits for the existing Session lock", async () => {
  rows.clear(); locked.clear();
  const owner = makeTurn(); rows.set(owner.id, owner); locked.add(owner.sessionId);
  await assert.rejects(() => recoverRuntime(job(owner)), /Session lock/);
  assert.equal(owner.status, "running");
});
