import assert from "node:assert/strict";
import { test } from "node:test";
import { convertMessages } from "@earendil-works/pi-ai/api/google-shared";
import { stream as openAIStream } from "@earendil-works/pi-ai/api/openai-completions";
import { transformMessages } from "@earendil-works/pi-ai/api/transform-messages";
import type { ContentBlock } from "@cohub/protocol/core";
import { normalizeContext } from "@earendil-works/pi-ai/utils/transcript";
import { contextToPiMessages, type UsageCredential } from "@cohub/protocol/runtime";
import { toLlmMessages } from "../runtime/llm-messages.js";

const record = {
  id: "history", turnId: "turn", role: "assistant" as const, provider: "cohub", model: "gemini-4-neon",
  content: [
    { type: "thinking" as const, thinking: "", signature: btoa("thinking") },
    { type: "text" as const, text: "", thoughtSignature: btoa("empty") },
    { type: "text" as const, text: "hello", thoughtSignature: btoa("left") },
    { type: "text" as const, text: " " },
    { type: "text" as const, text: "world", thoughtSignature: btoa("right") },
  ],
};
for (const api of ["google-generative-ai", "google-vertex"] as const) {
  const model = { id: record.model, api, provider: record.provider, name: "Gemini", baseUrl: "https://example.invalid",
    input: ["text" as const], reasoning: true, contextWindow: 8192, maxTokens: 512,
    cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 } };
  function replay(mode: "chat" | "agent", source: UsageCredential | undefined, credential: UsageCredential, content = record.content) {
    const history = contextToPiMessages([{ ...record, content, meta: { nativeApi: api, credential: source } }]);
    const messages = toLlmMessages(JSON.parse(JSON.stringify(history)), mode);
    const target = { ...model, credential };
    return convertMessages(target, normalizeContext({ messages }))[0]?.parts ?? [];
  }
  const openai = { ...model, api: "openai-completions" as const, id: "chat", provider: "openai" };
  function project(content: ContentBlock[], mode: "chat" | "agent") {
    const rows = contextToPiMessages([{ ...record, content, meta: { nativeApi: api, credential: "platform" } }]);
    return normalizeContext({ messages: toLlmMessages(JSON.parse(JSON.stringify(rows)), mode) });
  }
  test(`${api}: Chat to OpenAI keeps the visible text without replaying signatures`, async () => {
    const context = project(record.content, "chat");
    const original = structuredClone(context.messages);
    const controller = new AbortController();
    let payload: unknown;
    const stream = openAIStream(openai, context, {
      apiKey: crypto.randomUUID(), signal: controller.signal, maxRetries: 0,
      onPayload(value) {
        payload = value;
        controller.abort();
      },
    });
    await stream.result();
    assert.ok(payload && typeof payload === "object" && "messages" in payload);
    assert.deepEqual(payload.messages, [{ role: "assistant", content: "hello world" }]);
    assert.deepEqual(context.messages, original);
    const sameSource = { ...model, credential: "platform" };
    const native = convertMessages(sameSource, context);
    assert.deepEqual(native[0]?.parts?.map((part) => part.thoughtSignature),
      [btoa("thinking"), btoa("empty"), btoa("left"), undefined, btoa("right")]);
  });
  test(`${api}: plain replay joins text within each tool boundary only`, () => {
    const context = project([
      ...record.content,
      { type: "tool_use", id: "call", name: "read", input: {}, thoughtSignature: btoa("tool") },
      ...record.content,
      { type: "tool_result", tool_use_id: "call", content: "result" },
    ], "agent");
    const [assistant, result] = transformMessages(context.messages, openai);
    assert.deepEqual(assistant?.content, [
      { type: "text", text: "hello world" },
      { type: "toolCall", id: "call", name: "read", arguments: {} },
      { type: "text", text: "hello world" },
    ]);
    assert.equal(result?.role, "toolResult");
    const plain: ContentBlock[] = [{ type: "text", text: "one" }, { type: "text", text: "two" }];
    assert.deepEqual(transformMessages(project(plain, "chat").messages, openai)[0]?.content, plain);
  });
  test(`${api}: chat retains signed empty text and thinking in native order`, () => {
    const parts = replay("chat", "platform", "platform", record.content.slice(0, 2));
    assert.deepEqual(parts, [{ thought: true, text: "", thoughtSignature: btoa("thinking") }, { text: "", thoughtSignature: btoa("empty") }]);
  });
  for (const mode of ["agent", "chat"] as const) {
    test(`${api}: ${mode} preserves whitespace between signed parts`, () => {
      const parts = replay(mode, "user", "user", record.content.slice(2));
      assert.equal(parts.map((part) => part.text).join(""), "hello world");
      assert.deepEqual(parts.map((part) => part.thoughtSignature), [btoa("left"), undefined, btoa("right")]);
    });
    test(`${api}: ${mode} rejects unknown or switched credential ownership`, () => {
      for (const [source, target] of [["platform", "user"], ["user", "platform"], [undefined, "platform"], [undefined, "user"]] as const) {
        const parts = replay(mode, source, target);
        assert.ok(parts.every((part) => !part.thoughtSignature && !part.thought));
        assert.equal(parts.map((part) => part.text).join(""), "hello world");
      }
    });
  }
}
