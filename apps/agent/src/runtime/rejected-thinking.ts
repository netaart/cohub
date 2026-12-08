import type { AgentMessage } from "@earendil-works/pi-agent-core";
import type { AssistantMessage } from "@earendil-works/pi-ai";

export const THINKING_RECOVERY_ENTRY = "cohub.rejected-thinking.v1";
type Source = Pick<AssistantMessage, "api" | "provider" | "model">;

export function isThinkingRejection(message: AssistantMessage | undefined): boolean {
  if (message?.stopReason !== "error" || (message.api !== "anthropic-messages" && message.api !== "bedrock-converse-stream")) return false;
  if (!/\bclaude-(?:opus|sonnet|haiku)-5-5\b/i.test(message.model)) return false;
  const text = (message.errorMessage ?? "").replaceAll("`", "");
  const status = text.match(/\b[45]\d\d\b/)?.[0];
  return (status ? status === "400" : text.includes("ValidationException"))
    && /invalid signature in (?:redacted_)?thinking block|(?:thinking or redacted_thinking|redacted_thinking) blocks in the latest assistant message cannot be modified/i.test(text);
}

function sameSource(message: AssistantMessage, source: Source): boolean {
  return message.api === source.api && message.provider === source.provider && message.model === source.model;
}

function signed(block: AssistantMessage["content"][number]): boolean {
  return block.type === "thinking" && Boolean(block.thinkingSignature || block.redacted);
}

export function hasReplayThinking(history: readonly AgentMessage[], source: Source): boolean {
  return history.some((message) => message.role === "assistant" && sameSource(message, source) && message.content.some(signed));
}

// A gateway may omit the rejected block's position. Remove the old chain for that source;
// keep the native transcript and every later assistant reply intact.
export function withoutRejectedThinking(history: AgentMessage[], source: Source): AgentMessage[] {
  return history.flatMap<AgentMessage>((message) => {
    if (message.role !== "assistant" || !sameSource(message, source)) return [message];
    const content = message.content.filter((block) => !signed(block));
    if (content.length === message.content.length) return [message];
    return content.length ? [{ ...message, content }] : [];
  });
}

export function isThinkingRecoverySource(value: unknown): value is Source {
  return typeof value === "object" && value !== null && "api" in value && typeof value.api === "string"
    && "provider" in value && typeof value.provider === "string" && "model" in value && typeof value.model === "string";
}
