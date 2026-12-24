import { createHash } from "node:crypto";
import type { StreamOptions } from "@earendil-works/pi-ai";
import { createLogger } from "@cohub/infra/logging";

const logger = createLogger({ serviceName: "cohub-model-runtime" });

export function cacheRetentionFor(control: { ttl?: string } | null | undefined): "short" | "long" | undefined {
  if (!control) return undefined;
  return control.ttl === "1h" ? "long" : "short";
}

export const MAX_PROMPT_CACHE_BREAKPOINTS = 2;

export type PromptCachePlan = {
  turnBlocks?: number;
  breakpoints?: readonly number[];
};

type JsonObject = Record<string, unknown>;

const ANTHROPIC_MAX_BREAKPOINTS = 4;
const CACHEABLE_BLOCKS = new Set(["text", "image", "document", "tool_use", "tool_result"]);
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function isRecord(value: unknown): value is JsonObject {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function stableUuid(...parts: string[]): string {
  const hash = createHash("sha1").update(parts.join("\0")).digest();
  hash.writeUInt8((hash.readUInt8(6) & 0x0f) | 0x50, 6);
  hash.writeUInt8((hash.readUInt8(8) & 0x3f) | 0x80, 8);
  const hex = hash.subarray(0, 16).toString("hex");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20, 32)}`;
}

export function toUuid(value: string): string {
  return UUID_PATTERN.test(value) ? value.toLowerCase() : stableUuid(value);
}

function blocksOf(value: unknown): JsonObject[] {
  return Array.isArray(value) ? value.filter(isRecord) : [];
}

function countMarkers(value: unknown): number {
  return blocksOf(value).filter((block) => block.cache_control).length;
}

function takeMessageMarker(messages: JsonObject[]): JsonObject | null {
  let marker: JsonObject | null = null;
  for (const message of messages) {
    for (const block of blocksOf(message.content)) {
      if (!isRecord(block.cache_control)) continue;
      marker ??= block.cache_control;
      delete block.cache_control;
    }
  }
  return marker;
}

function markMessage(message: JsonObject, skipTrailing: number, marker: JsonObject): boolean {
  if (typeof message.content === "string") {
    if (skipTrailing > 0 || !message.content) return false;
    message.content = [{ type: "text", text: message.content, cache_control: { ...marker } }];
    return true;
  }
  const blocks = blocksOf(message.content);
  for (let index = blocks.length - 1 - skipTrailing; index >= 0; index -= 1) {
    const block = blocks[index];
    if (block && typeof block.type === "string" && CACHEABLE_BLOCKS.has(block.type)) {
      block.cache_control = { ...marker };
      return true;
    }
  }
  return false;
}

function lastIndexOf(messages: JsonObject[], role: string, before = messages.length): number {
  for (let index = Math.min(before, messages.length) - 1; index >= 0; index -= 1) {
    if (messages[index]?.role === role) return index;
  }
  return -1;
}

export function applyPromptCachePlan(payload: unknown, plan: PromptCachePlan, messageCount?: number): unknown {
  if (!isRecord(payload) || !Array.isArray(payload.messages)) return payload;
  const messages = payload.messages.filter(isRecord);
  const marker = takeMessageMarker(messages) ?? blocksOf(payload.system).find((block) => isRecord(block.cache_control))?.cache_control;
  if (!isRecord(marker)) return payload;

  const lastUser = lastIndexOf(messages, "user");
  const turnBlocks = Math.max(0, plan.turnBlocks ?? 0);
  let targets: number[];
  if (plan.breakpoints?.length && messageCount === messages.length) {
    targets = [...new Set(plan.breakpoints)].filter((index) => index >= 0 && index < messages.length).sort((a, b) => a - b);
  } else {
    if (plan.breakpoints?.length) {
      logger.warn("[PromptCache] explicit breakpoints ignored: message count changed", { expected: messageCount, actual: messages.length });
    }
    targets = [lastIndexOf(messages, "assistant", lastUser), lastUser].filter((index) => index >= 0);
  }

  const budget = Math.max(0, ANTHROPIC_MAX_BREAKPOINTS - countMarkers(payload.system) - countMarkers(payload.tools));
  if (plan.breakpoints?.length && targets.length > budget) {
    logger.warn("[PromptCache] explicit breakpoints dropped: over the provider limit", { requested: targets.length, available: budget });
  }
  for (const index of budget > 0 ? targets.slice(-budget) : []) {
    const message = messages[index];
    if (message) markMessage(message, index === lastUser ? turnBlocks : 0, marker);
  }
  return payload;
}

export function promptCachePayloadHook(
  plan: PromptCachePlan,
  messageCount?: number,
  previous?: StreamOptions["onPayload"],
): NonNullable<StreamOptions["onPayload"]> {
  return async (payload, model) => {
    const next = previous ? ((await previous(payload, model)) ?? payload) : payload;
    return model.api === "anthropic-messages" ? applyPromptCachePlan(next, plan, messageCount) : next;
  };
}
