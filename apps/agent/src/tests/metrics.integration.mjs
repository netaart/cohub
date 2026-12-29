import assert from "node:assert/strict";
import { after, mock, test } from "node:test";
import { eq } from "drizzle-orm";
import { getTableConfig } from "drizzle-orm/pg-core";
import { sessionTurns } from "@cohub/db";
import { readTurnMetrics } from "@cohub/protocol/model";
import { drizzle } from "drizzle-orm/pglite";
import { createBlankTestDatabase } from "../../../../scripts/test/database.mjs";

const engine = await createBlankTestDatabase();
after(() => engine.close());
const db = drizzle(engine);
await engine.exec("create schema v2");
const config = getTableConfig(sessionTurns);
await engine.exec(`create table v2.session_turns (${config.columns.map((column) => `"${column.name}" ${column.getSQLType()}`).join(",")})`);
const warnings = [];
mock.module("../db.js", { exports: { db } });
mock.module("../redis.js", { exports: { sendOutput: async () => {} } });
mock.module("../logger.js", { exports: { logger: { warn: (...args) => warnings.push(args) } } });
mock.module("../session-snapshot.js", { exports: { scheduleSessionSnapshot: async () => {} } });
const { persistRequestMetric, recordRetryWait } = await import("../metrics.ts");
const { createStreamFn } = await import("../runtime/assistant-stream.ts");
const { CohubModelRegistry } = await import("../runtime/model-registry.ts");
const { runWithToolExecutionContext } = await import("../tool-context.ts");
const { toTurnRecord } = await import("../persistence-records.ts");

test("attempt receipts survive failure and repeated completion does not duplicate usage", async () => {
  const id = crypto.randomUUID();
  await db.insert(sessionTurns).values({ id, meta: { userField: "keep", metrics: { version: 1, executionStartedAt: 500 } } });
  const request = { id: "attempt", provider: "p", model: "m", startedAt: 1000, status: "running" };
  await persistRequestMetric(id, request);
  const completed = { ...request, status: "failed", completedAt: 1500, durationMs: 500, omitted: true, usage: { totalTokens: 25 } };
  await persistRequestMetric(id, completed);
  await persistRequestMetric(id, completed);
  const [turn] = await db.select().from(sessionTurns).where(eq(sessionTurns.id, id));
  assert.equal(Object.keys(turn.meta.metrics.requests).length, 1);
  assert.equal(turn.meta.metrics.requests.attempt.usage.totalTokens, 25);
  assert.equal(turn.meta.metrics.executionStartedAt, 500);
  assert.equal(turn.meta.userField, "keep");
});

test("concurrent receipts and retry waiting preserve each other's namespaces", async () => {
  const id = crypto.randomUUID();
  await db.insert(sessionTurns).values({ id, meta: { metrics: { version: 1, tools: { calls: 2 } } } });
  await Promise.all([
    persistRequestMetric(id, { id: "a", provider: "p", model: "m", startedAt: 1, status: "running" }),
    persistRequestMetric(id, { id: "b", provider: "p", model: "m", startedAt: 2, status: "running" }),
    recordRetryWait(id, 100),
  ]);
  const [turn] = await db.select().from(sessionTurns).where(eq(sessionTurns.id, id));
  assert.equal(Object.keys(turn.meta.metrics.requests).length, 2);
  assert.equal(turn.meta.metrics.retryCount, 1);
  assert.equal(turn.meta.metrics.retryWaitMs, 100);
  assert.equal(turn.meta.metrics.tools.calls, 2);
  assert.equal(warnings.length, 0);
});

const chatChunk = { id: "chat-1", object: "chat.completion.chunk", model: "m", choices: [{ index: 0, delta: { content: "ok" }, finish_reason: "stop" }] };
const anthropicEvents = [
  { type: "message_start", message: { id: "msg-1", type: "message", role: "assistant", model: "m", content: [], usage: { input_tokens: 1, output_tokens: 0 } } },
  { type: "content_block_start", index: 0, content_block: { type: "text", text: "" } },
  { type: "content_block_delta", index: 0, delta: { type: "text_delta", text: "ok" } },
  { type: "content_block_stop", index: 0 },
  { type: "message_delta", delta: { stop_reason: "end_turn" }, usage: { output_tokens: 1 } },
  { type: "message_stop" },
];
const geminiChunk = { candidates: [{ content: { role: "model", parts: [{ text: "ok" }] }, finishReason: "STOP" }] };
const sse = {
  "openai-completions": `data: ${JSON.stringify(chatChunk)}\n\ndata: [DONE]\n\n`,
  "anthropic-messages": anthropicEvents.map((event) => `event: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`).join(''),
  "google-generative-ai": `data: ${JSON.stringify(geminiChunk)}\n\n`,
};

for (const { name, provider = "cohub", api = "openai-completions", responses, expected, observed = responses.map(([status]) => status) } of [
  { name: "successful SSE", responses: [[200, "stream-id"]], expected: "stream-id" },
  { name: "Anthropic SSE", api: "anthropic-messages", responses: [[200, "message-id"]], expected: "message-id" },
  { name: "Gemini SSE", api: "google-generative-ai", responses: [[200, "gemini-id"]], expected: "gemini-id", observed: [] },
  { name: "Gemini HTTP error", api: "google-generative-ai", responses: [[400, "gemini-error"]], expected: "gemini-error" },
  { name: "Responses HTTP error", api: "openai-responses", responses: [[400, "error-id"]], expected: "error-id" },
  { name: "stream body fails after headers", responses: [[200, "broken-stream-id", true]], expected: "broken-stream-id" },
  { name: "missing header", responses: [[200]] },
  { name: "non-Cohub provider", provider: "other", responses: [[200, "foreign-id"]] },
  { name: "retry with a different ID", responses: [[429, "first-id"], [200, "last-id"]], expected: "last-id" },
  { name: "retry with an empty final ID", responses: [[429, "first-id"], [200, " "]] },
]) {
  test(`gateway receipt: ${name}`, async () => {
    const id = crypto.randomUUID();
    await db.insert(sessionTurns).values({ id, status: "running" });
    const modelRegistry = new CohubModelRegistry({ configs: [{ providers: {
      [provider]: { api, baseUrl: "https://upstream.test/v1", apiKey: "test-key", models: [{ id: "m" }] },
    } }] });
    const streamFn = createStreamFn(() => ({ modelRegistry, imageToTextConfig: null, userId: null, threadId: "test", systemPrompt: "", tools: [] }), () => false);
    const statuses = [];
    let calls = 0;
    const message = await runWithToolExecutionContext({ turnId: id, spaceId: "space", sessionId: "session" }, async () => {
      const stream = await streamFn(modelRegistry.find(provider, "m"), { messages: [{ role: "user", content: "hi", timestamp: 1 }] }, {
        maxRetries: responses.length - 1,
        onResponse: ({ status }) => { statuses.push(status); },
        fetch: async () => {
          const [status, gatewayId, streamFails] = responses[calls++];
          const body = streamFails ? new ReadableStream({ pull: (controller) => controller.error(new Error("Broken stream")) })
            : status === 200 ? sse[api] : JSON.stringify({ error: { message: "test error" } });
          return new Response(body, {
            status,
            headers: {
              "content-type": status === 200 ? "text/event-stream" : "application/json",
              "retry-after-ms": "1",
              ...(gatewayId === undefined ? {} : { "X-Oneapi-Request-Id": gatewayId }),
            },
          });
        },
      });
      return stream.result();
    });
    const [row] = await db.select().from(sessionTurns).where(eq(sessionTurns.id, id));
    const receipts = Object.values(readTurnMetrics(row.meta)?.requests ?? {});
    assert.equal(calls, responses.length);
    assert.deepEqual(statuses, observed);
    assert.equal(receipts.length, 1);
    const receipt = receipts[0];
    const [finalStatus, , streamFails] = responses.at(-1);
    assert.equal(receipt.status, finalStatus === 200 && !streamFails ? "completed" : "failed", message.errorMessage);
    assert.equal(receipt.gatewayRequestId, expected);
    assert.equal(Object.hasOwn(receipt, "gatewayRequestId"), expected !== undefined);
    assert.equal(Object.hasOwn(message.meta.llmTiming, "gatewayRequestId"), false);
    assert.equal(Object.hasOwn(toTurnRecord(row).meta.metrics.requests[receipt.id], "gatewayRequestId"), false);
  });
}
