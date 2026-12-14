import assert from "node:assert/strict";
import { test } from "node:test";
import { platformPricingWarnings } from "../src/platform-pricing-check.js";

const provider = { api: "openai-completions", baseUrl: "https://platform.example.test/v1" };

test("a priced platform catalog and its tasks publish without warnings", () => {
  const models = { providers: { cohub: { ...provider, models: [{ id: "chat", input: ["text", "image"] as Array<"text" | "image">, cost: { input: 1, output: 2, cacheRead: 0, cacheWrite: 0 } }] } } };
  const tasks = { imageToText: { model: { provider: "cohub", id: "chat" }, prompt: "Describe the image." } };
  assert.deepEqual(platformPricingWarnings({ models, tasks }), []);
});

test("unpriced platform models and the tasks that use them are named in the warnings", () => {
  const models = { providers: { cohub: { ...provider, models: [
    { id: "chat", cost: { input: 1, output: 2 } },
    { id: "vision", input: ["text", "image"] as Array<"text" | "image"> },
  ] } } };
  const tasks = { imageToText: { model: { provider: "cohub", id: "vision" }, prompt: "Describe the image." } };
  assert.deepEqual(platformPricingWarnings({ models, tasks }), [
    "Models without cost.input and cost.output are unavailable: cohub/vision",
    "Model tasks fall back or stay disabled: Model task model has no platform pricing: cohub/vision",
  ]);
});
