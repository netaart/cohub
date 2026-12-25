import assert from "node:assert/strict";
import { test } from "node:test";
import { contextToPiMessages } from "@cohub/protocol/runtime";
import { normalizeAssistantTurn } from "../assistant-message-normalizer.js";
import { toLlmMessages } from "../runtime/llm-messages.js";
import { readGoogleStream } from "@earendil-works/pi-ai/api/google-generative-ai";
import { convertMessages } from "@earendil-works/pi-ai/api/google-shared";
import { normalizeContext } from "@earendil-works/pi-ai/utils/transcript";
import { createTestDatabase } from "../../../../scripts/test/database.mjs";
import { drizzle } from "drizzle-orm/pglite";
import * as schema from "@cohub/db";
import { createRuntimeContextReader } from "../runtime/context-reader.js";
import {
  applyAssistantMessageEvent, applyToolExecutionEnd, createAssistantStreamState,
  mergeFinalAssistantContentWithStreamOrder, projectAssistantStreamState,
} from "../stream/assistant-stream-state.js";

test("Chat restores Gemini signatures on their original text, thinking and tool blocks", () => {
  const content = [
    { type: "thinking", thinking: "", thinkingSignature: btoa("thought") },
    { type: "text", text: "", textSignature: btoa("text") },
    { type: "toolCall", id: "call", name: "test", arguments: {}, thoughtSignature: btoa("call") },
  ];
  const api = "google-generative-ai";
  const saved = normalizeAssistantTurn({ api, content }, []);
  const [restored] = contextToPiMessages([{
    id: "message", turnId: "turn", role: "assistant", content: saved.content,
    provider: "cohub", model: "gemini-4-neon", meta: { nativeApi: api },
  }]);
  assert.deepEqual(restored?.content, content);
  assert.equal(restored?.api, api);
  assert.equal(restored?.model, "gemini-4-neon");
  assert.equal(restored?.provider, "cohub");
});

test("Chat merges streamed tool calls by id and replays the saved native order from Postgres", async (t) => {
  const model = {
    api: "google-generative-ai" as const, provider: "cohub", id: "gemini-4-neon", name: "Gemini", credential: "platform" as const,
    baseUrl: "https://example.invalid", input: ["text" as const], reasoning: true, maxTokens: 512, contextWindow: 8192,
    cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
  };
  const parts = [
    { text: "before", thoughtSignature: btoa("text") },
    { text: "", thought: true, thoughtSignature: btoa("empty") },
    { functionCall: { id: "one", name: "check", args: { n: 1 } }, thoughtSignature: btoa("call-one") },
    { functionCall: { id: "two", name: "check", args: { n: 2 } }, thoughtSignature: btoa("call-two") },
  ];
  async function* chunks() {
    yield { candidates: [{ content: { parts } }] };
    yield JSON.parse('{"candidates":[{"finishReason":"STOP"}]}');
  }
  const stream = readGoogleStream(model, chunks());
  const state = createAssistantStreamState();
  for await (const event of stream) applyAssistantMessageEvent(state, event);
  const final = await stream.result();
  assert.equal(final.stopReason, "toolUse");
  const results = ["two", "one"].map((toolCallId) => ({ toolCallId, toolName: "check", content: "ok", isError: false }));
  for (const result of results) applyToolExecutionEnd(state, result);
  const snapshot = projectAssistantStreamState(state);
  const merged = mergeFinalAssistantContentWithStreamOrder(final.content, snapshot, model.api);
  const partial = snapshot.filter((block) => block.type !== "thinking");
  assert.deepEqual(mergeFinalAssistantContentWithStreamOrder(final.content, partial, model.api), merged);
  const saved = normalizeAssistantTurn({ ...final, content: merged }, results);
  const calls = saved.content.filter((block) => block.type === "tool_use");
  assert.deepEqual(calls.map((call) => call._meta?.toolStatus), ["done", "done"]);
  assert.deepEqual(calls.map((call) => call.thoughtSignature), [btoa("call-one"), btoa("call-two")]);
  const engine = await createTestDatabase();
  t.after(() => engine.close());
  const db = drizzle(engine, { schema });
  const sessionId = crypto.randomUUID(), spaceId = crypto.randomUUID(), turnId = crypto.randomUUID();
  await db.insert(schema.spaceSessions).values({ id: sessionId, spaceId });
  await db.insert(schema.sessionTurns).values({ id: turnId, sessionId, spaceId, sequence: 1, status: "completed", userContent: [] });
  await db.insert(schema.sessionMessages).values({
    sessionId, turnId, sequence: 1, role: "assistant", provider: final.provider, model: final.model,
    content: saved.content, meta: { nativeApi: final.api, credential: model.credential }, stopReason: final.stopReason,
  });
  const read = createRuntimeContextReader(db);
  await assert.rejects(read({ sessionId, spaceId: crypto.randomUUID() }), /does not belong/);
  const context = await read({ spaceId, sessionId });
  const messages = contextToPiMessages(context.messages);
  assert.deepEqual(messages[0]?.content, final.content);
  assert.equal(context.messages[0]?.meta?.credential, "platform");
  const history = JSON.parse(JSON.stringify(messages));
  const transcript = normalizeContext({ messages: toLlmMessages(history, "agent") });
  const chat = normalizeContext({ messages: toLlmMessages(history, "chat") });
  assert.deepEqual(convertMessages(model, chat)[0]?.parts, parts.slice(0, 2));
  const switched = { ...model, credential: "user" as const };
  for (const input of [transcript, chat]) {
    const changed = convertMessages(switched, input);
    assert.ok(changed.every((item) => item.parts?.every((part) => !part.thoughtSignature && !part.thought)));
  }
  const native = convertMessages(model, transcript);
  assert.deepEqual(native[0]?.parts, parts);
  assert.deepEqual(native[1]?.parts?.map((part) => part.functionResponse?.id), ["one", "two"]);
  const other = convertMessages({ ...model, id: "gemini-helium" }, transcript);
  assert.ok(other.every((item) => item.parts?.every((part) => !part.thoughtSignature && !part.thought)));
});
