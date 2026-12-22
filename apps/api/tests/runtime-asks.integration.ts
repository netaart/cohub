import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mock, test } from "node:test";
import { AskError } from "@cohub/core/asks";

process.env.LOG_LEVEL = "silent";

let turn: { status: string; meta: Record<string, unknown>; userUuid: string | null } | null = null;
const created: Array<Record<string, unknown>> = [];
const select = () => ({ from: () => ({ innerJoin: () => ({ where: () => ({ limit: async () => turn ? [turn] : [] }) }) }) });
mock.module("../src/db/index.js", { namedExports: { db: { select } } });
mock.module("../src/asks.js", { namedExports: { askService: { create: async (input: Record<string, unknown>) => { created.push(input); return { id: randomUUID(), status: "pending" }; } } } });
let localTurn: Record<string, unknown> | null = null;
mock.module("../src/runtime.js", { namedExports: { getSessionRuntimeTurn: async () => localTurn } });
const { openRuntimeAsk } = await import("../src/runtime-asks.js");
const { readLocalCallerTurn } = await import("../src/caller-turn.js");

const spaceId = randomUUID();
const event = { sessionId: randomUUID(), turnId: randomUUID(), toolCallId: "item-1", ask: { questions: { q1: { type: "noul" as const, instructions: "Go?" } } } };
const local = (meta: Record<string, unknown>) => ({ ...meta, harness: "claude", runtimeRecovery: { state: "executing", ownerUserId: "host" } });
const rejects = (code: string) => (error: unknown) => error instanceof AskError && error.code === code;

test("a running local Turn asks the person who sent it, never the Runtime's owner", async () => {
  turn = { status: "running", meta: local({ userId: "collaborator" }), userUuid: "collaborator" };
  await openRuntimeAsk(spaceId, "host", event);
  assert.deepEqual(created.map(({ userId, live, turnId, toolCallId, initiator }) => ({ userId, live, turnId, toolCallId, initiator })), [
    { userId: "host", live: { answererId: "collaborator" }, turnId: event.turnId, toolCallId: "item-1", initiator: "agent" },
  ]);
});

test("a Turn that ended, runs elsewhere, or came from a channel opens no question", async () => {
  created.length = 0;
  turn = { status: "running", meta: { userId: "collaborator" }, userUuid: "collaborator" };
  await assert.rejects(openRuntimeAsk(spaceId, "host", event), rejects("turn_not_local"), "a cloud Turn");
  turn = { status: "running", meta: local({ userId: "collaborator" }), userUuid: "collaborator" };
  await assert.rejects(openRuntimeAsk(spaceId, "someone-else", event), rejects("turn_not_local"), "another Runtime's Turn");
  turn = { status: "completed", meta: local({ userId: "collaborator" }), userUuid: "collaborator" };
  await assert.rejects(openRuntimeAsk(spaceId, "host", event), rejects("turn_not_running"));
  turn = null;
  await assert.rejects(openRuntimeAsk(spaceId, "host", event), rejects("turn_not_running"));
  turn = { status: "running", meta: local({ userId: "collaborator", source: "feishu" }), userUuid: "collaborator" };
  await assert.rejects(openRuntimeAsk(spaceId, "host", event), rejects("ask_unanswerable"));
  assert.equal(created.length, 0);
});

test("`cohub ask` from a local Turn binds to it only for the Runtime's owner", async () => {
  const turnId = randomUUID(), sessionId = randomUUID();
  const context = (principal: unknown, source: Record<string, string>) => ({
    get: (key: string) => key === "principal" ? principal : key === "requestSource" ? source : undefined,
    req: { header: () => undefined },
  }) as never;
  const host = { type: "user", user: { uuid: "host" } };
  localTurn = { id: turnId, status: "running", userUuid: "collaborator", meta: local({ userId: "collaborator" }) };
  assert.deepEqual(await readLocalCallerTurn(context(host, { turnId }), spaceId, sessionId), { turnId, answererId: "collaborator" });
  assert.equal(await readLocalCallerTurn(context({ type: "user", user: { uuid: "collaborator" } }, { turnId }), spaceId, sessionId), null, "only the Runtime's owner runs its tools");
  assert.equal(await readLocalCallerTurn(context(host, { turnId: randomUUID() }), spaceId, sessionId), null, "another Turn is not this one");
  assert.equal(await readLocalCallerTurn(context({ type: "execution", execution: {} }, { turnId }), spaceId, sessionId), null, "a cloud Turn's token binds as before");
  localTurn = null;
});
