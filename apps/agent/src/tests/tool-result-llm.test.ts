import assert from "node:assert/strict";
import test from "node:test";
import type { AgentMessage } from "@earendil-works/pi-agent-core";

process.env.DATABASE_URL ??= "postgres://localhost/cohub_test";
process.env.APP_ENCRYPTION_KEY ??= "test-key";
process.env.SESSIONS_NAMESPACE ??= "test";

const { toLlmMessages } = await import("../runtime/llm-messages.js");

test("user and tool images use the MIME of their bytes", () => {
  const data = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAAAAAA6fptVAAAACklEQVQI12OoAwAAgAB/zkuMpAAAAABJRU5ErkJggg==";
  const image = { type: "image", data, mimeType: "image/png" };
  const messages = toLlmMessages([
    { role: "user", timestamp: 0, content: [{ type: "image", source: { type: "base64", media_type: "image/webp", data } }] },
    { role: "toolResult", timestamp: 1, toolCallId: "read-1", toolName: "read", isError: false, content: [{ type: "image", data, mimeType: "image/webp" }] },
  ] as AgentMessage[]) as Array<{ content: unknown }>;
  assert.deepEqual(messages.map((message) => message.content), [[image], [image]]);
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
