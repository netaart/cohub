import assert from "node:assert/strict";
import test from "node:test";
import type { AgentMessage } from "@earendil-works/pi-agent-core";

process.env.DATABASE_URL ??= "postgres://localhost/cohub_test";
process.env.APP_ENCRYPTION_KEY ??= "test-key";
process.env.SESSIONS_NAMESPACE ??= "test";

const { toLlmMessages } = await import("../runtime/llm-messages.js");

test("crossing midnight only appends the new prompt's date to the request", () => {
  const prompt = (date?: string) => ({ role: "user" as const, timestamp: 0, content: [{ type: "text" as const, text: "read this" }], meta: { promptDateUtc: date } });
  const previous = [prompt(), prompt("2026-12-07")];
  const newest = prompt("2026-12-08");
  const next = [...previous, newest];
  const messages: AgentMessage[] = toLlmMessages(next);
  assert.deepEqual(messages.slice(0, 2), toLlmMessages(previous));
  assert.deepEqual(messages.map((message) => message.role === "user" && message.content), [
    newest.content,
    [{ type: "text", text: "Current date (UTC): 2026-12-07" }, ...newest.content],
    [{ type: "text", text: "Current date (UTC): 2026-12-08" }, ...newest.content],
  ]);
});

test("tool results never reach the provider with empty content", () => {
  const [message] = toLlmMessages([{
    role: "toolResult",
    toolCallId: "call-1",
    toolName: "bash",
    content: [{ type: "text", text: "" }, { type: "text", text: "  " }],
    isError: true,
    timestamp: 0,
  } as unknown as AgentMessage]) as unknown as Array<{ content: unknown }>;

  assert.deepEqual(message?.content, [{ type: "text", text: "(no output)" }]);
});
