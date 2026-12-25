import { imageBlockToPi, type ContentBlock } from "@cohub/protocol/core";
import type {
  CompletionAssistantMessage,
  CompletionGeminiSource,
  CompletionMessage,
  CompletionUsage,
  PromptCacheControl,
  SpaceCompletionStreamEvent,
} from "@cohub/protocol";
import {
  clampThinkingLevel,
  type AssistantMessage,
  type ImageContent,
  type Message,
  type ModelThinkingLevel as PiThinkingLevel,
  type ThinkingLevel,
  type Usage as PiUsage,
} from "@earendil-works/pi-ai";
import type { ImageToTextConfig } from "@cohub/infra/config-runtime/model-tasks";
import type { CompletionModelRegistry, RuntimeLlmModel } from "./completion-registry.js";
import { prepareCompletionImagesForModel, type ImageToTextCall } from "./image-to-text.js";
import { cacheRetentionFor, promptCachePayloadHook, stableUuid } from "@cohub/model-runtime/prompt-cache";
import { createModelsFromRegistry, streamSimpleWithModels } from "./pi-models-adapter.js";
import { completionFetch } from "./completion-fetch.js";
import type { CompletionOwnerFetch } from "./completion-owner.js";
import { hasGeminiSignature, planCompletionCache, sameGeminiSource } from "./completion-cache.js";

const THINKING_LEVELS = new Set<PiThinkingLevel>(["off", "minimal", "low", "medium", "high", "xhigh", "max"]);

export function normalizeThinkingLevel(level: string | null | undefined): PiThinkingLevel | undefined {
  return level && THINKING_LEVELS.has(level as PiThinkingLevel)
    ? level as PiThinkingLevel
    : undefined;
}

function resolveThinkingLevelForModel(model: RuntimeLlmModel, requested?: string | null): ThinkingLevel | undefined {
  const fallback = normalizeThinkingLevel(model.defaultThinkingLevel) ?? (model.reasoning ? "high" : "off");
  const level = normalizeThinkingLevel(requested) ?? fallback;
  if (!model.reasoning || level === "off") return undefined;
  return clampThinkingLevel(model, level) as ThinkingLevel;
}

function contentBlocksToPiContent(blocks: ContentBlock[]): string | Array<{ type: "text"; text: string } | ImageContent> {
  const parts: Array<{ type: "text"; text: string } | ImageContent> = [];
  for (const block of blocks) {
    if (block.type === "text") {
      parts.push({ type: "text", text: block.text });
      continue;
    }
    if (block.type === "image") {
      const image = imageBlockToPi(block);
      if (image) parts.push(image);
      continue;
    }
    if (block.type === "thinking") {
      parts.push({ type: "text", text: block.thinking });
    }
  }
  if (parts.length === 0) return "";
  if (parts.length === 1 && parts[0]?.type === "text") return parts[0].text;
  return parts;
}

function geminiHistory(blocks: ContentBlock[]): AssistantMessage["content"] {
  const parts: AssistantMessage["content"] = [];
  for (const block of blocks) {
    if (block.type === "text" && typeof block.text === "string") {
      parts.push({ type: "text", text: block.text, ...(typeof block.thoughtSignature === "string" ? { textSignature: block.thoughtSignature } : {}) });
    } else if (block.type === "thinking" && typeof block.thinking === "string" && !block.redacted) {
      parts.push({ type: "thinking", thinking: block.thinking, ...(typeof block.signature === "string" ? { thinkingSignature: block.signature } : {}) });
    }
  }
  return parts;
}

type GeminiReplayTarget = CompletionGeminiSource & Pick<RuntimeLlmModel, "credential">;

export function toPiMessages(messages: CompletionMessage[], target?: GeminiReplayTarget): Message[] {
  return messages.map((message): Message => {
    const timestamp = Date.now();
    if (message.role !== "assistant") return { role: "user", content: contentBlocksToPiContent(message.content), timestamp };
    const source = sameGeminiSource(message, target) ? target : undefined;
    return {
      role: "assistant",
      content: source ? geminiHistory(message.content) : [{ type: "text", text: assistantText(message) }],
      api: source?.api ?? "openai-completions",
      provider: source?.provider ?? "unknown",
      model: source?.model ?? "unknown",
      ...(source?.credential ? { meta: { credential: source.credential } } : {}),
      usage: emptyPiUsage(),
      stopReason: "stop",
      timestamp,
    };
  });
}

function assistantText(message: CompletionMessage) {
  return message.content
    .filter((block): block is Extract<ContentBlock, { type: "text" }> => block.type === "text")
    .map((block) => block.text)
    .join("");
}

function emptyPiUsage(): PiUsage {
  return {
    input: 0,
    output: 0,
    cacheRead: 0,
    cacheWrite: 0,
    totalTokens: 0,
    cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
  };
}

export function toCompletionUsage(usage: PiUsage | null | undefined): CompletionUsage | null {
  if (!usage) return null;
  return {
    input: usage.input,
    output: usage.output,
    cacheRead: usage.cacheRead,
    cacheWrite: usage.cacheWrite,
    totalTokens: usage.totalTokens,
    cost: usage.cost
      ? {
          input: usage.cost.input,
          output: usage.cost.output,
          cacheRead: usage.cost.cacheRead,
          cacheWrite: usage.cost.cacheWrite,
          total: usage.cost.total,
        }
      : null,
  };
}

function addCompletionUsage(a: CompletionUsage | null, b: CompletionUsage | null): CompletionUsage | null {
  if (!a && !b) return null;
  return {
    input: (a?.input ?? 0) + (b?.input ?? 0),
    output: (a?.output ?? 0) + (b?.output ?? 0),
    cacheRead: (a?.cacheRead ?? 0) + (b?.cacheRead ?? 0),
    cacheWrite: (a?.cacheWrite ?? 0) + (b?.cacheWrite ?? 0),
    totalTokens: (a?.totalTokens ?? 0) + (b?.totalTokens ?? 0),
    cost: a?.cost || b?.cost
      ? {
          input: (a?.cost?.input ?? 0) + (b?.cost?.input ?? 0),
          output: (a?.cost?.output ?? 0) + (b?.cost?.output ?? 0),
          cacheRead: (a?.cost?.cacheRead ?? 0) + (b?.cost?.cacheRead ?? 0),
          cacheWrite: (a?.cost?.cacheWrite ?? 0) + (b?.cost?.cacheWrite ?? 0),
          total: (a?.cost?.total ?? 0) + (b?.cost?.total ?? 0),
        }
      : null,
  };
}

function assistantContentBlocks(message: AssistantMessage, gemini: boolean): ContentBlock[] {
  const blocks: ContentBlock[] = [];
  for (const part of message.content ?? []) {
    if (part.type === "text" && (part.text || (gemini && part.textSignature))) {
      blocks.push({ type: "text", text: part.text, ...(gemini && part.textSignature ? { thoughtSignature: part.textSignature } : {}) });
    } else if (part.type === "thinking" && (part.thinking || (gemini && part.thinkingSignature))) {
      blocks.push({ type: "thinking", thinking: part.thinking, ...(part.thinkingSignature ? { signature: part.thinkingSignature } : {}) });
    }
  }
  if (blocks.length === 0) blocks.push({ type: "text", text: "" });
  return blocks;
}

export function toCompletionAssistantMessage(message: AssistantMessage, target?: CompletionGeminiSource): CompletionAssistantMessage {
  const stopReason =
    message.stopReason === "length" || message.stopReason === "error" || message.stopReason === "aborted"
      ? message.stopReason
      : "stop";
  const gemini = !!target && target.api === message.api && target.provider === message.provider && target.model === message.model;
  const content = assistantContentBlocks(message, gemini);
  return {
    role: "assistant",
    content,
    ...(gemini && content.some(hasGeminiSignature)
      ? { geminiSource: { api: target.api, model: target.model, provider: target.provider, scope: target.scope } }
      : {}),
    stopReason,
    ...(message.errorMessage ? { errorMessage: message.errorMessage } : {}),
  };
}

export function extractSystemMessagesPrompt(messages: CompletionMessage[]): {
  systemFromMessages: string;
  remaining: CompletionMessage[];
} {
  const systemParts: string[] = [];
  const remaining: CompletionMessage[] = [];
  for (const message of messages) {
    if (message.role !== "system" || message.clearAt === "next_user_message") {
      remaining.push(message);
      continue;
    }
    const text = message.content
      .filter((block): block is Extract<ContentBlock, { type: "text" }> => block.type === "text")
      .map((block) => block.text)
      .join("\n");
    if (text.trim()) systemParts.push(text);
  }
  return {
    systemFromMessages: systemParts.join("\n\n"),
    remaining,
  };
}

export type RunCompletionInput = {
  completionId: string;
  registry: CompletionModelRegistry;
  model: RuntimeLlmModel;
  ownerFetch?: CompletionOwnerFetch;
  systemPrompt: string;
  messages: CompletionMessage[];
  temperature?: number | null;
  maxTokens?: number | null;
  thinkingLevel?: string | null;
  userId: string;
  spaceId: string;
  imageToTextConfig?: ImageToTextConfig | null;
  promptCacheKey?: string | null;
  sessionId?: string | null;
  cacheControl?: PromptCacheControl | null;
  signal?: AbortSignal;
};

export type RunCompletionOutcome = {
  message: CompletionAssistantMessage;
  usage: CompletionUsage | null;
  totalUsage: CompletionUsage | null;
  imageToTextCalls: ImageToTextCall[];
  archivedMessages: CompletionMessage[];
  raw: AssistantMessage | null;
  aborted: boolean;
  error: { code: string; message: string } | null;
};

export function completionErrorMessage(input: RunCompletionInput, error: unknown): string {
  if (input.ownerFetch?.shouldRedactErrors()) return "LLM request failed";
  return error instanceof Error ? error.message : String(error);
}

type Conversation = Pick<RunCompletionInput, "userId" | "spaceId" | "model" | "sessionId">;

export function geminiReplayTarget({ userId, spaceId, model, sessionId }: Conversation): GeminiReplayTarget | undefined {
  const api: string = model.api;
  if (api !== "google-generative-ai" && api !== "google-vertex") return undefined;
  const scope = stableUuid("gemini-replay", userId, spaceId, model.credential ?? "", sessionId?.trim() ?? "");
  return { api, model: model.id, provider: model.provider, scope, credential: model.credential };
}

export function completionTracking(input: Conversation & Pick<RunCompletionInput, "completionId">) {
  const { userId, spaceId, completionId, model } = input;
  const session = input.sessionId?.trim();
  return {
    user_uuid: userId,
    cohub_space_uuid: spaceId,
    cohub_completion_id: completionId,
    ...(session && model.provider === "cohub" && model.credential === "platform" && model.api === "google-generative-ai"
      ? { cohub_session_uuid: stableUuid("completion-session", userId, spaceId, session) }
      : {}),
  };
}

export async function* streamCompletionEvents(input: RunCompletionInput): AsyncGenerator<SpaceCompletionStreamEvent, RunCompletionOutcome> {
  const prepared = await prepareCompletionImagesForModel({
    messages: input.messages,
    targetModel: input.model,
    config: input.imageToTextConfig ?? null,
    signal: input.signal,
  });
  const { systemFromMessages, remaining } = extractSystemMessagesPrompt(prepared.projectedMessages);
  const systemPrompt = [input.systemPrompt, systemFromMessages].filter((part) => part.trim().length > 0).join("\n\n");
  const geminiTarget = geminiReplayTarget(input);
  const cache = planCompletionCache({ spaceId: input.spaceId, userId: input.userId, promptCacheKey: input.promptCacheKey, systemPrompt, messages: remaining, geminiTarget });
  const piMessages = toPiMessages(cache.messages, geminiTarget);
  const apiKey = input.registry.getApiKey(input.model.provider);
  const headers = input.registry.getHeaders(input.model.provider, input.model.id);
  const reasoning = resolveThinkingLevelForModel(input.model, input.thinkingLevel);

  yield {
    type: "meta",
    completionId: input.completionId,
    provider: input.model.provider,
    model: input.model.id,
    systemPromptPath: null,
  };

  // Note: route layer may re-emit meta with systemPromptPath.

  let finalMessage: AssistantMessage | null = null;
  let aborted = Boolean(input.signal?.aborted);
  let error: { code: string; message: string } | null = null;

  try {
    if (aborted) throw new Error("aborted");
    const models = createModelsFromRegistry(input.registry, input.model);
    const stream = streamSimpleWithModels(models, input.model, {
      systemPrompt: systemPrompt || undefined,
      messages: piMessages,
    }, {
      apiKey,
      ...(["openai-completions", "openai-responses", "anthropic-messages", "google-generative-ai"].includes(input.model.api)
        ? { fetch: input.ownerFetch ?? completionFetch } : {}),
      sessionId: cache.sessionId,
      // Explicit promptCacheKey values are space-scoped and can coincide across users.
      affinityId: stableUuid("completion-affinity", input.userId, cache.sessionId),
      disableContinuation: true,
      ...(input.model.api === "openai-codex-responses" ? { transport: "sse" as const } : {}),
      cacheRetention: cacheRetentionFor(input.cacheControl),
      onPayload: promptCachePayloadHook(cache.plan, piMessages.length),
      headers: input.model.provider === "cohub"
        ? {
            ...(headers ?? {}),
            "x-litellm-track-extra": JSON.stringify(completionTracking(input)),
          }
        : headers,
      temperature: typeof input.temperature === "number" && Number.isFinite(input.temperature) ? input.temperature : undefined,
      maxTokens: typeof input.maxTokens === "number" && Number.isFinite(input.maxTokens) ? Math.floor(input.maxTokens) : undefined,
      reasoning,
      signal: input.signal,
      originalImageUrls: true,
    });

    for await (const event of stream) {
      if (input.signal?.aborted) {
        aborted = true;
        break;
      }
      if (event.type === "text_delta" && event.delta) {
        yield { type: "delta", text: event.delta };
      } else if (event.type === "thinking_delta" && event.delta) {
        yield { type: "thinking_delta", text: event.delta };
      } else if (event.type === "done") {
        finalMessage = event.message;
      } else if (event.type === "error") {
        finalMessage = event.error;
        if (event.reason === "aborted") {
          aborted = true;
        } else {
          error = {
            code: "llm_error",
            message: completionErrorMessage(input, event.error.errorMessage?.trim() || "LLM request failed"),
          };
        }
      }
    }
  } catch (caught) {
    if (input.signal?.aborted || (caught instanceof Error && /abort/i.test(caught.message))) {
      aborted = true;
    } else {
      error = {
        code: "llm_error",
        message: completionErrorMessage(input, caught),
      };
    }
  }

  // 中继错误可能包含请求头；对客户端和归档使用同一条安全消息。
  if (finalMessage?.errorMessage && input.ownerFetch?.shouldRedactErrors()) {
    finalMessage = { ...finalMessage, errorMessage: aborted ? "aborted" : "LLM request failed" };
  }

  if (!finalMessage) {
    finalMessage = {
      role: "assistant",
      content: [],
      api: input.model.api,
      provider: input.model.provider,
      model: input.model.id,
      usage: emptyPiUsage(),
      stopReason: aborted ? "aborted" : "error",
      errorMessage: error?.message ?? (aborted ? "aborted" : "LLM request failed"),
      timestamp: Date.now(),
    };
  }

  const message = toCompletionAssistantMessage(finalMessage, geminiTarget);
  const usage = toCompletionUsage(finalMessage.usage);
  const totalUsage = prepared.calls.reduce(
    (total, call) => call.status === "succeeded" ? addCompletionUsage(total, call.usage) : total,
    usage,
  );
  if (usage) yield { type: "usage", usage };

  if (error && !aborted) {
    yield {
      type: "error",
      code: error.code,
      message: error.message,
      completionId: input.completionId,
    };
  } else {
    yield {
      type: "done",
      completionId: input.completionId,
      message,
      usage,
      ...(prepared.calls.length > 0 ? { contextFallbacks: prepared.calls } : {}),
    };
  }

  return {
    message,
    usage,
    totalUsage,
    imageToTextCalls: prepared.calls,
    archivedMessages: prepared.messages,
    raw: finalMessage,
    aborted,
    error: aborted ? { code: "aborted", message: "aborted" } : error,
  };
}

export async function runCompletion(input: RunCompletionInput): Promise<RunCompletionOutcome> {
  const iterator = streamCompletionEvents(input);
  let outcome: IteratorResult<SpaceCompletionStreamEvent, RunCompletionOutcome>;
  do {
    outcome = await iterator.next();
  } while (!outcome.done);
  return outcome.value;
}
