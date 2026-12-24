import type { ContentBlock } from "@cohub/protocol/core";
import type { CompletionMessage, CreateSpaceCompletionInput, PromptCacheControl } from "@cohub/protocol";
import { stableUuid, type PromptCachePlan } from "@cohub/model-runtime/prompt-cache";

export type CompletionCache = {
  messages: CompletionMessage[];
  plan: PromptCachePlan;
  sessionId: string;
};

const hasText = (text: unknown) => typeof text === "string" && text.trim().length > 0;

function sendable(block: ContentBlock) {
  return (block.type === "text" && hasText(block.text))
    || (block.type === "thinking" && hasText(block.thinking))
    || block.type === "image";
}

function hasContent(message: CompletionMessage) {
  return message.role === "assistant"
    ? message.content.some((block) => block.type === "text" && hasText(block.text))
    : message.content.some(sendable);
}

export function planCompletionCache(input: {
  spaceId: string;
  userId: string;
  promptCacheKey?: string | null;
  systemPrompt: string;
  messages: CompletionMessage[];
}): CompletionCache {
  const lastUser = input.messages.map((message) => message.role).lastIndexOf("user");
  const messages: CompletionMessage[] = [];
  const breakpoints: number[] = [];
  let target: CompletionMessage | null = null;
  let turnBlocks = 0;

  input.messages.forEach((message, index) => {
    if (message.role === "system") {
      if (index < lastUser || !target) return;
      const blocks = message.content.filter((block) => block.type === "text" && hasText(block.text));
      target.content.push(...blocks);
      turnBlocks += blocks.length;
      return;
    }
    if (!hasContent(message)) {
      if (message.role === "user") target = null;
      return;
    }
    if (message.cacheControl) breakpoints.push(messages.length);
    const copy = { ...message, content: [...message.content] };
    if (copy.role === "user") target = copy;
    messages.push(copy);
  });

  const opening = input.messages.find((message) => message.role !== "system" && hasContent(message));
  const key = input.promptCacheKey?.trim()
    ? [input.promptCacheKey.trim()]
    : [input.userId, input.systemPrompt, JSON.stringify(opening?.content ?? [])];
  return {
    messages,
    plan: { turnBlocks, ...(breakpoints.length > 0 ? { breakpoints } : {}) },
    sessionId: stableUuid("completion", input.spaceId, ...key),
  };
}

export function requestCacheControl(body: CreateSpaceCompletionInput): PromptCacheControl | null {
  const ttl = body.cacheControl?.ttl ?? body.messages.find((message) => message.cacheControl?.ttl)?.cacheControl?.ttl;
  if (!body.cacheControl && !ttl) return null;
  return { type: "ephemeral", ...(ttl ? { ttl } : {}) };
}
