import assert from "node:assert/strict";
import { test } from "node:test";
import { stream as google } from "@earendil-works/pi-ai/api/google-generative-ai";
import { stream as vertex } from "@earendil-works/pi-ai/api/google-vertex";
import { convertMessages } from "@earendil-works/pi-ai/api/google-shared";
import { normalizeContext } from "@earendil-works/pi-ai/utils/transcript";
import { planCompletionCache } from "./completion-cache.js";
import { completionTracking, geminiReplayTarget, toCompletionAssistantMessage, toPiMessages } from "./stream-completion.js";

const model = { api: "google-generative-ai" as const, provider: "cohub", id: "gemini-helium", name: "Gemini",
  credential: "platform" as const, baseUrl: "https://example.invalid/v1beta", input: ["text" as const],
  reasoning: true, contextWindow: 8192, maxTokens: 512, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 } };
const owner = { userId: "u", spaceId: "s", sessionId: "game" };
const user = { role: "user" as const, content: [{ type: "text" as const, text: "next" }] };

test("native Google and Vertex SSE keep signed boundaries through Raw Completion history", async () => {
  const parts = [{ text: "a" }, { thoughtSignature: btoa("empty") }, { text: "b", thoughtSignature: btoa("text") },
    { thought: true, thoughtSignature: btoa("thought") }];
  const chunks = parts.map((part) => ({ content: { parts: [part] } }));
  const sse = [...chunks, { finishReason: "STOP" }].map((candidate) => `data: ${JSON.stringify({ candidates: [candidate] })}\n\n`).join("");
  const options = { apiKey: crypto.randomUUID(), maxRetries: 0,
    fetch: async () => new Response(sse, { headers: { "content-type": "text/event-stream" } }) };
  const context = normalizeContext({ messages: [{ ...user, timestamp: 1 }] });
  const vertexModel = { ...model, api: "google-vertex" as const };
  for (const stream of [google(model, context, options), vertex(vertexModel, context, options)]) {
    let text = "";
    for await (const event of stream) if (event.type === "text_delta") text += event.delta;
    const final = await stream.result();
    assert.equal(final.stopReason, "stop");
    assert.equal(text, "ab");
    const selected = final.api === vertexModel.api ? vertexModel : model;
    const target = geminiReplayTarget({ ...owner, model: selected });
    const reply = toCompletionAssistantMessage(final, target);
    const signatureOnly = { ...reply, content: reply.content.slice(-1) };
    const messages = JSON.parse(JSON.stringify([user, reply, user, signatureOnly, user]));
    const planned = planCompletionCache({ messages, geminiTarget: target, ...owner, systemPrompt: "" });
    const native = convertMessages(selected, normalizeContext({ messages: toPiMessages(planned.messages, target) }));
    assert.deepEqual(native[1]?.parts, [parts[0], { ...parts[1], text: "" }, parts[2], { ...parts[3], text: "" }]);
    assert.deepEqual(native[3]?.parts, [{ ...parts[3], text: "" }]);
    for (const change of [{ userId: "other" }, { spaceId: "other" }, { sessionId: "other" },
      { model: { ...selected, id: "other" } }, { model: { ...selected, provider: "other" } }]) {
      const other = geminiReplayTarget({ ...owner, model: selected, ...change });
      assert.deepEqual(toPiMessages([reply], other)[0]?.content, [{ type: "text", text: "ab" }]);
    }
  }
});

test("only explicit platform Gemini sessions get stable scoped tracking", () => {
  const input = { ...owner, model, completionId: "first" };
  const session = completionTracking(input).cohub_session_uuid;
  assert.ok(session && session !== input.sessionId);
  assert.equal(completionTracking({ ...input, completionId: "next" }).cohub_session_uuid, session);
  for (const change of [{ userId: "other" }, { spaceId: "other" }, { sessionId: "other" }]) {
    assert.notEqual(completionTracking({ ...input, ...change }).cohub_session_uuid, session);
  }
  assert.equal(completionTracking({ ...input, sessionId: undefined }).cohub_session_uuid, undefined);
  assert.equal(completionTracking({ ...input, model: { ...model, credential: "user" } }).cohub_session_uuid, undefined);
});
