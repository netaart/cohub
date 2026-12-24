import assert from "node:assert/strict";
import { test } from "node:test";
import { resolveRuntimeModelsConfig, type ModelsConfig } from "@cohub/infra/config-runtime/models";
import type { CompletionMessage } from "@cohub/protocol";
import { CompletionModelRegistry } from "./completion-registry.js";
import { runCompletion, type RunCompletionInput } from "./stream-completion.js";

process.env.COMPLETION_CACHE_TEST_KEY = "sk-test";
const config: ModelsConfig = {
  providers: {
    cohub: {
      baseUrl: "https://upstream.test/v1",
      apiKey: "COMPLETION_CACHE_TEST_KEY",
      models: [
        { id: "claude-test", api: "anthropic-messages", requestProfile: "claude-code" },
        { id: "chat-test", api: "openai-completions", compat: { sendSessionAffinityHeaders: true } },
        { id: "gemini-test", api: "google-generative-ai" },
        { id: "gpt-test", api: "openai-responses", requestProfile: "codex" },
      ],
    },
  },
};
const registry = new CompletionModelRegistry([resolveRuntimeModelsConfig({ platform: config })]);

type Block = { text?: string; cache_control?: unknown };
type Sent = { headers: Headers; body: { prompt_cache_key?: string; system: Block[]; messages: Array<{ role: string; content: string | Block[] }> } };

async function send(modelId: string, messages: CompletionMessage[], extra: Partial<RunCompletionInput> = {}): Promise<Sent> {
  const model = registry.find("cohub", modelId);
  assert.ok(model);
  let sent: Sent | undefined;
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async (_input, init) => {
    sent ??= { headers: new Headers(init?.headers), body: JSON.parse(String(init?.body)) };
    return new Response(JSON.stringify({ error: { message: "stop", type: "invalid_request_error" } }), { status: 400, headers: { "content-type": "application/json" } });
  };
  try {
    await runCompletion({ completionId: "c1", registry, model, systemPrompt: "", messages, userId: "u1", spaceId: "s1", thinkingLevel: "off", ...extra });
  } finally {
    globalThis.fetch = originalFetch;
  }
  assert.ok(sent, "no request was sent");
  return sent;
}

const text = (value: string) => [{ type: "text" as const, text: value }];
const user = (value: string, more: Partial<CompletionMessage> = {}): CompletionMessage => ({ role: "user", content: text(value), ...more });
const assistant = (value: string, more: Partial<CompletionMessage> = {}): CompletionMessage => ({ role: "assistant", content: text(value), ...more });
const system = (value: string, clearAt?: "next_user_message"): CompletionMessage => ({ role: "system", content: text(value), ...(clearAt ? { clearAt } : {}) });

const marked = (body: Sent["body"]) => body.messages.map((message) =>
  Array.isArray(message.content) ? message.content.map((block) => `${block.text}${block.cache_control ? "*" : ""}`) : [message.content]);

test("clearable system messages stay out of the cache and drop once a later user message exists", async () => {
  const { body } = await send("claude-test", [
    system("card"),
    user("u1"),
    system("reminder 1", "next_user_message"),
    assistant("a1"),
    user("u2"),
    system("reminder 2", "next_user_message"),
  ]);

  assert.equal(body.system.at(-1)?.text, "card");
  assert.ok(body.system.at(-1)?.cache_control);
  assert.deepEqual(marked(body), [["u1"], ["a1*"], ["u2*", "reminder 2"]]);
});

test("a conversation keeps one routing id; promptCacheKey and ttl are honored", async () => {
  const header = (sent: Sent) => sent.headers.get("x-claude-code-session-id");
  const first = await send("claude-test", [user("hello"), system("then", "next_user_message")]);
  const later = await send("claude-test", [user("hello"), assistant("hi"), user("next"), system("now", "next_user_message")]);
  const otherUser = await send("claude-test", [user("hello")], { userId: "u2" });
  const keyed = await send("claude-test", [user("hello")], { promptCacheKey: "adventure:1" });
  const hour = await send("claude-test", [user("hello")], { cacheControl: { type: "ephemeral", ttl: "1h" } });

  assert.match(header(first) ?? "", /^[0-9a-f-]{36}$/);
  assert.equal(header(later), header(first));
  assert.notEqual(header(otherUser), header(first));
  assert.notEqual(header(keyed), header(first));
  assert.ok(first.headers.has("x-session-affinity"));
  assert.equal(later.headers.get("x-session-affinity"), first.headers.get("x-session-affinity"));
  const lastBlock = hour.body.messages.at(-1)?.content;
  assert.deepEqual(Array.isArray(lastBlock) ? lastBlock.at(-1)?.cache_control : null, { type: "ephemeral", ttl: "1h" });
});

test("raw completion routing follows the caller and save across APIs without changing provider keys", async () => {
  const save = { promptCacheKey: "rp:one" };
  const gemini = await send("gemini-test", [user("start")], save);
  const affinity = gemini.headers.get("x-session-affinity");
  assert.ok(affinity);
  for (const id of ["claude-test", "gpt-test", "chat-test"]) {
    const { headers, body } = await send(id, [user("continue")], { ...save, completionId: "c2" });
    assert.equal(headers.get("x-session-affinity"), affinity);
    if (id === "gpt-test") assert.equal(headers.get("session-id"), body.prompt_cache_key);
  }
  for (const change of [{ userId: "u2" }, { spaceId: "s2" }, { promptCacheKey: "rp:two" }]) {
    const { headers } = await send("gemini-test", [user("start")], { ...save, ...change });
    assert.ok(headers.has("x-session-affinity"));
    assert.notEqual(headers.get("x-session-affinity"), affinity);
  }
});

test("only a trusted platform relay gets automatic routing; configured headers take precedence", async () => {
  const gemini = registry.find("cohub", "gemini-test");
  assert.ok(gemini);
  const configured = await send(gemini.id, [user("start")], {
    model: { ...gemini, headers: { "X-Session-Affinity": "configured" } },
  });
  assert.equal(configured.headers.get("x-session-affinity"), "configured");
  const custom = { api: gemini.api, baseUrl: "https://user.test/v1", apiKey: "user-key", models: [{ id: gemini.id }] };
  const own = new CompletionModelRegistry([resolveRuntimeModelsConfig({ user: { providers: { custom } } })]);
  const model = own.find("custom", gemini.id);
  assert.ok(model);
  const byok = await send(gemini.id, [user("start")], { registry: own, model });
  assert.equal(byok.headers.has("x-session-affinity"), false);
});
