import assert from "node:assert/strict";
import { after, test } from "node:test";
import * as schema from "@cohub/db";
import { drizzle } from "drizzle-orm/pglite";
import { createTestDatabase } from "../../../../scripts/test/database.mjs";
import type { PermissionStore } from "../permissions/index.js";
import type { SubmitSessionPromptInput } from "../sessions/prompt.js";
import { AskError, createAskService } from "./service.js";

const client = await createTestDatabase();
after(() => client.close());
const db = drizzle(client, { schema }) as unknown as Parameters<typeof createAskService>[0]["db"];

async function insertId(sql: string, params: unknown[] = []) {
  const [row] = (await client.query<{ id: string }>(sql, params)).rows;
  assert.ok(row);
  return row.id;
}

const owner = "owner";
const members = new Set([owner]);
const spaceId = await insertId(`INSERT INTO v2.spaces (user_uuid, name) VALUES ('${owner}', 'Asks') RETURNING id`);
await client.exec(`INSERT INTO v2.space_members (space_id, user_id, role, created_by, updated_by) VALUES ('${spaceId}', '${owner}', 'host', '${owner}', '${owner}')`);

const permissions: PermissionStore = {
  getSpaceMemberRole: async (_spaceId, userId) => (members.has(userId) ? "host" : null),
  getAccessPolicy: async () => null,
  getSessionSpaceId: async () => spaceId,
};

async function newSession() {
  return insertId(`INSERT INTO v2.space_sessions (space_id, user_uuid, title) VALUES ($1, $2, 'Chat') RETURNING id`, [spaceId, owner]);
}

async function newTurn(sessionId: string, status: string, meta: Record<string, unknown> = {}) {
  return insertId(
    `INSERT INTO v2.session_turns (session_id, space_id, sequence, intent, status, meta, user_content, user_uuid)
     VALUES ($1, $2, (SELECT coalesce(max(sequence), 0) + 1 FROM v2.session_turns WHERE session_id = $1), 'followup', $3, $4, '[]', $5) RETURNING id`,
    [sessionId, spaceId, status, JSON.stringify(meta), owner],
  );
}

const submitted: SubmitSessionPromptInput[] = [];
const woken: string[] = [];
const changed: string[] = [];
let callRunning = true;
const asks = createAskService({
  db,
  permissions,
  services: () => ({
    async submitPrompt(input) {
      submitted.push(input);
      return { turnId: await newTurn(input.sessionId, "queued", { askId: input.askId, clientMessageId: input.clientMessageId, source: input.source }) } as never;
    },
  }),
  enqueueContinue: async () => undefined,
  wakeSession: async ({ sessionId }) => woken.push(sessionId),
  onChanged: async ({ sessionId }) => { changed.push(sessionId); },
  claimToolCall: async () => callRunning,
  logger: { warn: () => undefined },
});

const question = { go: { type: "choice" as const, instructions: "Generate all 10?", criteria: { go: "Generate", stop: "Stop" } } };
const go = { go: { type: "choice" as const, choice: "go" } };
const agentAsk = (sessionId: string, turnId: string) =>
  asks.create({ spaceId, sessionId, userId: owner, turnId, toolCallId: "call-3", requestSource: null, initiator: "agent", title: "Cost", questions: question });

test("a question from a tool call is answered once and wakes its suspended Turn", async () => {
  const sessionId = await newSession();
  const turnId = await newTurn(sessionId, "running");
  const ask = await agentAsk(sessionId, turnId);
  assert.equal(ask.continuation.kind, "suspend");
  assert.equal(ask.expiresAt, null);
  assert.equal((await agentAsk(sessionId, turnId)).id, ask.id, "a retried request finds the first question");
  assert.deepEqual((await asks.list(sessionId, owner)).map((item) => item.id), [ask.id]);

  await assert.rejects(asks.answer(sessionId, ask.id, "someone-else", go), (error: unknown) => error instanceof AskError && error.status === 403);
  await assert.rejects(asks.answer(sessionId, ask.id, owner, { go: { type: "choice", choice: "maybe" } }), (error: unknown) => error instanceof AskError && error.status === 422);
  const answer = { go: { type: "choice" as const, choice: "stop", text: "too pricey" } };
  assert.equal((await asks.answer(sessionId, ask.id, owner, answer)).status, "answered");
  assert.deepEqual(woken.splice(0), [sessionId]);
  assert.equal((await asks.answer(sessionId, ask.id, owner, { go: { text: "too pricey", choice: "stop", type: "choice" } })).status, "answered", "a retried answer is accepted");
  await assert.rejects(asks.answer(sessionId, ask.id, owner, go), (error: unknown) =>
    error instanceof AskError && error.status === 409 && error.ask?.answers?.go?.type === "choice" && error.ask.answers.go.choice === "stop");
  await assert.rejects(asks.dismiss(sessionId, ask.id, owner), (error: unknown) => error instanceof AskError && error.status === 409);
  assert.deepEqual(woken, [], "only the first answer wakes the Turn");
  assert.equal((await asks.list(sessionId, owner)).length, 0);
});

const held = (sessionId: string, clientMessageId: string, extra: Partial<SubmitSessionPromptInput> = {}) => {
  const input = { spaceId, sessionId, userId: owner, content: [{ type: "text" as const, text: "make 10 videos" }], clientMessageId, source: "web", ...extra } as SubmitSessionPromptInput;
  const request = { content: input.content, model: null, provider: null, thinkingLevel: null };
  return asks.hold({
    input,
    asked: { path: ".cohub/hooks/cost.ts", scope: "space", ask: { title: "Confirm", questions: question }, data: { estimate: 20 }, request, completed: [], revisions: {} },
    resume: { path: ".cohub/hooks/cost.ts", completed: [], revisions: {}, request, data: { estimate: 20 }, runs: [], durationMs: 1, taskRunId: "task-1" },
  });
};

test("a question from a call that already returned waits in place instead of suspending", async () => {
  const sessionId = await newSession();
  const turnId = await newTurn(sessionId, "running");
  callRunning = false;
  try {
    const ask = await agentAsk(sessionId, turnId);
    assert.equal(ask.continuation.kind, "none");
    await asks.answer(sessionId, ask.id, owner, go);
    assert.deepEqual(woken.splice(0), [], "nothing waits on the Turn");
  } finally {
    callRunning = true;
  }
});

test("a held prompt is sent once, as a follow-up, after its answer", async () => {
  const sessionId = await newSession();
  const ask = await held(sessionId, "m1", { intent: "steer" });
  assert.equal(ask.continuation.kind, "resume");
  assert.deepEqual(ask.held?.content, [{ type: "text", text: "make 10 videos" }], "the sender sees what is held");
  assert.equal((await asks.list(sessionId, "viewer"))[0]?.held?.content, undefined, "others do not");
  assert.equal((await held(sessionId, "m1")).id, ask.id, "a retried submission finds the same question");

  await asks.answer(sessionId, ask.id, owner, go);
  assert.equal((await held(sessionId, "m1")).id, ask.id, "nor after it is answered");
  assert.equal(await asks.proceed(ask.id), "completed");
  const [sent] = submitted.splice(0);
  assert.equal(sent?.askId, ask.id);
  assert.equal(sent?.intent, "followup", "a steer meant for the Turn running then");
  assert.deepEqual(sent?.resumeAsk?.answers, go);
  assert.deepEqual(sent?.resumeAsk?.data, { estimate: 20 });
});

test("sweep cancels questions left waiting on a Turn that already ended", async () => {
  const orphanSession = await newSession();
  const orphanTurn = await newTurn(orphanSession, "completed");
  const orphan = await agentAsk(orphanSession, orphanTurn);
  assert.equal(orphan.continuation.kind, "suspend");
  const liveSession = await newSession();
  const liveTurn = await newTurn(liveSession, "suspended");
  const live = await agentAsk(liveSession, liveTurn);

  changed.length = 0;
  const result = await asks.sweep();
  assert.ok(result.orphaned >= 1);
  assert.ok(changed.includes(orphanSession), "the Session is told its awaiting input changed");
  assert.ok(!changed.includes(liveSession), "a question on a suspended Turn is left alone");

  const closed = await asks.get(orphanSession, orphan.id, owner);
  assert.deepEqual([closed.status, closed.cancelReason], ["cancelled", "stopped"]);
  assert.equal((await asks.get(liveSession, live.id, owner)).status, "pending");
});

