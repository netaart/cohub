import assert from "node:assert/strict";
import { test } from "node:test";
import type { AssistantMessage, Model } from "@earendil-works/pi-ai";
import { convertMessages } from "@earendil-works/pi-ai/api/google-shared";
import { readGoogleStream } from "@earendil-works/pi-ai/api/google-generative-ai";
import { readGoogleStream as readVertexStream } from "@earendil-works/pi-ai/api/google-vertex";
import { normalizeContext } from "@earendil-works/pi-ai/utils/transcript";
import type { CompletionMessage } from "@cohub/protocol";
import { planCompletionCache } from "./completion-cache.js";
import { completionTracking, geminiReplayTarget, toCompletionAssistantMessage, toPiMessages } from "./stream-completion.js";

const cost = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 };
const model: Model<"google-generative-ai"> = {
  id: "gemini-helium", provider: "cohub", api: "google-generative-ai", name: "Gemini",
  input: ["text"], baseUrl: "https://example.invalid", reasoning: true, contextWindow: 8192, maxTokens: 512, cost,
};
const owner = { userId: "u", spaceId: "s", sessionId: "game" };
const target = geminiReplayTarget({ ...owner, model });
const reply = (content: AssistantMessage["content"]) => toCompletionAssistantMessage({
  provider: model.provider, model: model.id, api: model.api, role: "assistant", content,
  usage: { ...cost, totalTokens: 0, cost: { ...cost, total: 0 } }, stopReason: "stop", timestamp: 1,
}, target);
const user: CompletionMessage = { role: "user", content: [{ type: "text", text: "continue" }] };
function native(messages: CompletionMessage[], targetModel = model, conversation = owner) {
  const geminiTarget = geminiReplayTarget({ ...conversation, model: targetModel });
  const planned = planCompletionCache({ messages, geminiTarget, ...conversation, systemPrompt: "" });
  return convertMessages(targetModel, normalizeContext({ messages: toPiMessages(planned.messages, geminiTarget) }));
}

test("Gemini preserves signed empty parts, text boundaries and signature-only turns", () => {
  const first = reply([
    { type: "text", text: "a" },
    { type: "thinking", thinking: "", thinkingSignature: btoa("first") },
    { type: "text", text: "b", textSignature: btoa("second") },
    { type: "text", text: "", textSignature: btoa("third") },
  ]);
  const second = reply([{ type: "thinking", thinking: "", thinkingSignature: btoa("last") }]);
  const history = JSON.parse(JSON.stringify([user, first, user, second, user]));
  const contents = native(history);
  assert.deepEqual(contents[1]?.parts, [
    { text: "a" },
    { thought: true, text: "", thoughtSignature: btoa("first") },
    { text: "b", thoughtSignature: btoa("second") },
    { text: "", thoughtSignature: btoa("third") },
  ]);
  assert.deepEqual(contents[3]?.parts, [{ thought: true, text: "", thoughtSignature: btoa("last") }]);
  for (const target of [{ ...model, id: "gemini-4-neon" }, { ...model, provider: "elsewhere" }]) {
    const changed = native(history, target);
    assert.deepEqual(changed.filter((c) => c.role === "model"), [{ role: "model", parts: [{ text: "ab" }] }]);
  }
  const legacy = { ...first, geminiSource: undefined };
  assert.deepEqual(native([legacy])[0]?.parts, [{ text: "ab" }]);
  const vertex = geminiReplayTarget({ ...owner, model: { ...model, api: "google-vertex" } });
  assert.deepEqual(toPiMessages([first], vertex)[0]?.content, [{ type: "text", text: "ab" }]);
  for (const change of [{ userId: "different" }, { spaceId: "different" }, { sessionId: "different" }]) {
    const other = native(history, model, { ...owner, ...change });
    assert.deepEqual(other.filter((c) => c.role === "model"), [{ role: "model", parts: [{ text: "ab" }] }]);
  }
});

test("Gemini and Vertex consume native response parts across chunks and echo the signed boundaries", async () => {
  const parts = [
    { text: "start" },
    { thoughtSignature: btoa("position") },
    { text: "middle", thoughtSignature: btoa("text") },
    { text: "end", thoughtSignature: "" },
    { thought: true, thoughtSignature: btoa("empty") },
    { thought: true, text: "summary", thoughtSignature: btoa("summary") },
  ];
  async function* chunks() {
    for (const part of parts) yield { candidates: [{ content: { parts: [part] } }] };
    yield JSON.parse('{"candidates":[{"finishReason":"STOP"}]}');
  }
  const vertex = { ...model, api: "google-vertex" as const };
  for (const stream of [readGoogleStream(model, chunks()), readVertexStream(vertex, chunks())]) {
    const deltas: string[] = [];
    for await (const event of stream) if (event.type === "text_delta") deltas.push(event.delta);
    assert.equal(deltas.join(""), "startmiddleend");
    const final = await stream.result();
    assert.equal(final.stopReason, "stop");
    const selected = final.api === vertex.api ? vertex : model;
    const source = geminiReplayTarget({ ...owner, model: selected });
    const message = toCompletionAssistantMessage(final, source);
    const history = JSON.parse(JSON.stringify([user, message, user]));
    const projected = toPiMessages(history, source);
    assert.deepEqual(convertMessages(selected, normalizeContext({ messages: projected }))[1]?.parts, [
      parts[0], { ...parts[1], text: "" }, parts[2], { text: "end" }, { ...parts[4], text: "" }, parts[5],
    ]);
  }
});

test("only an explicit platform Gemini conversation has a user- and space-scoped session", () => {
  const input = { model: { ...model, credential: "platform" as const }, userId: "u", spaceId: "s", completionId: "c", sessionId: "play" };
  const session = completionTracking(input).cohub_session_uuid;
  assert.ok(session && session !== input.sessionId);
  assert.equal(completionTracking({ ...input, completionId: "next" }).cohub_session_uuid, session);
  for (const change of [{ userId: "other" }, { spaceId: "other" }, { sessionId: "other" }]) {
    assert.notEqual(completionTracking({ ...input, ...change }).cohub_session_uuid, session);
  }
  assert.equal(completionTracking({ ...input, sessionId: undefined }).cohub_session_uuid, undefined);
  assert.equal(completionTracking({ ...input, model }).cohub_session_uuid, undefined);
});
