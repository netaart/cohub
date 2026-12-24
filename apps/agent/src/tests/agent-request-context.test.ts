import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import type { AgentTool } from "@earendil-works/pi-agent-core";
import { Type } from "typebox";
import { resolveRuntimeModelsConfig, type ModelsConfig } from "@cohub/infra/config-runtime/models";
import {
  CLAUDE_CODE_BETA,
  CLAUDE_CODE_SYSTEM_IDENTITY,
  CLAUDE_CODE_VERSION,
} from "@cohub/model-runtime/request-profile/claude-code";
import { SessionManager } from "../runtime/local-session-manager.js";
import { runWithToolExecutionContext } from "../tool-context.js";
import { CohubModelRegistry, type CohubModel } from "../runtime/model-registry.js";

process.env.DATABASE_URL ??= "postgres://localhost/cohub_test";
process.env.APP_ENCRYPTION_KEY ??= "test-key";
process.env.SESSIONS_NAMESPACE ??= "test";
process.env.TEST_ANTHROPIC_API_KEY = "test-key";

const { createCohubAgentSession } = await import("../runtime/session-runtime.js");

const config: ModelsConfig = {
  providers: {
    test: {
      api: "anthropic-messages",
      baseUrl: "https://anthropic.test",
      apiKey: "TEST_ANTHROPIC_API_KEY",
      models: [{ id: "claude-opus-5-5", reasoning: true, requestProfile: "claude-code" }, { id: "claude-sonnet-5", reasoning: true }],
    },
  },
};

type CapturedRequest = { url: string; headers: Headers; body: Record<string, unknown> };

function sse(block: Record<string, unknown>, delta: Record<string, unknown>, stopReason: string): string {
  return [
    { type: "message_start", message: { id: "msg_1", type: "message", role: "assistant", model: "m", content: [], stop_reason: null, usage: { input_tokens: 1, output_tokens: 0 } } },
    { type: "content_block_start", index: 0, content_block: block },
    { type: "content_block_delta", index: 0, delta },
    { type: "content_block_stop", index: 0 },
    { type: "message_delta", delta: { stop_reason: stopReason }, usage: { output_tokens: 1 } },
    { type: "message_stop" },
  ].map((event) => `event: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`).join("");
}

const SSE_TEXT_REPLY = sse({ type: "text", text: "" }, { type: "text_delta", text: "ok" }, "end_turn");
const SSE_TOOL_CALL_REPLY = sse(
  { type: "tool_use", id: "toolu_1", name: "echo", input: {} },
  { type: "input_json_delta", partial_json: JSON.stringify({ text: "x" }) },
  "tool_use",
);

const requests: CapturedRequest[] = [];
/** Replies served before falling back to a plain text reply. */
const replies: string[] = [];
const originalFetch = globalThis.fetch;
globalThis.fetch = async (input, init) => {
  requests.push({ url: input instanceof Request ? input.url : String(input), headers: new Headers(init?.headers), body: JSON.parse(String(init?.body)) as Record<string, unknown> });
  return new Response(replies.shift() ?? SSE_TEXT_REPLY, { status: 200, headers: { "content-type": "text/event-stream" } });
};

const root = await mkdtemp(join(tmpdir(), "cohub-agent-request-"));
test.after(async () => {
  globalThis.fetch = originalFetch;
  await rm(root, { recursive: true, force: true });
});

function textTool(name: string): AgentTool {
  return {
    name,
    label: name,
    description: `${name} the input`,
    parameters: Type.Object({ text: Type.String() }),
    execute: async () => ({ content: [{ type: "text", text: name }], details: undefined }),
  };
}

const echoTool = textTool("echo");

async function createSession(modelId: string, user?: ModelsConfig) {
  const modelRegistry = new CohubModelRegistry({ configs: [resolveRuntimeModelsConfig({ platform: config, user })] });
  const model = modelRegistry.find("test", modelId);
  assert.ok(model);
  const sessionManager = SessionManager.create(root, join(root, "sessions"));
  sessionManager.newSession({ id: `session-${modelId}` });
  const { session } = await createCohubAgentSession({ cwd: root, sessionManager, modelRegistry, tools: [echoTool], model });
  return { session, sessionManager };
}

function systemTexts(request: CapturedRequest | undefined): string[] {
  const system = request?.body.system;
  assert.ok(Array.isArray(system), "request carries a system prompt");
  return system.map((block: { text?: string }) => block.text ?? "");
}

function toolNames(request: CapturedRequest | undefined): string[] {
  const tools = request?.body.tools;
  assert.ok(Array.isArray(tools), "request declares tools");
  return tools.map((tool: { name?: string }) => tool.name ?? "");
}

test("runtime identity refresh replaces a same-ID user endpoint before using platform credentials", async (t) => {
  requests.length = 0;
  const modelId = "claude-sonnet-5";
  const user: ModelsConfig = { providers: { test: {
    api: "anthropic-messages", baseUrl: "https://user.example.test", apiKey: "user-literal-key",
    headers: { "x-r02-origin": "user" }, models: [{ id: modelId, reasoning: true }],
  } } };
  const { session, sessionManager } = await createSession(modelId, user);
  t.after(() => session.dispose());
  await session.prompt("use the user model");
  const modelChanges = sessionManager.getBranchEntries().filter((entry) => entry.type === "model_change").length;

  const modelRegistry = new CohubModelRegistry({ configs: [resolveRuntimeModelsConfig({ platform: config })] });
  await session.configureRuntimeIdentity({ modelRegistry });
  assert.equal(session.agent.state.model, modelRegistry.find("test", modelId));
  assert.equal(sessionManager.getBranchEntries().filter((entry) => entry.type === "model_change").length, modelChanges);
  await session.prompt("use the platform model");

  assert.equal(requests.length, 2);
  const [before, after] = requests;
  assert.ok(before && after);
  assert.equal(new URL(before.url).origin, "https://user.example.test");
  assert.equal(before.headers.get("x-api-key"), "user-literal-key");
  assert.equal(before.headers.get("x-r02-origin"), "user");
  assert.equal(new URL(after.url).origin, "https://anthropic.test");
  assert.equal(after.headers.get("x-api-key"), "test-key");
  assert.equal(after.headers.get("x-r02-origin"), null);
});

test("a prompt context window may exceed a mod value up to the platform cap and sticks to the session", async (t) => {
  const platform: ModelsConfig = { providers: { test: {
    ...config.providers.test,
    models: [{ id: "claude-sonnet-5", reasoning: true, contextWindow: 200_000 }],
  } } };
  const mods = [{ ref: "studio", config: { providers: { test: { models: [{ id: "claude-sonnet-5", contextWindow: 120_000 }] } } } }];
  const modelRegistry = new CohubModelRegistry({ configs: [resolveRuntimeModelsConfig({ platform, mods })] });
  const model = modelRegistry.find("test", "claude-sonnet-5");
  assert.equal(model?.contextWindow, 120_000);
  const sessionManager = SessionManager.create(root, join(root, "sessions"));
  sessionManager.newSession({ id: "session-prompt-window" });
  const { session } = await createCohubAgentSession({
    cwd: root, sessionManager, modelRegistry, tools: [echoTool], model,
    loadSelectedContextWindow: async () => 150_000,
  });
  t.after(() => session.dispose());

  await session.configureRuntimeIdentity({ modelRegistry });
  assert.equal(session.agent.state.model.contextWindow, 150_000, "a restored handle picks up the session's last prompt value");

  await session.configureRuntimeIdentity({ modelRegistry, requestedContextWindow: 1_000_000 });
  assert.equal(session.agent.state.model.contextWindow, 200_000);
  assert.equal((session.agent.state.model as CohubModel).contextWindowSource, "prompt");

  await session.configureRuntimeIdentity({ modelRegistry });
  assert.equal(session.agent.state.model.contextWindow, 200_000);
});

test("a prompt context window on a custom provider is not capped by its configured value", async (t) => {
  const user: ModelsConfig = { providers: { custom: {
    api: "anthropic-messages", baseUrl: "https://user.example.test", apiKey: "user-literal-key",
    models: [{ id: "custom-model", contextWindow: 64_000 }],
  } } };
  const modelRegistry = new CohubModelRegistry({ configs: [resolveRuntimeModelsConfig({ platform: config, user })] });
  const model = modelRegistry.find("custom", "custom-model");
  const sessionManager = SessionManager.create(root, join(root, "sessions"));
  sessionManager.newSession({ id: "session-custom-prompt-window" });
  const { session } = await createCohubAgentSession({ cwd: root, sessionManager, modelRegistry, tools: [echoTool], model });
  t.after(() => session.dispose());

  await session.configureRuntimeIdentity({ modelRegistry, requestedContextWindow: 128_000 });
  assert.equal(session.agent.state.model.contextWindow, 128_000);
});

test("agent requests carry the system prompt and tools, also after the transcript is rebuilt", async () => {
  requests.length = 0;
  const { session, sessionManager } = await createSession("claude-opus-5-5");

  await session.prompt("first");
  // Compaction and cloud sync rebuild the transcript from the session file,
  // which never holds system messages.
  session.agent.state.messages = sessionManager.buildSessionContext().messages;
  await session.prompt("second");

  assert.equal(requests.length, 2);
  const prompts = requests.map((request) => systemTexts(request).at(-1));
  assert.ok(prompts[0] && prompts[0].length > 0, "Cohub system prompt is sent");
  assert.equal(prompts[1], prompts[0]);
  for (const request of requests) assert.deepEqual(toolNames(request), ["echo"]);
  // Pi's transcript system messages stay out of the session file.
  const roles = sessionManager.getBranchEntries().flatMap((entry) => entry.type === "message" ? [entry.message.role] : []);
  assert.deepEqual(roles, ["user", "assistant", "user", "assistant"]);
  session.dispose();
});

test("every round of a tool loop carries the system prompt and current tools", async () => {
  requests.length = 0;
  replies.push(SSE_TOOL_CALL_REPLY);
  const { session, sessionManager } = await createSession("claude-opus-5-5");

  await session.prompt("use the tool");
  assert.equal(requests.length, 2);
  const [call, followUp] = requests;
  assert.ok(call && followUp);
  assert.equal(systemTexts(followUp).at(-1), systemTexts(call).at(-1));
  for (const request of requests) assert.deepEqual(toolNames(request), ["echo"]);
  const messages = followUp.body.messages;
  assert.ok(Array.isArray(messages));
  const toolResultIds = messages.flatMap((message: { content?: unknown }) =>
    Array.isArray(message.content)
      ? message.content.flatMap((block: { type?: string; tool_use_id?: string }) => block.type === "tool_result" ? [block.tool_use_id] : [])
      : []);
  assert.deepEqual(toolResultIds, ["toolu_1"]);

  // Tool changes reach the next request without a transcript system message.
  await session.configureTools([echoTool, textTool("shout")]);
  await session.prompt("again");
  assert.deepEqual(toolNames(requests.at(-1)), ["echo", "shout"]);

  const roles = sessionManager.getBranchEntries().flatMap((entry) => entry.type === "message" ? [entry.message.role] : []);
  assert.deepEqual(roles, ["user", "assistant", "toolResult", "assistant", "user", "assistant"]);
  session.dispose();
});

test("platform chat routing stays on one key through a tool result and the next turn", async (t) => {
  requests.length = 0;
  const platform = { providers: { cohub: { ...config.providers.test } } };
  const modelRegistry = new CohubModelRegistry({ configs: [resolveRuntimeModelsConfig({ platform })] });
  const model = modelRegistry.find("cohub", "claude-opus-5-5");
  assert.ok(model);
  const sessionManager = SessionManager.create(root, join(root, "sessions"));
  const chat = { spaceId: crypto.randomUUID(), sessionId: crypto.randomUUID() };
  sessionManager.newSession({ id: chat.sessionId });
  const { session } = await createCohubAgentSession({ cwd: root, sessionManager, modelRegistry, tools: [echoTool], model });
  t.after(() => session.dispose());
  replies.push(SSE_TOOL_CALL_REPLY);
  await runWithToolExecutionContext(chat, () => session.prompt("use the tool"));
  await runWithToolExecutionContext(chat, () => session.prompt("continue"));
  assert.equal(requests.length, 3);
  const keys = requests.map(({ headers }) => headers.get("x-session-affinity"));
  assert.ok(keys[0] && keys[0] !== chat.sessionId);
  assert.equal(new Set(keys).size, 1);
  for (const { headers } of requests) assert.equal(headers.get("x-claude-code-session-id"), chat.sessionId);
});

test("claude-code profile requests identify as Claude Code with API key auth", async () => {
  requests.length = 0;
  const { session } = await createSession("claude-opus-5-5");
  await session.prompt("hello");
  session.dispose();

  const [request] = requests;
  assert.ok(request);
  const [identity, prompt] = systemTexts(request);
  assert.equal(identity, CLAUDE_CODE_SYSTEM_IDENTITY);
  assert.ok(prompt && prompt.length > 0, "Cohub system prompt follows the identity");
  assert.equal(request.headers.get("user-agent"), `claude-cli/${CLAUDE_CODE_VERSION}`);
  assert.equal(request.headers.get("x-app"), "cli");
  assert.equal(request.headers.get("x-api-key"), "test-key");
  assert.equal(request.headers.get("authorization"), null);
  const betas = request.headers.get("anthropic-beta")?.split(",") ?? [];
  assert.equal(betas[0], CLAUDE_CODE_BETA);
  assert.ok(!betas.includes("oauth-2025-04-20"), "no OAuth beta without an OAuth token");
  // Tool names are Cohub's own: pi only maps Claude Code tool names back for OAuth tokens.
  assert.deepEqual(toolNames(request), ["echo"]);
});

test("models without the claude-code profile keep their own identity, whatever their id", async () => {
  requests.length = 0;
  const { session } = await createSession("claude-sonnet-5");
  await session.prompt("hello");
  session.dispose();

  const [request] = requests;
  assert.ok(request);
  assert.ok(!request.headers.get("user-agent")?.startsWith("claude-cli/"));
  assert.equal(request.headers.get("x-app"), null);
  assert.ok(!(request.headers.get("anthropic-beta") ?? "").includes(CLAUDE_CODE_BETA));
  const texts = systemTexts(request);
  assert.equal(texts.length, 1);
  assert.notEqual(texts[0], CLAUDE_CODE_SYSTEM_IDENTITY);
});
