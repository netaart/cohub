import assert from "node:assert/strict";
import { test } from "node:test";
import { resolveRuntimeModelsConfig, type ModelsConfig } from "@cohub/infra/config-runtime/models";
import { CohubModelRegistry } from "../runtime/model-registry.js";

const platform: ModelsConfig = {
  providers: {
    cohub: {
      api: "openai-responses", baseUrl: "https://platform.example.test/v1",
      apiKey: "R02_AGENT_SECRET", headers: { "X-Key": "synthetic-platform-header" },
      models: [{ id: "platform", cost: { input: 1, output: 2 } }],
    },
  },
};

test("agent registry resolves platform references at the loader boundary, never user literals", (t) => {
  const previous = process.env.R02_AGENT_SECRET;
  process.env.R02_AGENT_SECRET = "synthetic-agent-secret";
  t.after(() => {
    if (previous === undefined) delete process.env.R02_AGENT_SECRET;
    else process.env.R02_AGENT_SECRET = previous;
  });
  const user: ModelsConfig = {
    providers: {
      cohub: { ...platform.providers.cohub, models: [{ id: "platform", contextWindow: 200000 }] },
      custom: {
        api: "openai-completions", baseUrl: "https://user.example.test/v1",
        apiKey: "R02_AGENT_SECRET", models: [{ id: "custom" }],
      },
    },
  };
  const registry = new CohubModelRegistry({ configs: [resolveRuntimeModelsConfig({ platform, user })] });
  assert.equal(registry.getApiKey("cohub"), "synthetic-agent-secret");
  assert.equal(registry.find("cohub", "platform")?.baseUrl, "https://platform.example.test/v1");
  assert.equal(registry.find("cohub", "platform")?.contextWindow, 200000);
  assert.equal(registry.getApiKey("custom"), "R02_AGENT_SECRET");
  registry.refresh();
  assert.equal(registry.getApiKey("custom"), "R02_AGENT_SECRET");
});

test("agent registry keeps platform connection and sibling models when parameters change", () => {
  const user: ModelsConfig = {
    providers: { cohub: { models: [{ id: "platform", contextWindow: 200000 }] } },
  };
  const source: ModelsConfig = { providers: { cohub: {
    ...platform.providers.cohub,
    models: [{ id: "platform", contextWindow: 100000, cost: { input: 1, output: 2 } }, { id: "sibling", hidden: true, cost: { input: 1, output: 2 } }],
  } } };
  const registry = new CohubModelRegistry({ configs: [resolveRuntimeModelsConfig({ platform: source, user })] });
  assert.equal(registry.find("cohub", "platform")?.contextWindow, 100000);
  assert.equal(registry.find("cohub", "platform")?.baseUrl, "https://platform.example.test/v1");
  assert.deepEqual(registry.getHeaders("cohub", "platform"), { "X-Key": "synthetic-platform-header" });
  assert.equal(registry.find("cohub", "sibling")?.id, "sibling");
  registry.refresh();
  assert.equal(registry.find("cohub", "platform")?.contextWindow, 100000);
});

test("agent registry filters user connection fields and stale IDs for the reserved cohub provider", () => {
  const user: ModelsConfig = {
    providers: {
      cohub: {
        api: "openai-completions", baseUrl: "https://user.example.test/v1",
        apiKey: "user-key", models: [{ id: "custom" }],
      },
    },
  };
  const registry = new CohubModelRegistry({ configs: [resolveRuntimeModelsConfig({ platform, user })] });
  assert.equal(registry.find("cohub", "platform")?.baseUrl, "https://platform.example.test/v1");
  assert.deepEqual(registry.getHeaders("cohub", "platform"), { "X-Key": "synthetic-platform-header" });
  assert.equal(registry.find("cohub", "custom"), undefined);
});
