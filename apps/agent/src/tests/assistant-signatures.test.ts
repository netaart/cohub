import assert from "node:assert/strict";
import { test } from "node:test";
import { convertMessages } from "@earendil-works/pi-ai/api/google-shared";
import { stream as piMessages } from "@earendil-works/pi-ai/api/pi-messages";
import { transformMessages } from "@earendil-works/pi-ai/api/transform-messages";
import { normalizeContext } from "@earendil-works/pi-ai/utils/transcript";
import { contextToPiMessages } from "@cohub/protocol/runtime";
import { normalizeAssistantTurn } from "../assistant-message-normalizer.js";
import { toLlmMessages } from "../runtime/llm-messages.js";
import { mergeFinalAssistantContentWithStreamOrder } from "../stream/assistant-stream-state.js";

for (const api of ["google-generative-ai", "google-vertex"] as const) {
  const model = { api, provider: "cohub", id: "gemini-4-neon", credential: "platform", name: "Gemini",
    baseUrl: "", input: ["text" as const], reasoning: true, maxTokens: 512, contextWindow: 8192,
    cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 } };
  const row = { id: "m", turnId: "t", role: "assistant" as const, provider: model.provider, model: model.id };
  const text = (value: string) => ({ type: "text" as const, text: value });

  test(`${api}: unsigned turns keep whitespace filtering and Chat merging`, () => {
    const messages = ["hello", " ", "world"].map((value) => ({ ...row, content: [text(value)], meta: { nativeApi: api } }));
    const history = contextToPiMessages(messages);
    const chat: unknown[] = toLlmMessages(JSON.parse(JSON.stringify(history)), "chat");
    assert.equal(chat.length, 1);
    for (const input of [chat, history]) {
      const native = convertMessages(model, normalizeContext({ messages: JSON.parse(JSON.stringify(input)) }));
      assert.deepEqual(native.flatMap((message) => message.parts), [{ text: "hello" }, { text: "world" }]);
    }
    const snapshot = [{ type: "tool_use" as const, id: "one", name: "check", input: {} }, text("first")];
    assert.deepEqual(mergeFinalAssistantContentWithStreamOrder([...snapshot].reverse(), snapshot, api), snapshot);
  });

  test(`${api}: partial snapshots, parallel tools and credential changes preserve the right history`, async () => {
    const ids = ["one", "two"];
    const calls = ids.map((id) => ({ type: "toolCall", id, name: "check", arguments: {}, thoughtSignature: btoa(id) }));
    const blocks = [{ ...text("hello"), textSignature: btoa("left") }, text(" "),
      { type: "thinking", thinking: "", thinkingSignature: btoa("thought") },
      { ...text(""), textSignature: btoa("empty") }, text("world"), ...calls];
    const merged = mergeFinalAssistantContentWithStreamOrder(blocks,
      [{ type: "tool_use", id: "one", name: "check", input: {}, _meta: { toolStatus: "done" } }], api);
    const results = [...ids].reverse().map((toolCallId) => ({ toolCallId, toolName: "check", content: "ok" }));
    const { content } = normalizeAssistantTurn({ api, content: merged }, results);
    assert.equal(content.find((block) => block.type === "tool_use")?._meta?.toolStatus, "done");
    function project(mode: "agent" | "chat", credential?: string) {
      const history = contextToPiMessages([{ ...row, content, meta: { nativeApi: api, credential } }]);
      return normalizeContext({ messages: toLlmMessages(JSON.parse(JSON.stringify(history)), mode) });
    }
    const chat = project("chat", "platform");
    const agent = project("agent", "platform");
    const [native, responses] = convertMessages(model, agent);
    assert.deepEqual(native?.parts?.slice(-2).map((part) => part.thoughtSignature), ids.map((id) => btoa(id)));
    assert.deepEqual(responses?.parts?.map((part) => part.functionResponse?.id), ids);
    const openai = { ...model, api: "openai-completions" as const, provider: "openai" };
    assert.deepEqual(transformMessages(chat.messages, openai)[0]?.content, [text("hello world")]);
    const visible = [text("hello world"), ...ids.map((id) => ({ type: "toolCall", id, name: "check", arguments: {} }))];
    assert.deepEqual(transformMessages(agent.messages, openai)[0]?.content, visible);
    let outgoing: unknown;
    await piMessages({ ...model, api: "pi-messages", baseUrl: "https://example.invalid" }, agent, {
      apiKey: crypto.randomUUID(), fetch: async (url, init) => {
        outgoing = (await new Request(url, init).json()).context.messages[0].content;
        return new Response(null, { status: 400 });
      },
    }).result();
    assert.deepEqual(outgoing, visible);
    for (const credential of ["user", undefined]) {
      assert.deepEqual(convertMessages(model, project("chat", credential))[0]?.parts, [{ text: "hello world" }]);
    }
    assert.deepEqual(convertMessages(model, chat)[0]?.parts, [
      { text: "hello", thoughtSignature: btoa("left") }, { text: " " }, { text: "", thought: true, thoughtSignature: btoa("thought") },
      { text: "", thoughtSignature: btoa("empty") }, { text: "world" },
    ]);
  });
}
