import assert from "node:assert/strict";
import test from "node:test";
import { Type } from "typebox";
import { normalizeContext, type Context, type SimpleStreamOptions } from "@earendil-works/pi-ai";
import { estimateContextTokens } from "@earendil-works/pi-ai/utils/estimate";
import { isModelDefinition, type ModelCacheRetention } from "@cohub/infra/config-runtime/models";
import { CohubModelRegistry } from "../runtime/model-registry.js";
import { createModelsFromRegistry, streamSimpleWithModels } from "../runtime/pi-models-adapter.js";

const history: Context = {
  systemPrompt: "Review the repository.",
  tools: [{ name: "read", description: "Read file", parameters: Type.Object({}) }],
  messages: [{ role: "user", content: "context ".repeat(50_000), timestamp: 1 }],
};

type Block = { text?: string; cache_control?: { type: string; ttl?: string } };
type Payload = { system: Block[]; tools: Block[]; messages: { content: Block[] }[] };

// Inspect Pi's actual serialized request parameters and cancel before any provider I/O.
async function payload(policy: ModelCacheRetention, options: SimpleStreamOptions, context = history, supportsLong = true) {
  const registry = new CohubModelRegistry({ configs: [{ providers: { test: {
    apiKey: "local", baseUrl: "http://localhost", api: "anthropic-messages",
    models: [{ id: "claude", cacheRetention: policy, compat: { supportsLongCacheRetention: supportsLong } }],
  } } }] });
  const model = registry.getDefault();
  assert.ok(model);
  const controller = new AbortController();
  let built: Payload | undefined;
  const result = await streamSimpleWithModels(createModelsFromRegistry(registry), model, context, {
    ...options, signal: controller.signal, onPayload(params) { built = structuredClone(params) as Payload; controller.abort(); },
  }).result();
  assert.equal(result.stopReason, "aborted");
  assert.ok(built);
  return built;
}

const session = { sessionId: "cache-session" };
const short = { type: "ephemeral" };
const long = { type: "ephemeral", ttl: "1h" };
const markers = (p: Payload) => [p.tools.at(-1)?.cache_control, p.system.at(-1)?.cache_control, p.messages.at(-1)?.content.at(-1)?.cache_control];

test("Anthropic retention uses the inclusive session threshold and respects explicit options and provider support", async () => {
  const tokens = estimateContextTokens(normalizeContext(history)).tokens;
  for (const [policy, options, supported, expected] of [
    [{ longFromTokens: tokens }, session, true, long],
    [{ longFromTokens: tokens + 1 }, session, true, short],
    [{ longFromTokens: 100_000 }, {}, true, short],
    [{ longFromTokens: 100_000 }, session, false, short],
    ["long", {}, true, long],
    ["long", { ...session, cacheRetention: "short" }, true, short],
    ["long", { ...session, cacheRetention: "none" }, true, undefined],
  ] as const) {
    assert.deepEqual(markers(await payload(policy, options, history, supported)), Array(3).fill(expected));
  }
  for (const invalid of [0, -1, 0.5, "100000"]) assert.equal(isModelDefinition({ id: "m", cacheRetention: { longFromTokens: invalid } }), false);
});

test("appending history advances only the conversation breakpoint", async () => {
  const next: Context = { ...history, messages: [...history.messages, { role: "user", content: "continue", timestamp: 2 }] };
  const previous = await payload("long", session);
  const appended = await payload("long", session, next);
  assert.deepEqual(appended.system, previous.system);
  assert.deepEqual(appended.tools, previous.tools);
  assert.deepEqual(markers(appended), [long, long, long]);
  assert.equal(appended.messages[0]?.content[0]?.text, previous.messages[0]?.content[0]?.text);
  assert.equal(appended.messages[0]?.content[0]?.cache_control, undefined);
  assert.deepEqual(await payload("long", session, next), appended);
});
