import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import type { AssistantMessage, ToolResultMessage } from "@earendil-works/pi-ai";
import { SessionManager } from "../runtime/local-session-manager.js";
import { THINKING_RECOVERY_ENTRY, withoutRejectedThinking } from "../runtime/rejected-thinking.js";
import { getAssistantRetryOutcome } from "../runtime/assistant-retry.js";

const source = { api: "anthropic-messages", model: "claude-sonnet-5-5-fast", provider: "cohub" } as const;
const reply: AssistantMessage = {
  ...source, role: "assistant", timestamp: 10, stopReason: "toolUse",
  content: [
    { type: "thinking", thinking: "", thinkingSignature: "sig" },
    { type: "thinking", thinking: "", thinkingSignature: "opaque", redacted: true },
    { type: "text", text: "Checking." },
    { type: "toolCall", id: "call", name: "read", arguments: { path: "hello.txt" } },
  ],
  usage: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, totalTokens: 0, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } },
};
const tool: ToolResultMessage = { role: "toolResult", toolCallId: "call", toolName: "read", content: [{ type: "text", text: "hello\n" }], isError: false, timestamp: 11 };
const elsewhere = { ...reply, provider: "another" };
const history = [elsewhere, reply, tool];
const error: AssistantMessage = { ...reply, content: [], stopReason: "error", errorMessage: "400 Invalid `signature` in `thinking` block. The block is bound to a different conversation." };

test("only a rejected signed history gets an immediate repair attempt", () => {
  for (const errorMessage of [error.errorMessage, "400 thinking or redacted_thinking blocks in the latest assistant message cannot be modified.", "Bedrock Runtime ValidationException: Invalid signature in thinking block"]) {
    const rejected = { ...error, errorMessage };
    assert.deepEqual(getAssistantRetryOutcome(rejected, 0, history), { shouldRetry: true, retryAttempt: 1, retryDelayMs: 0, retryReason: "rejected_thinking" });
    assert.equal(getAssistantRetryOutcome(rejected, 1, withoutRejectedThinking(history, source)).shouldRetry, false);
    assert.equal(getAssistantRetryOutcome(rejected, 2, history).shouldRetry, false);
  }
  for (const rejected of [{ ...error, content: reply.content }, { ...error, stopReason: "aborted" as const }, { ...error, api: "openai-responses" }, { ...error, errorMessage: "400 invalid tool input" }, { ...error, errorMessage: "403 Invalid signature in thinking block" }]) {
    assert.equal(getAssistantRetryOutcome(rejected, 0, history).shouldRetry, false);
  }
});

test("a reopened session applies the same repair and retains subsequent signed replies", async () => {
  const dir = await mkdtemp(join(tmpdir(), "thinking-recovery-"));
  try {
    const path = join(dir, "session.jsonl");
    const session = SessionManager.create(dir, dir);
    session.newSession({ id: "replay" });
    session.setSessionFile(path);
    const thinkingOnly = { ...reply, content: reply.content.slice(0, 2) };
    for (const message of [thinkingOnly, ...history]) session.appendMessage(message);
    session.appendCustomEntry(THINKING_RECOVERY_ENTRY, source);
    const next = { ...reply, content: [{ type: "thinking" as const, thinking: "", thinkingSignature: "new" }] };
    session.appendMessage(next);
    await session.close();
    const reopened = await SessionManager.open(path, dir);
    assert.deepEqual(reopened.buildSessionContext().messages, [elsewhere, { ...reply, content: reply.content.slice(2) }, tool, next]);
    assert.deepEqual(reopened.getEntries().filter((entry) => entry.type === "message")[0]?.message, thinkingOnly);
    await reopened.close();
  } finally { await rm(dir, { recursive: true, force: true }); }
});
