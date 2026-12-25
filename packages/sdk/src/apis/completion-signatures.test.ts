import assert from "node:assert/strict";
import { test } from "node:test";
import type { SpaceCompletionResult, SpaceCompletionStreamEvent } from "../types.js";
import { completionRequest, SpaceClient } from "./spaces.js";

const result: SpaceCompletionResult = {
  completionId: "first", provider: "cohub", model: "gemini-4-neon", systemPromptPath: null, usage: null,
  message: {
    role: "assistant", stopReason: "stop",
    geminiSource: { api: "google-generative-ai", provider: "cohub", model: "gemini-4-neon", scope: crypto.randomUUID() },
    content: [
      { type: "thinking", thinking: "", signature: btoa("thinking") },
      { type: "text", text: "hello", thoughtSignature: btoa("text") },
      { type: "text", text: "", thoughtSignature: btoa("empty") },
    ],
  },
};

function responseStream() {
  const { message, completionId, usage, ...meta } = result;
  const events: SpaceCompletionStreamEvent[] = [
    { type: "meta", completionId, ...meta },
    { type: "delta", text: "hello" },
    { type: "done", completionId, message, usage },
  ];
  const bytes = new TextEncoder().encode(events.map((event) => `data: ${JSON.stringify(event)}\n\n`).join(""));
  return new Response(new ReadableStream({
    start(controller) {
      for (let i = 0; i < bytes.length; i += 13) controller.enqueue(bytes.subarray(i, i + 13));
      controller.close();
    },
  }), { headers: { "content-type": "text/event-stream" } });
}

for (const [format, response] of [["JSON", Response.json(result)], ["SSE", responseStream()]] as const) {
  test(`${format} completion retains signed empty blocks on the next SDK request`, async () => {
    const stream = SpaceClient.readCompletionStream(response);
    let step = await stream.next();
    let done = 0;
    while (!step.done) {
      if (step.value.type === "done") {
        done++;
        assert.deepEqual(step.value.message, result.message);
      }
      step = await stream.next();
    }
    assert.equal(done, 1);
    assert.deepEqual(step.value, result);
    const input = { sessionId: "game", messages: [step.value.message, { role: "user" as const, content: "next" }] };
    for (const streaming of [false, true]) {
      const request = new Request("https://example.invalid/completions", completionRequest(input, streaming));
      assert.deepEqual(await request.json(), { ...input, stream: streaming });
    }
  });
}
