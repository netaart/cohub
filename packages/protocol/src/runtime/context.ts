import type { ContentBlock } from "../core/content.js";
import { imageBlockToPi } from "../core/image.js";
import { isSystemPromptMessage } from "../model/chat.js";
import type { RuntimeContextMessage } from "./index.js";

const createEmptyUsage = () => ({ input: 0, output: 0, cacheRead: 0, cacheWrite: 0, totalTokens: 0, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } });

export type ContextProjectionOptions = {
  /** Provider recorded on projected assistant messages whose row has none. */
  fallbackProvider?: string | null;
  /** Resolve the wire api of a historical row from its own provider/model. */
  resolveApi?: (input: { provider: string | null; model: string | null }) => string | null;
};

export const piThinkingBlock = (block: Extract<ContentBlock, { type: "thinking" }>): Record<string, unknown> =>
  ({ type: "thinking", thinking: block.thinking, ...(block.signature ? { thinkingSignature: block.signature } : {}), ...(block.redacted ? { redacted: true } : {}) });

/**
 * Project one block as itself, or drop it. Nothing is ever rewritten into prompt text.
 * Remote images stay URLs for the model runtime to resolve; system notes and unknown blocks
 * have no native representation here, and the durable copy stays in the database.
 */
function projectBlock(block: ContentBlock, remoteImages = true): Record<string, unknown> | null {
  if (block.type === "text") return { type: "text", text: block.text };
  if (block.type === "image") return remoteImages || block.source.type === "base64" ? imageBlockToPi(block) : null;
  if (block.type === "thinking") return piThinkingBlock(block);
  return null;
}

const projectContent = (content: ContentBlock[]) =>
  content.map((block) => projectBlock(block)).filter((block): block is Record<string, unknown> => block !== null);

const isCompaction = (message: RuntimeContextMessage) =>
  message.role === "system" && message.content.some((block) => block.type === "system_note" && block.note_type === "compacted");

/** A generation placeholder must never be projected as if it were a finished result. */
const isPendingGenerationResult = (message: RuntimeContextMessage) =>
  message.role === "assistant"
  && message.meta?.messageKind === "generation_result"
  && message.meta?.generationStatus !== "completed"
  && message.meta?.generationStatus !== "failed";

/** Index of the compaction that bounds the context, or -1. Readers use it to skip history before it. */
export function findLatestCompactionIndex(messages: RuntimeContextMessage[]): number {
  let boundary = -1;
  let latest = -1;
  messages.forEach((message, index) => {
    if (!isCompaction(message)) return;
    const compaction = message.meta?.compaction as { compactedAt?: string } | undefined;
    const timestamp = Date.parse(compaction?.compactedAt ?? String(message.meta?.createdAt ?? ""));
    const order = Number.isFinite(timestamp) ? timestamp : index;
    if (order >= latest) { latest = order; boundary = index; }
  });
  return boundary;
}

/** First retained message of a compaction; null for records written before anchors existed. */
export function compactionRetainedAnchor(meta: unknown): string | null {
  const record = (value: unknown) => value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : {};
  const anchor = record(record(record(meta).compaction).placement).beforeMessageId;
  return typeof anchor === "string" && anchor ? anchor : null;
}

/**
 * A compaction is recorded in the Turn that triggered it; its summary replaces everything
 * before the retained anchor. Older records sit directly before their retained tail.
 */
export function selectRuntimeContextMessages(messages: RuntimeContextMessage[]): RuntimeContextMessage[] {
  const boundary = findLatestCompactionIndex(messages);
  const compaction = messages[boundary];
  if (!compaction) return messages;
  const anchor = compactionRetainedAnchor(compaction.meta);
  const anchorIndex = anchor ? messages.findIndex((message) => message.id === anchor) : -1;
  const start = anchorIndex >= 0 && anchorIndex < boundary ? anchorIndex : boundary + 1;
  return [compaction, ...messages.slice(start).filter((message) => !isCompaction(message))];
}

/**
 * Compile durable, normalized messages into Pi-compatible context without replaying tools.
 * Representable blocks and tool pairing are preserved verbatim; anything without a native
 * representation is dropped rather than described in prompt text.
 */
export function contextToPiMessages(messages: RuntimeContextMessage[], options: ContextProjectionOptions = {}): Record<string, unknown>[] {
  const result: Record<string, unknown>[] = [];
  for (const message of selectRuntimeContextMessages(messages)) {
    if (isPendingGenerationResult(message)) continue;
    const meta = { ...message.meta, messageId: message.id, turnId: message.turnId };
    const recordedAt = Date.parse(String(message.meta?.createdAt ?? ""));
    const timestamp = Number.isFinite(recordedAt) ? recordedAt : 0;
    if (message.role === "system") {
      // Compaction is materialized by the caller as a native boundary; other system rows drop.
      const projected = isSystemPromptMessage(message) ? projectContent(message.content) : [];
      if (projected.length) result.push({ role: "user", content: projected, timestamp, meta });
      continue;
    }
    if (message.role !== "assistant") {
      const projected = projectContent(message.content);
      if (projected.length) result.push({ role: "user", content: projected, timestamp, meta });
      continue;
    }
    const api = typeof message.meta?.nativeApi === "string" ? message.meta.nativeApi : options.resolveApi?.({ provider: message.provider ?? null, model: message.model ?? null }) ?? "history";
    const gemini = api === "google-generative-ai" || api === "google-vertex";
    const calls = new Map(message.content.flatMap((block) => block.type === "tool_use" ? [[block.id, block.name] as const] : []));
    const content = message.content.flatMap((block): Record<string, unknown>[] => {
      if (block.type === "tool_result") return [];
      if (block.type === "tool_use") return [{ type: "toolCall", id: block.id, name: block.name, arguments: block.input, ...(gemini && block.thoughtSignature ? { thoughtSignature: block.thoughtSignature } : {}) }];
      if (gemini && block.type === "text" && block.thoughtSignature) return [{ type: "text", text: block.text, textSignature: block.thoughtSignature }];
      const projected = projectBlock(block, false);
      return projected ? [projected] : [];
    });
    const signed = gemini && message.content.some((block) => block.type === "thinking" ? block.signature
      : (block.type === "tool_use" || block.type === "text") && block.thoughtSignature);
    const credential = message.meta?.credential;
    const unknownCredential = signed && credential !== "platform" && credential !== "user";
    if (content.length) result.push({
      role: "assistant", content, api,
      provider: message.provider ?? options.fallbackProvider ?? "history",
      model: message.model ?? "history", usage: { ...createEmptyUsage(), ...message.usage },
      stopReason: message.stopReason === "tool_use" ? "toolUse" : message.stopReason ?? (calls.size ? "toolUse" : "stop"),
      ...(message.errorMessage ? { errorMessage: message.errorMessage } : {}),
      timestamp, meta: unknownCredential ? { ...meta, credential: "unknown" } : meta,
    });
    const results = message.content.filter((block) => block.type === "tool_result");
    // Parallel signed responses follow call order, even when tools finish out of order.
    if (calls.size > 1 && signed) {
      const order = new Map([...calls.keys()].map((id, index) => [id, index]));
      results.sort((a, b) => (order.get(a.tool_use_id) ?? calls.size) - (order.get(b.tool_use_id) ?? calls.size));
    }
    for (const block of results) {
      if (!calls.has(block.tool_use_id)) continue;
      result.push({
        role: "toolResult", toolCallId: block.tool_use_id, toolName: calls.get(block.tool_use_id) ?? "tool",
        content: typeof block.content === "string" ? [{ type: "text", text: block.content }] : projectContent(block.content),
        isError: block.is_error ?? false, timestamp, meta,
      });
      calls.delete(block.tool_use_id);
    }
    // Calls without a recorded result are left to the harness; no result is invented here.
  }
  return result;
}
