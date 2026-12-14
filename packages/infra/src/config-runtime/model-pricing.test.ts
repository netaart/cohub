import assert from "node:assert/strict";
import { test } from "node:test";
import {
  createCachedModelsConfig,
  findUnpricedModels,
  isRuntimeModelAvailable,
  mergeModelsConfigs,
  parseCachedModelsConfig,
  resolveRuntimeModelsConfig,
  type ModelCost,
  type ModelsConfig,
} from "./models.js";
import { resolveModelTasksConfig } from "./model-tasks.js";

const cost: ModelCost = { input: 3, output: 15, cacheRead: 0.3, cacheWrite: 3.75 };
const zero: ModelCost = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 };
const provider = {
  api: "openai-responses", baseUrl: "https://platform.example.test", apiKey: "platform-key",
  models: [{ id: "chat", input: ["text", "image"] as Array<"text" | "image">, cost }],
};
const platform: ModelsConfig = { providers: { cohub: provider, otherPlatform: provider } };

const names = ["cohub", "otherPlatform"];
const taskNames = ["sessionTitle", "imageToText"] as const;

test("users cannot change any platform price through catalog overrides", () => {
  for (const name of names) {
    for (const price of [zero, ...Object.keys(cost).map((field) => ({ ...cost, [field]: 0 }))]) {
      const user: ModelsConfig = { providers: { [name]: { models: [{ id: "chat", cost: price }] } } };
      const label = `${name} ${JSON.stringify(price)}`;
      assert.equal(mergeModelsConfigs(platform, user).providers[name]?.models?.[0]?.cost, cost, label);
      assert.equal(resolveRuntimeModelsConfig({ platform, user }).providers[name]?.models?.[0]?.cost, cost, label);
      assert.equal(isRuntimeModelAvailable([platform, user], name, "chat"), true, label);
      assert.equal(resolveRuntimeModelsConfig({
        platform,
        user: parseCachedModelsConfig(JSON.stringify(createCachedModelsConfig({ content: user })))?.content,
      }).providers[name]?.models?.[0]?.cost, cost, label);
    }
  }
});

test("omitted or matching prices always retain the platform price object", () => {
  for (const name of names) {
    for (const model of [{ id: "chat", contextWindow: 200000 }, { id: "chat", cost: { ...cost }, contextWindow: 200000 }]) {
      const user = { providers: { [name]: { models: [model] } } };
      const runtime = resolveRuntimeModelsConfig({ platform, user });
      assert.equal(runtime.providers[name]?.models?.[0]?.cost, cost, name);
      assert.equal(runtime.providers[name]?.models?.[0]?.contextWindow, 200000, name);
    }
  }
});

test("task catalog prices are filtered and explicit task price changes are rejected", () => {
  for (const name of names) {
    for (const taskName of taskNames) {
      for (const fromCatalog of [false, true]) {
        const resolve = () => resolveModelTasksConfig({
          platformModels: platform,
          userModels: fromCatalog ? { providers: { [name]: { models: [{ id: "chat", cost: zero }] } } } : null,
          userTasks: { [taskName]: {
            prompt: "Describe the input.",
            model: { provider: name, id: "chat", ...(fromCatalog ? {} : { cost: zero }) },
          } },
        });
        if (fromCatalog) assert.deepEqual(resolve()[taskName]?.model.cost, cost, `${name}/${taskName}`);
        else assert.throws(resolve, /cannot override platform model pricing: cost/, `${name}/${taskName}`);
      }
      assert.throws(() => resolveModelTasksConfig({
        platformModels: platform,
        userTasks: { [taskName]: { prompt: "Describe the input.", model: { provider: name, id: "chat", cost: { input: 0 } } } },
      }), /cannot override platform model pricing: cost/, `${name}/${taskName}`);
    }
  }
});

test("matching task prices are accepted and platform task prices remain trusted", () => {
  for (const name of names) {
    for (const taskName of taskNames) {
      const selected = resolveModelTasksConfig({
        platformModels: platform,
        userTasks: { [taskName]: { prompt: "Describe the input.", model: { provider: name, id: "chat", cost: { ...cost } } } },
      })[taskName];
      assert.deepEqual(selected?.model.cost, cost, `${name}/${taskName}`);
      const platformTask = resolveModelTasksConfig({
        platformModels: platform,
        platformTasks: { [taskName]: { prompt: "Describe the input.", model: { provider: name, id: "chat", cost: zero } } },
        userTasks: { [taskName]: { prompt: "User prompt." } },
      })[taskName];
      assert.deepEqual(platformTask?.model.cost, zero, `${name}/${taskName}`);
    }
  }
});

test("custom connections retain their own catalog and task prices", () => {
  const user: ModelsConfig = { providers: { custom: {
    ...provider, baseUrl: "https://user.example.test", apiKey: "user-key",
    models: [{ id: "chat", input: ["text", "image"], cost: zero }],
  } } };
  assert.deepEqual(resolveRuntimeModelsConfig({ platform, user }).providers.custom?.models?.[0]?.cost, zero);
  for (const name of ["sessionTitle", "imageToText"] as const) {
    const task = resolveModelTasksConfig({
      platformModels: platform, userModels: user,
      userTasks: { [name]: { prompt: "Describe the input.", model: { provider: "custom", id: "chat", cost: { input: 2 } } } },
    })[name];
    assert.deepEqual(task?.model.cost, { ...zero, input: 2 });
    assert.equal(task?.model.apiKey, "user-key");
    assert.equal(task?.model.baseUrl, "https://user.example.test");
  }
});

test("complete cohub catalogs keep current platform prices regardless of copied prices", () => {
  const user = structuredClone({ providers: { cohub: provider } });
  assert.equal(resolveRuntimeModelsConfig({ platform, user }).providers.cohub?.models?.[0]?.cost, cost);
  const model = user.providers.cohub.models[0];
  assert.ok(model);
  model.cost = zero;
  assert.equal(resolveRuntimeModelsConfig({ platform, user }).providers.cohub?.models?.[0]?.cost, cost);
});

test("platform models without a price are not served, user models need none", () => {
  const unpriced: ModelsConfig = { providers: { cohub: { ...provider, models: [
    { id: "chat", cost },
    { id: "free", cost: zero },
    { id: "unpriced" },
  ] } } };
  const user: ModelsConfig = { providers: { byok: { api: "openai-completions", baseUrl: "https://user.example.test", apiKey: "user-key", models: [{ id: "own" }] } } };
  const runtime = resolveRuntimeModelsConfig({ platform: unpriced, user });
  assert.deepEqual(runtime.providers.cohub?.models?.map((model) => model.id), ["chat", "free"]);
  assert.deepEqual(runtime.providers.byok?.models?.map((model) => model.id), ["own"]);
  assert.equal(isRuntimeModelAvailable([runtime], "cohub", "unpriced"), false);
  assert.deepEqual(findUnpricedModels(unpriced), [{ provider: "cohub", id: "unpriced" }]);
  assert.deepEqual(findUnpricedModels({ providers: { cohub: { ...provider, models: [{ id: "half", cost: { input: 1 } as ModelCost }] } } }), [{ provider: "cohub", id: "half" }]);
});

test("platform model tasks refuse models without a price", () => {
  const unpriced: ModelsConfig = { providers: { cohub: { ...provider, models: [{ id: "unpriced", input: ["text", "image"] }] } } };
  for (const taskName of taskNames) {
    assert.throws(() => resolveModelTasksConfig({
      platformModels: unpriced,
      platformTasks: { [taskName]: { prompt: "Describe the input.", model: { provider: "cohub", id: "unpriced" } } },
    }), /has no platform pricing: cohub\/unpriced/, taskName);
    assert.throws(() => resolveModelTasksConfig({
      platformModels: platform,
      platformTasks: { [taskName]: { prompt: "Describe the input.", model: { provider: "cohub", id: "outside-catalog", input: ["text", "image"] } } },
    }), /has no platform pricing: cohub\/outside-catalog/, taskName);
  }
});
