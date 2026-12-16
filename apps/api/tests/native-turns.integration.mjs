import assert from "node:assert/strict";
import { test, mock, after } from "node:test";
import { and, eq } from "drizzle-orm";
import { sessionTurns, sessionMessages, spaceSessions, sessionForks, sessionTurnSegments, taskRuns } from "@cohub/db";
import { drizzle } from "drizzle-orm/pglite";
import { createTestDatabase } from "../../../scripts/test/database.mjs";

const engine = await createTestDatabase();
after(() => engine.close());
const database = drizzle(engine);
mock.module("../src/db/index.js", { exports: { db: database } });
mock.module("../src/reference-index-queue.js", { exports: { enqueueReferences: () => {} } });
const sessionUserLabels = await import("@cohub/core/labels/session-user");
mock.module("@cohub/core/labels/session-user", { exports: { ...sessionUserLabels, assignSessionParticipantSystemLabels: async () => [] } });
mock.module("../src/lib/middleware.js", { exports: { useAuth: (c) => ({ uuid: c.req.header("x-user") ?? "owner" }), requireValidId: (id) => /^[a-f0-9-]{36}$/.test(id), authzDenied: (c) => c.json({ message: "forbidden" }, 403) } });
mock.module("../src/permissions.js", { exports: { hasPermission: async (user, _permission, context) => user.uuid !== "denied" && !(user.uuid === "no-session-access" && context?.sessionId) } });
mock.module("../src/space-sessions.js", { exports: {
  getSpaceSessionById: async (id) => (await database.select().from(spaceSessions).where(eq(spaceSessions.id, id)))[0],
  labelNewSession: async () => {},
} });
const published = [];
mock.module("../src/realtime-events.js", { exports: {
  dispatchSessionCreated: async (session, fork) => { published.push(["session.created", session.id, fork?.parentSessionId ?? null]); },
  dispatchSessionUpdated: async ({ session }) => { published.push(["session.updated", session.id]); },
  dispatchTurnCreated: async ({ turn }) => { published.push(["turn.created", turn.id]); },
  dispatchLabelAssignmentsUpdated: async () => {}, messageRecordFromRow: (row) => row,
  dispatchTaskCreated: async (task) => { published.push(["task.created", task.id]); },
  dispatchTaskUpdated: async ({ task }) => { published.push(["task.updated", task.id]); },
} });
mock.module("../src/session-output.js", { exports: {
  dispatchTurnUpdated: async ({ turn }) => { published.push(["turn.updated", turn.id]); },
  dispatchTurnFinalized: async ({ turn }) => { published.push(["turn.finalized", turn.id]); },
  dispatchSessionOutput: async ({ message }) => { published.push([`message.${message.role}`, message.turnId]); },
} });
mock.module("../src/space-activity.js", { exports: { touchSpaceActivity: async () => {} } });
mock.module("../src/agent-turn-queue.js", { exports: { enqueueAgentTurnJob: async () => {}, agentTurnQueue: {} } });
let runtimeOwner = null, runtimeClient;
const stops = [];
mock.module("../src/redis.js", { exports: { redisCommandClient: {
  get: async () => runtimeOwner && JSON.stringify({ connectionId: crypto.randomUUID(), endpoint: "wss://gateway.test", ownerUserId: runtimeOwner, capabilities: { harnesses: ["pi"], models: [] }, ...(runtimeClient ? { client: runtimeClient } : {}) }),
  set: async (key, value) => { stops.push(["set", key, JSON.parse(value)]); },
  publish: async (channel, value) => { stops.push(["publish", channel, JSON.parse(value)]); },
  mget: async (keys) => keys.map((key) => stops.some(([op, target]) => op === "set" && target === key) ? "1" : null),
} } });
const recoveries = [];
mock.module("@cohub/infra/agent-queue", { exports: { enqueueRuntimeRecovery: async (_queue, job) => { recoveries.push(job); } } });
mock.module("../src/session-archive.js", { exports: { publishSessionArchiveChange: async () => {} } });
mock.module("../src/session-message-postprocess-queue.js", { exports: { enqueueSessionMessagePostprocess: async ({ messageId }) => { published.push(["postprocess", messageId]); } } });
const progress = [];
mock.module("../src/native-turn-progress.js", { exports: {
  cacheNativeTurnBinding: async (binding) => { progress.push(["cache", binding.turnId]); },
  clearNativeTurnBinding: async (turnId) => { progress.push(["clear", turnId]); },
  adoptNativeStreamSnapshot: async (_space, _session, turnId) => { progress.push(["adopt", turnId]); },
  releaseNativeStreamSnapshot: async (_space, _session, turnId) => { progress.push(["release", turnId]); },
} });
const unused = async () => { throw new Error("not used by native Turns"); };
mock.module("../src/llm/models.js", { exports: {
  loadPlatformModelsConfig: async () => ({ providers: { cohub: { models: [{ id: "native-model", cost: { input: 1, output: 2, cacheRead: 0, cacheWrite: 0 } }] } } }),
  isPlatformProviderName: unused, loadRuntimeModelsConfigs: unused, resolvePromptModelCredential: unused, resolveCompletionModel: unused,
} });
let failArtifacts = false;
mock.module("../src/session-turns.js", { exports: {
  getSessionTurnById: async (sessionId, id) => (await database.select().from(sessionTurns).where(and(eq(sessionTurns.id, id), eq(sessionTurns.sessionId, sessionId))))[0],
  hydrateTurnAuthorProfiles: async (turns) => turns,
  addUsage: (a, b) => a || b ? { input: (a?.input ?? 0) + (b?.input ?? 0), output: (a?.output ?? 0) + (b?.output ?? 0) } : null,
  buildIntermediateObjectsForTurn: async (_input, rows) => {
    if (failArtifacts) throw new Error("storage offline");
    return { index: null, summary: { messageCount: rows.length - 1, toolCallCount: 0, usage: null, durationMs: null, lastMessageText: null, hasError: false } };
  },
} });
const { startNativeTurn, completeNativeTurn, getOwnedNativeTurn, ingestNativeTurns, knownNativeTurns, stageNativeMessages, observeNativeTurn } = await import("../src/native-turns.js");
const { getSessionRuntimeRecovery, confirmRuntimeStopped } = await import("../src/runtime.js");
const { publishNativeIngest } = await import("../src/native-ingest-events.js");
const { createSessionFork } = await import("../src/session-forks.js");
const { recordNativeTask, reconcileNativeTasks, settleUnreportedNativeTasks } = await import("../src/native-tasks.js");
const { stopBackgroundCommand } = await import("../src/task-stop.js");
const at = "2026-09-21T00:00:00.000Z";
const content = (text) => [{ type: "text", text }];
function start(overrides = {}) {
  return { turnId: crypto.randomUUID(), sessionId: null, parentTurnId: null, branchSessionId: crypto.randomUUID(), harness: "pi", nativeSessionId: "native-session", userContent: content("hello"), startedAt: at, ...overrides };
}
const result = { status: "completed", completedAt: at, messages: [{ content: content("answer"), provider: "native", model: "native-model", usage: { input: 7, output: 3 } }] };
async function root() {
  const spaceId = crypto.randomUUID(), request = start();
  const { binding } = await startNativeTurn(spaceId, "owner", request);
  await completeNativeTurn(spaceId, "owner", binding.sessionId, binding.turnId, result);
  return { spaceId, binding, request };
}

test("start and completion are idempotent; original IDs cannot be hijacked or changed", async () => {
  const spaceId = crypto.randomUUID(), input = start();
  const first = await startNativeTurn(spaceId, "owner", input);
  const replay = await startNativeTurn(spaceId, "owner", input);
  assert.deepEqual(first.binding, replay.binding);
  assert.equal(replay.created, false);
  await assert.rejects(startNativeTurn(spaceId, "other", input), /identity mismatch/);
  await assert.rejects(startNativeTurn(crypto.randomUUID(), "owner", input), /identity mismatch/);
  await assert.rejects(startNativeTurn(spaceId, "owner", { ...input, nativeSessionId: "other", userContent: content("changed") }), /identity mismatch/);
  await assert.rejects(startNativeTurn(spaceId, "owner", { ...input, startedAt: "2026-09-22T00:00:00.000Z", userContent: content("changed") }), /identity mismatch/);
  assert.deepEqual((await startNativeTurn(spaceId, "owner", { ...input, userContent: content("reparsed") })).binding, first.binding);
  assert.deepEqual((await getOwnedNativeTurn(spaceId, "owner", first.binding.sessionId, input.turnId)).userContent, input.userContent);
  await completeNativeTurn(spaceId, "owner", first.binding.sessionId, input.turnId, result);
  await assert.rejects(startNativeTurn(spaceId, "owner", { ...input, userContent: content("changed") }), /identity mismatch/);
  await completeNativeTurn(spaceId, "owner", first.binding.sessionId, input.turnId, result);
  await assert.rejects(completeNativeTurn(spaceId, "owner", first.binding.sessionId, input.turnId, { ...result, messages: [{ content: content("overwrite") }] }), /immutable/);
  assert.equal((await database.select().from(sessionMessages).where(eq(sessionMessages.turnId, input.turnId))).length, 2);
  const turn = await getOwnedNativeTurn(spaceId, "owner", first.binding.sessionId, input.turnId);
  assert.equal(turn.status, "completed"); assert.equal(turn.meta.runtime, "local");
});

test("a message's endpoint host is kept for usage, and a replay that newly carries it is the same result", async () => {
  const spaceId = crypto.randomUUID();
  const withHost = (host) => ({ ...result, messages: result.messages.map((message) => ({ ...message, host })) });
  const metaOf = async (turnId) => (await database.select().from(sessionMessages).where(and(eq(sessionMessages.turnId, turnId), eq(sessionMessages.role, "assistant"))))[0].meta;
  const legacy = await startNativeTurn(spaceId, "owner", start());
  await completeNativeTurn(spaceId, "owner", legacy.binding.sessionId, legacy.binding.turnId, result);
  assert.equal((await completeNativeTurn(spaceId, "owner", legacy.binding.sessionId, legacy.binding.turnId, withHost("gateway.example.com"))).changed, false);
  assert.equal((await metaOf(legacy.binding.turnId)).host, undefined);
  const attributed = await startNativeTurn(spaceId, "owner", start());
  await completeNativeTurn(spaceId, "owner", attributed.binding.sessionId, attributed.binding.turnId, withHost("gateway.example.com"));
  assert.equal((await metaOf(attributed.binding.turnId)).host, "gateway.example.com");
  const invalid = await startNativeTurn(spaceId, "owner", start());
  await completeNativeTurn(spaceId, "owner", invalid.binding.sessionId, invalid.binding.turnId, withHost("not a host"));
  assert.equal((await metaOf(invalid.binding.turnId)).host, undefined);
});

test("a local message records its platform price, never the cost its harness reported", async () => {
  const spaceId = crypto.randomUUID();
  const reported = { ...result, messages: [
    { content: content("thinking"), model: "native-model", usage: { input: 1_000_000, output: 0, cost: { total: 291.45 } } },
    { content: content("answer"), model: "unpriced-model", usage: { input: 7, output: 3, cost: { total: 456.21 } } },
  ], requests: [{ id: "call", provider: "anthropic", model: "native-model", startedAt: 1, status: "completed", usage: { output: 1_000_000, cost: { total: 291.45 } } }] };
  const { binding } = await startNativeTurn(spaceId, "owner", start());
  await stageNativeMessages(spaceId, "owner", binding.sessionId, binding.turnId, { from: 0, messages: reported.messages.slice(0, 1) });
  await completeNativeTurn(spaceId, "owner", binding.sessionId, binding.turnId, reported);
  assert.equal((await completeNativeTurn(spaceId, "owner", binding.sessionId, binding.turnId, reported)).changed, false, "a replay still matches what was sent");
  const rows = await database.select().from(sessionMessages).where(and(eq(sessionMessages.turnId, binding.turnId), eq(sessionMessages.role, "assistant"))).orderBy(sessionMessages.sequence);
  assert.deepEqual(rows.map((row) => row.usage), [
    { input: 1_000_000, output: 0, cost: { input: 1, output: 0, cacheRead: 0, cacheWrite: 0, total: 1 } },
    { input: 7, output: 3 },
  ]);
  const turn = await getOwnedNativeTurn(spaceId, "owner", binding.sessionId, binding.turnId);
  assert.deepEqual(turn.meta.metrics.requests.call.usage, { output: 1_000_000, cost: { input: 0, output: 2, cacheRead: 0, cacheWrite: 0, total: 2 } });
});

test("a generation recorded while a native Turn runs survives its completion", async () => {
  const { recordTurnGenerationReceipts } = await import("@cohub/core/sessions");
  const spaceId = crypto.randomUUID();
  const { binding } = await startNativeTurn(spaceId, "owner", start());
  const receipt = { model: "img", status: "completed", costUsd: 0.2, startedAt: 1, completedAt: 2 };
  await recordTurnGenerationReceipts(database, { sessionId: binding.sessionId, turnId: binding.turnId, receipts: { task: receipt } });
  await completeNativeTurn(spaceId, "owner", binding.sessionId, binding.turnId, { ...result, requests: [{ id: "call", provider: "native", model: "native-model", startedAt: 1, status: "completed" }] });
  const turn = await getOwnedNativeTurn(spaceId, "owner", binding.sessionId, binding.turnId);
  assert.deepEqual(turn.meta.metrics.generations, { task: receipt });
  assert.ok(turn.meta.metrics.requests.call);
});

test("staged messages persist while running and seal with a completion of only the rest", async () => {
  const spaceId = crypto.randomUUID(), { binding } = await startNativeTurn(spaceId, "owner", start());
  const message = (text) => ({ content: content(text), usage: { input: 1, output: 1 } });
  const stage = (from, messages) => stageNativeMessages(spaceId, "owner", binding.sessionId, binding.turnId, { from, messages });
  assert.deepEqual(await stage(0, [message("a"), message("b")]), { count: 2 });
  assert.deepEqual(await stage(1, [message("b"), message("c")]), { count: 3 });
  assert.deepEqual(await stage(5, [message("x")]), { count: 3 });
  await assert.rejects(stage(2, [message("changed")]), /immutable/);
  await assert.rejects(completeNativeTurn(spaceId, "owner", binding.sessionId, binding.turnId, { status: "completed", completedAt: at, from: 4, messages: [] }), /resend from there/);
  const done = { status: "completed", completedAt: at, from: 3, messages: [message("d")] };
  await completeNativeTurn(spaceId, "owner", binding.sessionId, binding.turnId, done);
  await completeNativeTurn(spaceId, "owner", binding.sessionId, binding.turnId, done);
  const all = { status: "completed", completedAt: at, messages: ["a", "b", "c", "d"].map(message) };
  assert.equal((await completeNativeTurn(spaceId, "owner", binding.sessionId, binding.turnId, all)).changed, false);
  await assert.rejects(stage(4, [message("e")]), /resolved/);
  const rows = await database.select().from(sessionMessages).where(and(eq(sessionMessages.turnId, binding.turnId), eq(sessionMessages.role, "assistant")));
  rows.sort((left, right) => left.sequence - right.sequence);
  assert.deepEqual(rows.map((row) => [row.text, row.meta.messageKind, row.completedAt?.toISOString()]), [
    ["a", "assistant_intermediate", at], ["b", "assistant_intermediate", at], ["c", "assistant_intermediate", at], ["d", "assistant_final", at]]);
  const turn = await getOwnedNativeTurn(spaceId, "owner", binding.sessionId, binding.turnId);
  assert.equal(turn.assistantText, "d"); assert.deepEqual(turn.totalUsage, { input: 4, output: 4 });
});

test("a completion with an empty tail marks the last staged message final", async () => {
  const spaceId = crypto.randomUUID(), { binding } = await startNativeTurn(spaceId, "owner", start());
  await stageNativeMessages(spaceId, "owner", binding.sessionId, binding.turnId, { from: 0, messages: [{ content: content("a") }, { content: content("b") }] });
  await completeNativeTurn(spaceId, "owner", binding.sessionId, binding.turnId, { status: "failed", completedAt: at, from: 2, messages: [] });
  const rows = await database.select().from(sessionMessages).where(and(eq(sessionMessages.turnId, binding.turnId), eq(sessionMessages.role, "assistant")));
  rows.sort((left, right) => left.sequence - right.sequence);
  assert.deepEqual(rows.map((row) => row.meta.messageKind), ["assistant_intermediate", "assistant_error"]);
  const turn = await getOwnedNativeTurn(spaceId, "owner", binding.sessionId, binding.turnId);
  assert.equal(turn.status, "failed"); assert.equal(turn.assistantText, "b");
});

test("two native clients sharing a Turn fork only the competing execution, atomically", async () => {
  const { spaceId, binding } = await root();
  const left = start({ sessionId: binding.sessionId, parentTurnId: binding.turnId });
  const right = start({ sessionId: binding.sessionId, parentTurnId: binding.turnId });
  const [a, b] = await Promise.all([startNativeTurn(spaceId, "owner", left), startNativeTurn(spaceId, "owner", right)]);
  assert.equal(a.binding.sessionId, binding.sessionId);
  assert.equal(b.binding.sessionId, right.branchSessionId);
  assert.equal(b.binding.forked, true);
  const [fork] = await database.select().from(sessionForks).where(eq(sessionForks.childSessionId, b.binding.sessionId));
  assert.equal(fork.anchorTurnId, binding.turnId); assert.equal(fork.anchorSequence, 1);
  assert.equal((await database.select().from(sessionTurns).where(and(eq(sessionTurns.sessionId, binding.sessionId), eq(sessionTurns.status, "running")))).length, 1);
  assert.deepEqual((await startNativeTurn(spaceId, "owner", right)).binding, b.binding);
  assert.equal((await database.select().from(sessionForks).where(eq(sessionForks.childSessionId, b.binding.sessionId))).length, 1);
  const segments = await database.select().from(sessionTurnSegments).where(eq(sessionTurnSegments.sessionId, b.binding.sessionId));
  assert.equal(segments.length, 2); assert.equal(segments[0].toSequence, 1); assert.equal(segments[1].fromSequence, 2);
});

test("completed remote advancement also forks at the local Turn, without inheriting unseen results", async () => {
  const { spaceId, binding } = await root();
  const second = await startNativeTurn(spaceId, "owner", start({ sessionId: binding.sessionId, parentTurnId: binding.turnId }));
  await completeNativeTurn(spaceId, "owner", second.binding.sessionId, second.binding.turnId, result);
  const next = await startNativeTurn(spaceId, "owner", start({ sessionId: binding.sessionId, parentTurnId: binding.turnId }));
  assert.equal(next.binding.forked, true);
  const [fork] = await database.select().from(sessionForks).where(eq(sessionForks.childSessionId, next.binding.sessionId));
  assert.equal(fork.anchorTurnId, binding.turnId);
  const [turn] = await database.select().from(sessionTurns).where(eq(sessionTurns.id, next.binding.turnId));
  assert.equal(turn.sequence, 2);
});

test("a Session forked in Cohub at a local Turn continues natively in the fork, without branching again", async () => {
  const { spaceId, binding } = await root();
  const later = await startNativeTurn(spaceId, "owner", start({ sessionId: binding.sessionId, parentTurnId: binding.turnId }));
  await completeNativeTurn(spaceId, "owner", binding.sessionId, later.binding.turnId, result);
  const { session } = await createSessionFork({ spaceId, parentSessionId: binding.sessionId, childSessionId: crypto.randomUUID(), turnId: binding.turnId, createdBy: "owner" });
  const next = await startNativeTurn(spaceId, "owner", start({ sessionId: session.id, parentTurnId: binding.turnId }));
  assert.deepEqual(next.binding, { sessionId: session.id, turnId: next.binding.turnId, forked: false });
  const [turn] = await database.select().from(sessionTurns).where(eq(sessionTurns.id, next.binding.turnId));
  assert.equal(turn.sequence, 2);
  assert.equal((await database.select().from(sessionForks).where(eq(sessionForks.parentSessionId, session.id))).length, 0);
});

test("only visible settled Turn anchors are accepted; no message-level or cross-space fork", async () => {
  const { spaceId, binding } = await root();
  const active = await startNativeTurn(spaceId, "owner", start({ sessionId: binding.sessionId, parentTurnId: binding.turnId }));
  await assert.rejects(startNativeTurn(spaceId, "owner", start({ sessionId: binding.sessionId, parentTurnId: active.binding.turnId })), /settled Turn/);
  await assert.rejects(startNativeTurn(crypto.randomUUID(), "owner", start({ sessionId: binding.sessionId, parentTurnId: binding.turnId })), /not found/);
  const other = await root();
  await assert.rejects(startNativeTurn(spaceId, "owner", start({ sessionId: binding.sessionId, parentTurnId: other.binding.turnId })), /settled Turn/);
  await assert.rejects(getOwnedNativeTurn(spaceId, "other", binding.sessionId, binding.turnId), /owner mismatch/);
});

test("object-storage failure never strands a running Turn; artifacts retry after terminal state", async () => {
  const spaceId = crypto.randomUUID(), input = start();
  const { binding } = await startNativeTurn(spaceId, "owner", input);
  failArtifacts = true;
  // Terminal state, messages and digest commit atomically; artifact failure reports artifactsPending.
  const first = await completeNativeTurn(spaceId, "owner", binding.sessionId, binding.turnId, result);
  assert.equal(first.completed, true);
  assert.equal(first.artifactsPending, true, "artifact failure must keep the receipt unacknowledged");
  let turn = await getOwnedNativeTurn(spaceId, "owner", binding.sessionId, binding.turnId);
  assert.equal(turn.status, "completed");
  assert(turn.meta.nativeSync.completionDigest, "digest persists with terminal state");
  assert.equal((await database.select().from(sessionMessages).where(eq(sessionMessages.turnId, binding.turnId))).length, 2);
  assert.equal(turn.intermediateIndex, null, "artifacts pending");
  failArtifacts = false;
  // Same completion replays idempotently and fills the missing artifacts.
  const replay = await completeNativeTurn(spaceId, "owner", binding.sessionId, binding.turnId, result);
  assert.equal(replay.artifactsPending, false, "artifacts recovered on replay");
  turn = await getOwnedNativeTurn(spaceId, "owner", binding.sessionId, binding.turnId);
  assert.deepEqual(turn.intermediateSummary.messageCount, 0, "artifact snapshot stored");
  assert.equal((await database.select().from(sessionMessages).where(eq(sessionMessages.turnId, binding.turnId))).length, 2, "no duplicate messages");
});

test("an aborted native Turn still submits its final interrupted result", async () => {
  const spaceId = crypto.randomUUID(), input = start();
  const { binding } = await startNativeTurn(spaceId, "owner", input);
  await database.update(sessionTurns).set({ status: "abort_requested" }).where(eq(sessionTurns.id, binding.turnId));
  const outcome = await completeNativeTurn(spaceId, "owner", binding.sessionId, binding.turnId, { ...result, status: "interrupted" });
  assert.equal(outcome.changed, true);
  const turn = await getOwnedNativeTurn(spaceId, "owner", binding.sessionId, binding.turnId);
  assert.equal(turn.status, "interrupted");
  assert.equal(turn.stopReason, "aborted");
});

test("confirmed stop is authoritative: late native results never replace it", async () => {
  const spaceId = crypto.randomUUID(), input = start();
  const { binding } = await startNativeTurn(spaceId, "owner", input);
  const turn = await getOwnedNativeTurn(spaceId, "owner", binding.sessionId, binding.turnId);
  await database.update(sessionTurns).set({ meta: { ...turn.meta, runtimeRecovery: { state: "confirmed_stopped", ownerUserId: "owner" } } }).where(eq(sessionTurns.id, binding.turnId));
  await assert.rejects(completeNativeTurn(spaceId, "owner", binding.sessionId, binding.turnId, result), /resolved/);
  assert.equal((await database.select().from(sessionMessages).where(eq(sessionMessages.turnId, binding.turnId))).length, 1);
});

async function silentNativeTurn(silentMs) {
  const spaceId = crypto.randomUUID();
  const { binding } = await startNativeTurn(spaceId, "owner", start());
  const turn = await getOwnedNativeTurn(spaceId, "owner", binding.sessionId, binding.turnId);
  await database.update(sessionTurns).set({ meta: { ...turn.meta, nativeSync: { ...turn.meta.nativeSync, observedAt: new Date(Date.now() - silentMs).toISOString(), controllable: false } } }).where(eq(sessionTurns.id, binding.turnId));
  const recoveryState = async () => (await getOwnedNativeTurn(spaceId, "owner", binding.sessionId, binding.turnId)).meta.runtimeRecovery.state;
  published.length = 0;
  return { spaceId, binding, recoveryState, recovery: () => getSessionRuntimeRecovery(spaceId, binding.sessionId) };
}

test("a silent native Turn asks to confirm it stopped; a sign of life withdraws the request", async () => {
  runtimeOwner = null;
  const { spaceId, binding, recoveryState, recovery } = await silentNativeTurn(60_000);
  assert.equal((await recovery()).pending, true);
  assert.equal(await recoveryState(), "attention");
  assert.deepEqual(published, [["turn.updated", binding.turnId]], "clients learn the Turn asks for confirmation");

  await observeNativeTurn(spaceId, "owner", binding.sessionId, binding.turnId);
  assert.equal(await recoveryState(), "executing");
  assert.deepEqual(published, [["turn.updated", binding.turnId], ["turn.updated", binding.turnId]], "clients drop the request when the run reports in");
  await observeNativeTurn(spaceId, "owner", binding.sessionId, binding.turnId);
  assert.equal(published.length, 2, "routine liveness publishes nothing");
});

test("a quiet native Turn on a connected Runtime may still run, until it is silent past the watchdog", async () => {
  runtimeOwner = "owner";
  const quiet = await silentNativeTurn(20 * 60_000);
  assert.equal((await quiet.recovery()).pending, false, "a long tool call writes nothing for a while");
  assert.equal(await quiet.recoveryState(), "executing");
  assert.deepEqual(published, []);

  const { spaceId, binding, recovery } = await silentNativeTurn(31 * 60_000);
  const status = await recovery();
  assert.equal(status.pending, true);
  assert.equal(await confirmRuntimeStopped(spaceId, binding.sessionId, "owner", { confirmed: true, expectedTurnId: binding.turnId, revision: status.revision }), true);
  assert.equal(recoveries.at(-1)?.expectedTurnId, binding.turnId);
  runtimeOwner = null;
});

test("session prompt permission gates native turns even with a space-level Runtime lease", async () => {
  const { spaceId, binding } = await root();
  await assert.rejects(startNativeTurn(spaceId, "no-session-access", start({ sessionId: binding.sessionId, parentTurnId: binding.turnId })), /No permission to prompt this Session/);
  await assert.rejects(startNativeTurn(spaceId, "denied", start({ sessionId: binding.sessionId, parentTurnId: binding.turnId })), /No permission to prompt this Session/);
  // Root sessions and fork targets remain open to any space Runtime owner: they are created by that owner.
  const fresh = await startNativeTurn(spaceId, "no-session-access", start());
  assert.equal(fresh.binding.forked, false);
});

const ingestTurn = (overrides = {}) => ({ turnId: crypto.randomUUID(), parentTurnId: null, userContent: content("hello"), startedAt: at, result, ...overrides });

test("ingest places a transcript's Turns in one Session by parent, and a replay changes nothing", async () => {
  const spaceId = crypto.randomUUID();
  const first = ingestTurn(), second = ingestTurn({ parentTurnId: first.turnId }), third = ingestTurn({ parentTurnId: second.turnId, origin: "local_import" });
  const batch = { harness: "codex", nativeSessionId: "thread", turns: [first, second, third] };
  const outcome = await ingestNativeTurns(spaceId, "owner", batch);
  assert.equal(new Set(outcome.turns.map((turn) => turn.sessionId)).size, 1);
  assert.deepEqual(outcome.turns.map((turn) => [turn.created, turn.settled, turn.forked]), [[true, true, false], [true, true, false], [true, true, false]]);
  const replay = await ingestNativeTurns(spaceId, "owner", batch);
  assert.deepEqual(replay.turns.map((turn) => [turn.turnId, turn.sessionId]), outcome.turns.map((turn) => [turn.turnId, turn.sessionId]));
  assert(replay.turns.every((turn) => !turn.created && !turn.changed));
  const rows = await database.select().from(sessionTurns).where(eq(sessionTurns.sessionId, outcome.turns[0].sessionId));
  assert.deepEqual(rows.map((row) => row.sequence).sort(), [1, 2, 3]);
  assert.equal(rows.find((row) => row.id === first.turnId)?.meta.initiator, "human");
  const imported = rows.find((row) => row.id === third.turnId);
  assert.equal(imported?.meta.nativeSync.origin, "local_import");
  assert.equal(imported?.meta.initiator, undefined);
  // A later batch continues from a parent recorded earlier.
  const fourth = ingestTurn({ parentTurnId: third.turnId });
  assert.equal((await ingestNativeTurns(spaceId, "owner", { ...batch, turns: [fourth] })).turns[0].sessionId, outcome.turns[0].sessionId);
});

test("a running Turn is taken over for live progress, then settles in place", async () => {
  const spaceId = crypto.randomUUID();
  const running = ingestTurn({ result: null });
  const started = await ingestNativeTurns(spaceId, "owner", { harness: "pi", nativeSessionId: "s", turns: [running] });
  assert.equal(started.turns[0].settled, false);
  assert.deepEqual(progress.filter(([, id]) => id === running.turnId).map(([kind]) => kind), ["cache", "adopt"]);
  assert.deepEqual((await knownNativeTurns(spaceId, [running.turnId])).turns.map((turn) => turn.settled), [false]);
  const settled = await ingestNativeTurns(spaceId, "owner", { harness: "pi", nativeSessionId: "s", turns: [{ ...running, result }] });
  assert.equal(settled.turns[0].changed, true);
  assert.deepEqual(progress.filter(([, id]) => id === running.turnId).map(([kind]) => kind), ["cache", "adopt", "clear", "release"]);
  assert.deepEqual((await knownNativeTurns(spaceId, [running.turnId, crypto.randomUUID()])).turns.map((turn) => [turn.turnId, turn.settled]), [[running.turnId, true]]);
  assert.deepEqual((await knownNativeTurns(crypto.randomUUID(), [running.turnId])).turns, [], "another Space never learns of the Turn");
});

test("a native result for a Turn the server already settled does not stall the transcript", async () => {
  const spaceId = crypto.randomUUID();
  const first = ingestTurn();
  await ingestNativeTurns(spaceId, "owner", { harness: "pi", nativeSessionId: "s", turns: [first] });
  const next = ingestTurn({ parentTurnId: first.turnId });
  const outcome = await ingestNativeTurns(spaceId, "owner", { harness: "pi", nativeSessionId: "s", turns: [{ ...first, result: { ...result, messages: [{ content: content("rewritten") }] } }, next] });
  assert.deepEqual(outcome.turns.map((turn) => [turn.settled, turn.changed]), [[true, false], [true, true]]);
  const messages = await database.select().from(sessionMessages).where(eq(sessionMessages.turnId, first.turnId));
  assert(!messages.some((message) => JSON.stringify(message.content).includes("rewritten")), "the recorded result stands");
});

test("two transcripts continuing one Turn fork the later one into its own Session", async () => {
  const spaceId = crypto.randomUUID();
  const root = ingestTurn();
  const [base] = (await ingestNativeTurns(spaceId, "owner", { harness: "pi", nativeSessionId: "a", turns: [root] })).turns;
  await ingestNativeTurns(spaceId, "owner", { harness: "pi", nativeSessionId: "a", turns: [ingestTurn({ parentTurnId: root.turnId })] });
  const branch = ingestTurn({ parentTurnId: root.turnId }), after = ingestTurn({ parentTurnId: branch.turnId });
  const forked = await ingestNativeTurns(spaceId, "owner", { harness: "pi", nativeSessionId: "b", turns: [branch, after] });
  assert.equal(forked.turns[0].forked, true);
  assert.notEqual(forked.turns[0].sessionId, base.sessionId);
  assert.equal(forked.turns[1].sessionId, forked.turns[0].sessionId, "later Turns follow their parent into the fork");
  published.length = 0;
  await publishNativeIngest(spaceId, forked.effects);
  assert.deepEqual(published.filter(([kind]) => kind === "session.created"), [["session.created", forked.turns[0].sessionId, base.sessionId]], "the fork is announced once, with its lineage");
});

test("ingest reports what it created and settled, so live Turns are announced and imported ones are not", async () => {
  const spaceId = crypto.randomUUID();
  const live = ingestTurn(), imported = ingestTurn({ parentTurnId: live.turnId, origin: "local_import" });
  const { effects } = await ingestNativeTurns(spaceId, "owner", { harness: "pi", nativeSessionId: "e", turns: [live, imported] });
  assert.equal(effects.createdSessions.length, 1, "one new Session");
  assert.deepEqual(effects.turns.map((turn) => [turn.turnId, turn.created, turn.changed, turn.imported]), [[live.turnId, true, true, false], [imported.turnId, true, true, true]]);
  published.length = 0;
  await publishNativeIngest(spaceId, effects);
  const sessionId = effects.turns[0].sessionId;
  assert.deepEqual(published.filter(([, id]) => id === sessionId).map(([kind]) => kind), ["session.created", "session.updated"], "the Session is announced once");
  assert.deepEqual(published.filter(([, id]) => id === live.turnId).map(([kind]) => kind),
    ["turn.created", "message.user", "turn.updated", "turn.finalized", "message.assistant"], "an open chat sees the live Turn begin and settle");
  assert(!published.some(([kind, id]) => kind !== "postprocess" && id === imported.turnId), "imported history is not announced Turn by Turn");
  assert.equal(published.filter(([kind]) => kind === "postprocess").length, 2, "every settled message is post-processed, imported ones included");
  const replay = await ingestNativeTurns(spaceId, "owner", { harness: "pi", nativeSessionId: "e", turns: [live, imported] });
  assert.deepEqual(replay.effects, { createdSessions: [], turns: [], callers: [] }, "a replay announces nothing");
});

test("a subagent's thread starts an agent Session that its caller Turn links to", async () => {
  const { spaceId, binding } = await root();
  const caller = { sessionId: binding.sessionId, turnId: binding.turnId };
  const child = start({ harness: "claude", nativeSessionId: "agent-x", caller: { ...caller, toolCallId: "toolu_agent" } });
  const started = await startNativeTurn(spaceId, "owner", child);
  const origin = { kind: "prompt", spaceId, ...caller, toolCallId: "toolu_agent", depth: 1 };
  const [session] = await database.select().from(spaceSessions).where(eq(spaceSessions.id, started.binding.sessionId));
  assert.notEqual(session.id, binding.sessionId);
  assert.deepEqual(session.meta.origin, origin);
  const turn = await getOwnedNativeTurn(spaceId, "owner", started.binding.sessionId, child.turnId);
  assert.equal(turn.meta.initiator, "agent");
  assert.deepEqual(turn.meta.origin, origin);
  const sent = await getOwnedNativeTurn(spaceId, "owner", binding.sessionId, binding.turnId);
  assert.deepEqual(sent.meta.messagesSent, [{ spaceId, sessionId: started.binding.sessionId, turnId: child.turnId, kind: "prompt", toolCallId: "toolu_agent" }]);
  assert.deepEqual(started.callerTurn, { spaceId, ...caller });
  const replay = await startNativeTurn(spaceId, "owner", { ...child, caller });
  assert.deepEqual([replay.created, replay.callerTurn], [false, null]);
  const otherSpace = crypto.randomUUID(), across = await startNativeTurn(otherSpace, "owner", start({ caller }));
  assert.deepEqual(across.callerTurn, { spaceId, ...caller });
  const hidden = await startNativeTurn(spaceId, "no-session-access", start({ caller }));
  const unlinked = await getOwnedNativeTurn(spaceId, "no-session-access", hidden.binding.sessionId, hidden.binding.turnId);
  assert.deepEqual([unlinked.meta.initiator, unlinked.meta.origin, hidden.callerTurn], ["agent", undefined, null]);
});

test("a background task's Turn is automation woken from its call, and follows the Session instead of forking it", async () => {
  const { spaceId, binding } = await root();
  const launch = { sessionId: binding.sessionId, parentTurnId: binding.turnId };
  const trigger = { kind: "background_task", turnId: binding.turnId, toolCallId: "toolu_bg" };
  const cohub = await startNativeTurn(spaceId, "owner", start({ ...launch, nativeSessionId: "other" }));
  const woken = start({ ...launch, trigger });
  await assert.rejects(startNativeTurn(spaceId, "owner", woken), /unsettled Turn/);
  await completeNativeTurn(spaceId, "owner", cohub.binding.sessionId, cohub.binding.turnId, result);
  const started = await startNativeTurn(spaceId, "owner", woken);
  assert.deepEqual([started.binding.sessionId, started.binding.forked, started.fork], [binding.sessionId, false, null]);
  const turn = await getOwnedNativeTurn(spaceId, "owner", binding.sessionId, woken.turnId);
  assert.deepEqual([turn.sequence, turn.meta.initiator, turn.meta.origin], [3, "automation", { kind: "background_task", spaceId, sessionId: binding.sessionId, turnId: binding.turnId, toolCallId: "toolu_bg", depth: 1 }]);
  const sent = await getOwnedNativeTurn(spaceId, "owner", binding.sessionId, binding.turnId);
  assert.equal(sent.meta.messagesSent, undefined, "a background task is not a message sent elsewhere");
  const { trigger: _trigger, ...replay } = woken;
  assert.equal((await startNativeTurn(spaceId, "owner", replay)).created, false);
  const other = await root();
  const stray = await startNativeTurn(other.spaceId, "owner", start({ sessionId: other.binding.sessionId, parentTurnId: other.binding.turnId, trigger }));
  const strayTurn = await getOwnedNativeTurn(other.spaceId, "owner", other.binding.sessionId, stray.binding.turnId);
  assert.deepEqual([strayTurn.meta.initiator, strayTurn.meta.origin], ["automation", undefined]);
});

test("a local background command is its Turn's run_command Task: reported once, final once ended, and reconciled with the Runtime", async () => {
  const { spaceId, binding } = await root();
  const key = { harness: "claude", nativeSessionId: "native", taskId: "b1" };
  const task = { ...key, turnId: binding.turnId, toolCallId: "toolu_bg", command: "make test", cwd: "/repo", startedAt: new Date().toISOString() };
  const rows = async () => await database.select().from(taskRuns).where(eq(taskRuns.spaceId, spaceId));
  assert.deepEqual(await recordNativeTask(spaceId, "owner", { ...task, turnId: crypto.randomUUID() }), { recorded: false }, "a Turn not yet synced is retried");
  assert.deepEqual(await recordNativeTask(spaceId, "owner", task), { recorded: true });
  await recordNativeTask(spaceId, "owner", task);
  const [running] = await rows();
  assert.deepEqual([running.taskType, running.status, running.sessionId, running.turnId, running.userUuid], ["run_command", "running", binding.sessionId, binding.turnId, "owner"]);
  assert.deepEqual(running.payload.data.origin, { kind: "bash_tool_call", sessionId: binding.sessionId, turnId: binding.turnId, toolCallId: "toolu_bg" });
  const end = { reason: "exited", exitCode: 3, output: "boom\u0000", outputTruncated: false, finishedAt: new Date(Date.parse(task.startedAt) + 5000).toISOString() };
  await recordNativeTask(spaceId, "owner", { ...task, end });
  const [ended] = await rows();
  assert.equal(ended.id, running.id);
  assert.deepEqual([ended.status, ended.result.exitCode, ended.result.termination, ended.result.durationMs, ended.result.ok], ["completed", 3, { reason: "exited", exitCode: 3 }, 5000, true]);
  assert.deepEqual(ended.result.content.map((block) => block.type), ["tool_use", "tool_result"]);
  await recordNativeTask(spaceId, "owner", task);
  await recordNativeTask(spaceId, "owner", { ...task, end: { ...end, reason: "aborted", exitCode: null } });
  const other = await root();
  await recordNativeTask(other.spaceId, "owner", { ...task, turnId: other.binding.turnId });
  assert.deepEqual((await rows()).map((row) => [row.status, row.result.exitCode]), [["completed", 3]]);
  assert.equal(published.filter(([type, id]) => type.startsWith("task.") && id === running.id).length, 2, "created, then ended once");

  const kept = { ...task, taskId: "b2" }, lost = { ...task, taskId: "b3" };
  await recordNativeTask(spaceId, "owner", kept);
  await recordNativeTask(spaceId, "owner", lost);
  assert.deepEqual(await reconcileNativeTasks(spaceId, [{ ...key, taskId: "b2" }]), { settled: 1, stop: [] });
  const byTask = new Map((await rows()).map((row) => [row.payload.data.runtime.taskId, row]));
  assert.equal(byTask.get("b2").status, "running");
  assert.deepEqual([byTask.get("b3").status, byTask.get("b3").result.termination.reason], ["completed", "aborted"]);
  assert.equal(byTask.get("b1").result.exitCode, 3, "an ended Task keeps its result");
  assert.deepEqual((await database.select().from(taskRuns).where(eq(taskRuns.spaceId, other.spaceId))).map((row) => row.status), ["running"], "only the Space's own Runtime reconciles it");
  await database.update(taskRuns).set({ startedAt: new Date(Date.now() - 7 * 60 * 60_000) }).where(eq(taskRuns.spaceId, other.spaceId));
  assert.equal(await settleUnreportedNativeTasks(spaceId), 0);
  assert.equal(await settleUnreportedNativeTasks(other.spaceId), 1);
  const otherTask = { ...task, turnId: other.binding.turnId };
  assert.deepEqual(await reconcileNativeTasks(other.spaceId, [key]), { settled: 0, stop: [] });
  const otherRows = async () => await database.select().from(taskRuns).where(eq(taskRuns.spaceId, other.spaceId));
  assert.deepEqual((await otherRows()).map((row) => [row.status, row.result]), [["running", null]]);
  await settleUnreportedNativeTasks(other.spaceId);
  await recordNativeTask(other.spaceId, "owner", { ...otherTask, end: { ...end, exitCode: 0 } });
  assert.deepEqual((await otherRows()).map((row) => [row.status, row.result.exitCode, row.result.inferred]), [["completed", 0, undefined]]);
});

test("a background command is stopped where it runs; an ended one or an unreachable Runtime fails clearly", async () => {
  const { spaceId, binding } = await root();
  const key = { harness: "claude", nativeSessionId: "native", taskId: "s1" };
  await recordNativeTask(spaceId, "owner", { ...key, turnId: binding.turnId, toolCallId: "toolu_s", command: "sleep 99", cwd: "/repo", startedAt: new Date().toISOString() });
  const [run] = await database.select().from(taskRuns).where(eq(taskRuns.spaceId, spaceId));
  runtimeOwner = null;
  await assert.rejects(stopBackgroundCommand(run, "owner"), /offline/);
  runtimeOwner = "owner";
  runtimeClient = { name: "cli", version: "10.21.0" };
  await assert.rejects(stopBackgroundCommand(run, "owner"), /update the Cohub CLI/);
  runtimeClient = { name: "cli", version: "10.22.0", taskStop: true };
  stops.length = 0;
  await stopBackgroundCommand(run, "owner");
  const event = { taskRunId: run.id, spaceId, actorUserId: "owner", runtime: key };
  assert.deepEqual(stops.map(([op, target, value]) => [op, target, { ...value, timestamp: 0 }]), [
    ["set", `task:${run.id}:stop`, { ...event, timestamp: 0 }],
    ["publish", "pubsub:task:stop", { ...event, timestamp: 0 }],
  ], "kept for a command still queued, and pushed to the one running it");
  assert.deepEqual(await reconcileNativeTasks(spaceId, [key]), { settled: 0, stop: [key] }, "a Runtime that was away hears the stop when it reconnects");
  await assert.rejects(stopBackgroundCommand({ ...run, status: "completed" }, "owner"), /already ended/);
  runtimeOwner = null; runtimeClient = undefined;
});
