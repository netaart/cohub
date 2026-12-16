import assert from "node:assert/strict";
import { test } from "node:test";
import type { ModelsConfig } from "@cohub/infra/config-runtime/models";
import { priceLocalRequests, priceLocalUsage } from "./local-usage.js";

const platform: ModelsConfig = { providers: { cohub: { models: [
  { id: "claude-opus-5-5", cost: { input: 4, output: 20, cacheRead: 0.2, cacheWrite: 5 } },
  { id: "unpriced" },
] } } };

test("a local message is priced at the platform rate, never at what the harness reported", () => {
  const usage = { input: 1_000_000, output: 100_000, cacheRead: 2_000_000, cacheWrite: 10_000, totalTokens: 3_110_000, contextTokens: 3_010_000, cost: { total: 456.21 } };
  assert.deepEqual(priceLocalUsage(platform, "claude-opus-5-5", usage), { input: 1_000_000, output: 100_000, cacheRead: 2_000_000, cacheWrite: 10_000, totalTokens: 3_110_000, contextTokens: 3_010_000,
    cost: { input: 4, output: 2, cacheRead: 0.4, cacheWrite: 0.05, total: 6.45 } });
  assert.deepEqual(usage.cost, { total: 456.21 }, "the reported message is left as it was sent");
});

test("a model without a platform price records tokens only", () => {
  for (const model of ["claude-haiku-5-5", "unpriced", null]) {
    assert.deepEqual(priceLocalUsage(platform, model, { output: 5, cost: { total: 1 } }), { output: 5 });
  }
  assert.deepEqual(priceLocalUsage(null, "claude-opus-5-5", { output: 5, cost: { total: 1 } }), { output: 5 });
});

test("missing token counts price as zero", () => {
  assert.deepEqual(priceLocalUsage(platform, "claude-opus-5-5", { output: 1_000_000 })?.cost, { input: 0, output: 20, cacheRead: 0, cacheWrite: 0, total: 20 });
  assert.equal(priceLocalUsage(platform, "claude-opus-5-5", null), null);
});

test("request receipts are priced like their messages", () => {
  const requests = [
    { id: "a", model: "claude-opus-5-5", usage: { output: 1_000_000, cost: { total: 99 } } },
    { id: "b", model: "claude-opus-5-5", imageToText: { calls: 1, usage: { input: 1_000, cost: { total: 999 } } } },
  ];
  assert.deepEqual(priceLocalRequests(platform, requests), [
    { id: "a", model: "claude-opus-5-5", usage: { output: 1_000_000, cost: { input: 0, output: 20, cacheRead: 0, cacheWrite: 0, total: 20 } } },
    { id: "b", model: "claude-opus-5-5", imageToText: { calls: 1, usage: { input: 1_000 } } },
  ]);
});
