import assert from "node:assert/strict";
import { test } from "node:test";
import { createHttpClient, type SpaceCompletionResult } from "../http.js";

const result: SpaceCompletionResult = {
  completionId: "first", provider: "cohub", model: "gemini-4-neon", systemPromptPath: null, usage: null,
  message: {
    role: "assistant", stopReason: "stop",
    geminiSource: { api: "google-generative-ai", provider: "cohub", model: "gemini-4-neon", scope: crypto.randomUUID() },
    content: [{ type: "text", text: "hello" }, { type: "text", text: "", thoughtSignature: btoa("empty") }],
  },
};

test("JSON and SSE completions round-trip signed parts through the public client", async () => {
  const sent: unknown[] = [];
  const space = createHttpClient({ baseUrl: "https://example.invalid", getAccessToken: () => null,
    fetch: async (url, init) => {
      const body = await new Request(url, init).json();
      sent.push(body);
      if (!body.stream) return Response.json(result);
      const events = [{ type: "delta", text: "hello" }, { type: "done", ...result }];
      return new Response(events.map((event) => `data: ${JSON.stringify(event)}\n\n`).join(""),
        { headers: { "content-type": "text/event-stream" } });
    },
  }).space("test");
  const user = { role: "user" as const, content: "next" };
  const first = await space.completion({ messages: [user] });
  const stream = space.streamCompletion({ messages: [first.message, user] });
  let step = await stream.next();
  while (!step.done) step = await stream.next();
  await space.completion({ messages: [step.value.message, user] });
  assert.deepEqual(sent.slice(1), [true, false].map((stream) => ({ messages: [result.message, user], stream })));
});
