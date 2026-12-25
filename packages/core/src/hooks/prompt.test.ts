import assert from "node:assert/strict";
import test from "node:test";
import type { PromptHookContext, PromptHookRequest } from "@cohub/protocol";
import { runPromptHookChain, type PromptHookExecution, type PromptHookRef, type SpaceHookDefinition } from "./index.js";

const context: PromptHookContext = {
  spaceId: "space-1", sessionId: "session-1", userId: "user-1", source: "web_app", harness: "cohub", credential: "platform", channel: null, locale: null, env: {},
};
const request: PromptHookRequest = {
  content: [{ type: "text", text: "hello" }], model: "opus", provider: "cohub", thinkingLevel: null,
};

const hook = (path: string, extra: Partial<SpaceHookDefinition> = {}): SpaceHookDefinition => ({
  schema: "cohub.space-hook.v1", path, event: "session.prompt.submit", action: "run", run: "true", timeoutSecs: 10, onError: "continue", ...extra,
});
const space = (definition: SpaceHookDefinition): PromptHookRef => ({ scope: "space", definition });
const ok = (stdout = ""): PromptHookExecution => ({ exitCode: 0, stdout, stderr: "" });

test("each hook sees the previous hook's request and its own earlier answers, and changes are summarized", async () => {
  const seen: unknown[] = [];
  const earlier: unknown[] = [];
  const result = await runPromptHookChain({
    submissionId: "message-1",
    canAsk: true,
    earlier: (path) => path === "b" ? [{ go: { type: "choice", choice: "all" } }] : [],
    hooks: [space(hook("a")), space(hook("b")), space(hook("c"))],
    context,
    request,
    execute: async ({ definition }, input) => {
      seen.push(JSON.parse(input).request);
      earlier.push(JSON.parse(input).earlier);
      if (definition.path === "a") return ok(JSON.stringify({ request: { content: [{ type: "text", text: "hello, politely" }] } }));
      if (definition.path === "b") return ok(JSON.stringify({ request: { model: "sonnet", thinkingLevel: "low" } }));
      return ok();
    },
  });
  assert.equal(result.blocked, null);
  assert.deepEqual(result.request, { content: [{ type: "text", text: "hello, politely" }], model: "sonnet", provider: "cohub", thinkingLevel: "low" });
  assert.deepEqual(result.runs.map((run) => [run.path, run.status, run.changed]), [
    ["a", "changed", ["content"]],
    ["b", "changed", ["model", "thinkingLevel"]],
    ["c", "passed", undefined],
  ]);
  assert.deepEqual(earlier, [[], [{ go: { type: "choice", choice: "all" } }], []]);
  assert.deepEqual((seen[1] as PromptHookRequest).content, [{ type: "text", text: "hello, politely" }]);
});

test("exit 2 blocks with stderr as the reason and stops the chain", async () => {
  const ran: string[] = [];
  const result = await runPromptHookChain({
    submissionId: "message-1",
    canAsk: true,
    earlier: () => [],
    hooks: [space(hook("a")), space(hook("b"))],
    context,
    request,
    execute: async ({ definition }) => {
      ran.push(definition.path);
      return { exitCode: 2, stdout: "", stderr: "contains a customer name\n" };
    },
  });
  assert.deepEqual(ran, ["a"]);
  assert.deepEqual(result.blocked, { path: "a", reason: "contains a customer name" });
  assert.equal(result.runs[0]?.status, "blocked");
});
