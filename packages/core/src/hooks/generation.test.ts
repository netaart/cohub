import assert from "node:assert/strict";
import test from "node:test";
import { GENERATION_HOOK_EVENT, type GenerationHookContext, type GenerationHookInput, type PromptHookAsk } from "@cohub/protocol";
import { createGenerationHooksService, type GenerationHooksRunner } from "./generation.js";
import type { PromptHookExecution } from "./prompt.js";
import type { SpaceHookDefinition } from "./types.js";

const context: GenerationHookContext & { sessionId: string } = {
  spaceId: "space-1",
  sessionId: "session-1",
  turnId: "turn-1",
  userId: "user-1",
  source: "api",
};

const definition = (path: string, extra: Partial<SpaceHookDefinition> = {}): SpaceHookDefinition => ({
  schema: "cohub.space-hook.v1",
  path,
  event: GENERATION_HOOK_EVENT,
  action: "run",
  run: "true",
  timeoutSecs: 10,
  onError: "continue",
  ...extra,
});

const request: GenerationHookInput["request"] = {
  model: "image-model",
  parameters: {},
  count: 1,
  content: [{ type: "text", text: "draw a cat" }],
};

const ask: PromptHookAsk = {
  title: "Run this generation?",
  questions: { ok: { type: "noul", instructions: "Generate this?" } },
};

type AnsweredAsk = NonNullable<GenerationHookInput["ask"]>;
const answer = (id: string): AnsweredAsk => ({
  id,
  answers: { ok: { type: "noul", noul: false } },
  answeredBy: "user-1",
  data: null,
});

const ok = (stdout = ""): PromptHookExecution => ({ exitCode: 0, stdout, stderr: "" });
const block = (reason = "no"): PromptHookExecution => ({ exitCode: 2, stdout: "", stderr: reason });

function generationHooks(
  definitions: SpaceHookDefinition[],
  execute: (input: GenerationHookInput) => PromptHookExecution | Promise<PromptHookExecution>,
): GenerationHooksRunner {
  return createGenerationHooksService({
    loadSpaceHooks: async () => definitions,
    resolveSpaceOwner: async () => "owner-1",
    runSpaceHook: async ({ input }) => execute(JSON.parse(input) as GenerationHookInput),
    recordTaskRun: async () => {},
    logger: { warn: () => {} },
  });
}

function run(hooks: GenerationHooksRunner, answers: ReadonlyMap<string, AnsweredAsk> = new Map()) {
  return hooks.run({
    context,
    canAsk: true,
    prepare: async () => ({ request, quoteUsd: null, answers }),
  });
}

test("an answered hook that passes returns its ask id as a permit", async () => {
  const result = await run(generationHooks([definition("gate")], () => ok()), new Map([["gate", answer("ask-1")]]));
  assert.ok(result);
  assert.equal(result.blocked, null);
  assert.deepEqual(result.permitAskIds, ["ask-1"]);
  assert.deepEqual(result.blockedAskIds, []);
});

test("an answered hook that blocks reports the stale confirmation for consumption", async () => {
  const seen: GenerationHookInput[] = [];
  const hooks = generationHooks([definition("gate")], (input) => {
    seen.push(input);
    return block("no, not this time");
  });
  const result = await run(hooks, new Map([["gate", answer("ask-1")]]));
  assert.ok(result);
  assert.equal(seen[0]?.ask?.id, "ask-1");
  assert.deepEqual(result.blocked, { path: "gate", reason: "no, not this time" });
  assert.deepEqual(result.runs.map((item) => item.status), ["blocked"]);
  assert.deepEqual(result.permitAskIds, []);
  assert.deepEqual(result.blockedAskIds, ["ask-1"]);
});

test("only the confirmation handed to the blocking hook is reported", async () => {
  const answers = new Map([["first", answer("ask-1")], ["second", answer("ask-2")]]);
  const hooks = generationHooks([definition("first"), definition("second")], (input) =>
    input.ask?.id === "ask-2" ? block() : ok(),
  );
  const result = await run(hooks, answers);
  assert.ok(result);
  assert.deepEqual(result.runs.map((item) => [item.path, item.status]), [["first", "passed"], ["second", "blocked"]]);
  assert.deepEqual(result.blockedAskIds, ["ask-2"]);
});

test("blocking without an answered confirmation reports nothing to consume", async () => {
  const result = await run(generationHooks([definition("gate")], () => block()), new Map());
  assert.ok(result);
  assert.deepEqual(result.blocked, { path: "gate", reason: "no" });
  assert.deepEqual(result.permitAskIds, []);
  assert.deepEqual(result.blockedAskIds, []);
});

test("a hook that asks again after an answer blocks and reports the stale confirmation", async () => {
  const hooks = generationHooks([definition("gate")], () => ok(JSON.stringify({ ask })));
  const result = await run(hooks, new Map([["gate", answer("ask-1")]]));
  assert.ok(result);
  assert.deepEqual(result.blocked, { path: "gate", reason: "asked again after an answer" });
  assert.deepEqual(result.blockedAskIds, ["ask-1"]);
});

test("a failing hook keeps the answered confirmation for a retry", async () => {
  const hooks = generationHooks([definition("gate")], () => ({ exitCode: 1, stdout: "", stderr: "boom" }));
  const result = await run(hooks, new Map([["gate", answer("ask-1")]]));
  assert.ok(result);
  assert.equal(result.blocked?.path, "gate");
  assert.deepEqual(result.blockedAskIds, []);
});

test("a hook asking a fresh question does not mark earlier answers for consumption", async () => {
  const hooks = generationHooks([definition("first"), definition("second")], (input) =>
    input.ask ? ok() : ok(JSON.stringify({ ask })),
  );
  const result = await run(hooks, new Map([["first", answer("ask-1")]]));
  assert.ok(result);
  assert.equal(result.blocked, null);
  assert.equal(result.asked?.path, "second");
  assert.deepEqual(result.permitAskIds, []);
  assert.deepEqual(result.blockedAskIds, []);
});
