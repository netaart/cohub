import assert from "node:assert/strict";
import test from "node:test";
import type { PromptHooksOutcome } from "../hooks/prompt-service.js";
import { PromptBlockedError, submitSessionPrompt, type SessionPromptDependencies, type SubmitSessionPromptInput } from "./prompt.js";

const input: SubmitSessionPromptInput = {
  spaceId: "space-1",
  sessionId: "session-1",
  userId: "user-1",
  clientMessageId: "message-1",
  content: [{ type: "text", text: "draft the report" }],
  source: "web_app",
  model: "opus",
  provider: "cohub",
};

function setup(outcome: (request: PromptHooksOutcome["request"]) => Omit<PromptHooksOutcome, "request" | "durationMs" | "taskRunId" | "asked"> & { request?: Partial<PromptHooksOutcome["request"]>; asked?: PromptHooksOutcome["asked"] }) {
  const turns: Array<{ userContent: unknown; meta: Record<string, unknown> }> = [];
  const credentials: string[] = [];
  const deps: SessionPromptDependencies = {
    randomUUID: () => "message-id",
    expandPromptTemplate: async () => null,
    createSessionTurn: async (turn) => {
      turns.push(turn);
      return { id: "turn-id", spaceId: "space-1" };
    },
    enqueueSpacePrompt: async () => undefined,
    failSessionTurn: async () => undefined,
    resolvePromptModelCredential: async ({ model }) => {
      credentials.push(model);
      return model === "missing" ? null : model.startsWith("byok-") ? "user" : "platform";
    },
    promptHooks: {
      run: async ({ request }) => {
        const result = outcome(request);
        return { durationMs: 42, taskRunId: "task-1", asked: null, ...result, request: { ...request, ...result.request } };
      },
    },
  };
  return { deps, turns, credentials };
}

test("a hook rewrite is sent while the user's own words and model choice are kept on the Turn", async () => {
  const { deps, turns, credentials } = setup(() => ({
    request: { content: [{ type: "text", text: "Draft the weekly report." }], model: "sonnet" },
    runs: [{ path: ".cohub/hooks/rewrite.yml", scope: "space", status: "changed", durationMs: 40, changed: ["content", "model"] }],
    blocked: null,
  }));
  await submitSessionPrompt(deps, input);

  assert.deepEqual(turns[0]?.userContent, [{ type: "text", text: "Draft the weekly report." }]);
  assert.equal(turns[0]?.meta.model, "sonnet");
  assert.deepEqual(credentials, ["opus", "sonnet"]);
  assert.deepEqual(turns[0]?.meta.hooks, {
    runs: [{ path: ".cohub/hooks/rewrite.yml", scope: "space", status: "changed", durationMs: 40, changed: ["content", "model"] }],
    durationMs: 42,
    taskRunId: "task-1",
    original: [{ type: "text", text: "draft the report" }],
    requested: { model: "opus", provider: "cohub", thinkingLevel: null },
  });
});

test("a blocked prompt never becomes a Turn", async () => {
  const { deps, turns } = setup(() => ({
    runs: [{ path: ".cohub/hooks/guard.yml", scope: "space", status: "blocked", durationMs: 5, error: "no secrets" }],
    blocked: { path: ".cohub/hooks/guard.yml", reason: "no secrets" },
  }));
  await assert.rejects(submitSessionPrompt(deps, input), (error: unknown) =>
    error instanceof PromptBlockedError && error.reason === "no secrets" && error.taskRunId === "task-1");
  assert.equal(turns.length, 0);
});

test("channel text starting with ! still reaches prompt hooks", async () => {
  const { deps, turns } = setup(() => ({ runs: [], blocked: null }));
  const content = [{ type: "text" as const, text: "!hello" }];
  await submitSessionPrompt(deps, { ...input, source: "discord", content });
  assert.deepEqual(turns[0]?.userContent, content);
  assert.ok(turns[0]?.meta.hooks);
});
