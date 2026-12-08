import assert from "node:assert/strict";
import test from "node:test";
import type { AssistantMessage } from "@earendil-works/pi-ai";
import { getAssistantRetryOutcome } from "../runtime/assistant-retry.js";
import { isRetryableProviderError } from "../runtime/provider-errors.js";

const http2Error = "Error Code upstream_http2_stream_error: Upstream HTTP/2 stream failed";
const replayBlockedError = "upstream_replay_blocked: Upstream response stopped after protected output or tool activity; automatic replay is not allowed.";

function assistantError(errorMessage: string): AssistantMessage {
  return {
    role: "assistant",
    api: "openai-responses",
    provider: "cohub",
    model: "gpt-5",
    content: [],
    stopReason: "error",
    errorMessage,
    timestamp: 0,
    usage: {
      input: 0, output: 0, cacheRead: 0, cacheWrite: 0, totalTokens: 0,
      cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
    },
  };
}

test("retries placeholder blocks within the same budget as an empty message", () => {
  const message = assistantError("");
  message.stopReason = "stop";
  message.content = [{ type: "text", text: "" }, { type: "thinking", thinking: "" }];
  assert.equal(getAssistantRetryOutcome(message, 0).retryDelayMs, 1000);
  assert.equal(getAssistantRetryOutcome(message, 1).retryDelayMs, 2000);
  assert.equal(getAssistantRetryOutcome(message, 2).retryReason, "retry_exhausted");
  for (const block of [
    { type: "text", text: "answer" }, { type: "thinking", thinking: "", redacted: true },
    { type: "toolCall", id: "call", name: "read", arguments: {} },
  ] satisfies AssistantMessage["content"]) {
    message.content = [block];
    assert.equal(getAssistantRetryOutcome(message, 0).shouldRetry, false);
  }
  message.stopReason = "error";
  message.errorMessage = "LLM returned an empty assistant message after streaming completed.";
  assert.equal(getAssistantRetryOutcome(message, 0).shouldRetry, false);
  message.content = [];
  assert.equal(getAssistantRetryOutcome(message, 0).shouldRetry, true);
  message.stopReason = "aborted";
  assert.equal(getAssistantRetryOutcome(message, 0).shouldRetry, false);
});

test("retries upstream HTTP/2 stream failures and blocked replays unless aborted", () => {
  for (const errorMessage of [http2Error, "upstream_http2_stream_error", "Upstream HTTP/2 stream failed"]) {
    assert.equal(isRetryableProviderError(assistantError(errorMessage)), true, errorMessage);
  }
  for (const errorMessage of ["upstream_replay_blocked", replayBlockedError, `Error Code ${replayBlockedError}`]) {
    const message = assistantError(errorMessage);
    message.content = [{ type: "text", text: "Checking the current file." }];
    assert.equal(isRetryableProviderError(message), true, errorMessage);
    message.stopReason = "aborted";
    assert.equal(isRetryableProviderError(message), false, errorMessage);
  }
});

test("keeps terminal errors terminal when they mention upstream failures", () => {
  for (const reason of ["insufficient_quota", "401 Unauthorized", "403 Forbidden", "invalid request"]) {
    for (const errorMessage of [http2Error, replayBlockedError]) {
      assert.equal(isRetryableProviderError(assistantError(`${reason}: ${errorMessage}`)), false, `${reason}: ${errorMessage}`);
    }
  }
});

test("BYOK states a retry can't fix stop retries without changing other providers' usage-limit errors", () => {
  for (const errorMessage of [
    'BYOK provider "alice/codex" reached its usage limit; try again in ~42 min',
    'BYOK provider "alice/codex" is no longer shared with you',
    'BYOK provider "alice/codex" needs its owner to sign in again',
    "You have hit your ChatGPT usage limit (pro plan). Try again in ~42 min.",
  ]) {
    assert.equal(isRetryableProviderError(assistantError(errorMessage)), false, errorMessage);
  }
  assert.equal(isRetryableProviderError(assistantError("503 upstream usage limit reached, please retry")), true);
});
