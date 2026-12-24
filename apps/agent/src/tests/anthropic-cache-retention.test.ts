import assert from "node:assert/strict";
import test from "node:test";
import { normalizeContext, type Context, type SimpleStreamOptions } from "@earendil-works/pi-ai";
import { estimateContextTokens } from "@earendil-works/pi-ai/utils/estimate";
import type { ModelCacheRetention } from "@cohub/infra/config-runtime/models";
import { CohubModelRegistry } from "../runtime/model-registry.js";
import { createModelsFromRegistry, streamSimpleWithModels } from "../runtime/pi-models-adapter.js";

const history: Context = {
  systemPrompt: "Review the repository.",
  messages: [{ role: "user", content: "first", timestamp: 1 }],
};

type Block = { text: string; cache_control?: { type: string; ttl?: string } };
type Payload = { messages: { content: string | Block[] }[] };

async function messages(policy: ModelCacheRetention | undefined, options: SimpleStreamOptions, context = history) {
  const registry = new CohubModelRegistry({ configs: [{ providers: { test: {
    apiKey: "local", baseUrl: "http://localhost", api: "anthropic-messages",
    models: [{ id: "claude", cacheRetention: policy, compat: { supportsLongCacheRetention: true } }],
  } } }] });
  const model = registry.getDefault();
  assert.ok(model);
  const controller = new AbortController();
  let built: Payload | undefined;
  const result = await streamSimpleWithModels(createModelsFromRegistry(registry), model, context, {
    ...options, signal: controller.signal, onPayload(params) { built = params as Payload; controller.abort(); },
  }).result();
  assert.equal(result.stopReason, "aborted");
  assert.ok(built);
  return built.messages;
}

const session = { sessionId: "cache-session" };

test("long retention starts at the threshold only for sessions", async () => {
  const tokens = estimateContextTokens(normalizeContext(history)).tokens;
  for (const [threshold, options, expected] of [
    [tokens, session, { type: "ephemeral", ttl: "1h" }],
    [tokens + 1, session, { type: "ephemeral" }],
    [tokens, {}, { type: "ephemeral" }],
  ] as const) {
    const content = (await messages({ longFromTokens: threshold }, options))[0]?.content;
    assert.ok(Array.isArray(content));
    assert.deepEqual(content[0]?.cache_control, expected);
  }
});

test("only enabled retention policies stabilize earlier user text blocks", async () => {
  const next: Context = { ...history, messages: [...history.messages, { role: "user", content: "continue", timestamp: 2 }] };
  assert.equal((await messages(undefined, session, next))[0]?.content, "first");
  const disabled = await messages("long", { ...session, cacheRetention: "none" }, next);
  assert.deepEqual(disabled.map((message) => message.content), ["first", "continue"]);
  assert.deepEqual((await messages("long", session, next))[0]?.content, [{ type: "text", text: "first" }]);
});
