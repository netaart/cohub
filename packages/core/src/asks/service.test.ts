import assert from "node:assert/strict";
import { after, test } from "node:test";
import * as schema from "@cohub/db";
import { drizzle } from "drizzle-orm/pglite";
import { createTestDatabase } from "../../../../scripts/test/database.mjs";
import type { PermissionStore } from "../permissions/index.js";
import type { SubmitSessionPromptInput } from "../sessions/prompt.js";
import { findGenerationPermits, spendRefusedPermits } from "./permits.js";
import { ASK_LIVE_TTL_MS } from "@cohub/protocol";
import { AskError, cancelTurnAsks, createAskService } from "./service.js";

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
const told: string[] = [];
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
  changeHook: async ({ answers, base }) => ({ ...base, state: `Picks: ${Object.keys(answers).length}`, questions: {
    go: { ...question.go, criteria: { stop: "Stop", less: "Generate fewer" } },
  } }),
  enqueueContinue: async () => undefined,
  wakeSession: async ({ sessionId }) => woken.push(sessionId),
  claimToolCall: async () => callRunning,
  onLiveSettled: async (ask) => told.push(ask.id),
  logger: { warn: () => undefined },
});

const question = { go: { type: "choice" as const, instructions: "Generate all 10?", criteria: { go: "Generate", stop: "Stop" } } };
const go = { go: { type: "choice" as const, choice: "go" } };
const agentAsk = (sessionId: string, turnId: string) =>
  asks.create({ spaceId, sessionId, userId: owner, turnId, toolCallId: "call-3", requestSource: null, initiator: "agent", title: "Cost", questions: question });

test("drafts are private, do not settle a gate and are revalidated on submit", async () => {
  const sessionId = await newSession();
  const ask = await asks.create({
    spaceId, sessionId, userId: owner, turnId: null, toolCallId: null, requestSource: null, initiator: "automation",
    questions: question, defaults: go,
    gate: { path: "cost", scope: "space", data: { original: 10 }, digest: "abc", quoteUsd: 1, change: { revision: "rev", input: "private" } },
  });
  assert.equal(ask.canChange, true);
  assert.deepEqual(ask.defaults, go);
  assert.equal((await asks.get(sessionId, ask.id, "other")).canChange, undefined);
  await assert.rejects(asks.change(sessionId, ask.id, "other", go), { code: "ask_not_answerer" });
  assert.equal((await asks.change(sessionId, ask.id, owner, {})).state, "Picks: 0");
  assert.deepEqual(await asks.get(sessionId, ask.id, owner), ask);
  await assert.rejects(asks.answer(sessionId, ask.id, owner, go), { code: "invalid_answer" });
  const final = await asks.answer(sessionId, ask.id, owner, { go: { type: "choice", choice: "less" } });
  assert.equal(final.state, "Picks: 1");
  assert.equal(final.canChange, undefined);
  assert.deepEqual((await findGenerationPermits(db, { sessionId, digest: "abc" })).get("cost")?.ask.data, { original: 10 });
  await assert.rejects(asks.change(sessionId, ask.id, owner, {}), { code: "ask_answered" });
});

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

test("an agent withdraws only what its own Turn asked", async () => {
  const sessionId = await newSession();
  const turnId = await newTurn(sessionId, "running");
  callRunning = false;
  const own = await agentAsk(sessionId, turnId).finally(() => { callRunning = true; });
  const message = await held(sessionId, "m-cancel");
  const denied = (error: unknown) => error instanceof AskError && error.code === "ask_cancel_requires_person";

  await assert.rejects(asks.dismiss(sessionId, message.id, owner, { delegate: { turnId: null } }), denied, "a token without a Turn cancels nothing");
  await assert.rejects(asks.dismiss(sessionId, message.id, owner, { delegate: { turnId } }), denied, "nor a held message");
  await assert.rejects(asks.dismiss(sessionId, own.id, owner, { delegate: { turnId: await newTurn(sessionId, "running") } }), denied, "nor another Turn's question");
  assert.equal((await asks.dismiss(sessionId, own.id, owner, { delegate: { turnId } })).status, "cancelled");
  assert.equal((await asks.dismiss(sessionId, message.id, owner)).status, "cancelled", "the person still can");
});

test("a refusal spends the older answers too, so a retry asks again", async () => {
  const sessionId = await newSession();
  const answer = (consumed: boolean, minutesAgo: number) => client.query<{ id: string }>(
    `INSERT INTO v2.session_asks (space_id, session_id, initiator, requested_by, answerer_id, questions, status, answers, answered_by, answered_at, consumed_at, subject_digest, trigger, continuation)
     VALUES ($1, $2, 'automation', $3, $3, $4, 'answered', $5, $3, now() - make_interval(mins => $6), $7, 'digest', '{"event":"generation.submit","path":"cost.ts","scope":"space"}', 'none') RETURNING id`,
    [spaceId, sessionId, owner, JSON.stringify(question), JSON.stringify(go), minutesAgo, consumed ? new Date() : null]);
  const earlier = (await answer(false, 15)).rows[0]?.id as string;
  await client.query("UPDATE v2.session_asks SET subject_digest = 'before' WHERE id = $1", [earlier]);
  await answer(false, 10);
  const refused = (await answer(false, 5)).rows[0]?.id as string;
  await spendRefusedPermits(db, { sessionId, askIds: [earlier, refused], by: "task-2" });
  assert.equal((await findGenerationPermits(db, { sessionId, digest: "before" })).size, 0);
  assert.equal((await findGenerationPermits(db, { sessionId, digest: "digest" })).size, 0);
  const later = (await answer(false, 1)).rows[0]?.id;
  await spendRefusedPermits(db, { sessionId, askIds: [refused], by: "task-3" });
  assert.equal((await findGenerationPermits(db, { sessionId, digest: "digest" })).get("cost.ts")?.ask.id, later, "an answer given after the refusal stands");
});

test("a local Harness's question goes to the Turn's sender, tells the Runtime, and closes with the Turn", async () => {
  const sessionId = await newSession();
  const turnId = await newTurn(sessionId, "running");
  members.add("sender");
  const pick = { scope: { type: "choice" as const, instructions: "Which parts?", criteria: { "1": "API", "2": "Web" }, details: { "2": "Desktop and mobile" }, multiple: true } };
  const live = (toolCallId: string, expiresInMs?: number) => asks.create({
    spaceId, sessionId, userId: owner, turnId, toolCallId, requestSource: null, initiator: "agent", questions: pick, expiresInMs, live: { answererId: "sender" },
  });
  const ask = await live("item-1", 7 * 24 * 60 * 60_000);
  assert.equal(ask.continuation.kind, "live");
  assert.equal(ask.answererId, "sender");
  assert.ok(Date.parse(ask.expiresAt ?? "") - Date.now() <= ASK_LIVE_TTL_MS, "the Harness holds its Turn, so it waits at most the live limit");
  assert.equal((await live("item-1")).id, ask.id, "asking again after a reconnect finds the same question");

  await assert.rejects(asks.answer(sessionId, ask.id, "sender", { scope: { type: "choice", choice: "1" } }), (error: unknown) => error instanceof AskError && error.status === 422);
  assert.equal((await asks.answer(sessionId, ask.id, "sender", { scope: { type: "choices", choices: ["2", "1"] } })).status, "answered");
  assert.deepEqual([told.splice(0), woken.splice(0)], [[ask.id], []], "the Runtime hears; no Turn wakes");

  const open = await live("item-2");
  await cancelTurnAsks(db, { turnId, reason: "steered", by: null });
  const [closed] = await asks.list(sessionId, "sender", { status: "all" });
  assert.deepEqual([closed?.id, closed?.status, closed?.cancelReason], [open.id, "cancelled", "steered"]);
});
