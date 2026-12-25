import type { ContentBlock, Usage } from "../core/index.js";
import type { ModelThinkingLevel } from "./thinking.js";

export type CompletionMessageRole = "user" | "assistant" | "system";

/** As Anthropic's `clear_at`. */
export type SystemMessageClearAt = "never" | "next_user_message";

export type PromptCacheTtl = "5m" | "1h";

export const PROMPT_CACHE_TTLS = ["5m", "1h"] as const satisfies readonly PromptCacheTtl[];

/** As Anthropic's `cache_control`. */
export type PromptCacheControl = { type: "ephemeral"; ttl?: PromptCacheTtl };

export const isPromptCacheControl = (value: unknown): value is PromptCacheControl => {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const { type, ttl, ...rest } = value as Record<string, unknown>;
  return type === "ephemeral" && Object.keys(rest).length === 0
    && (ttl === undefined || PROMPT_CACHE_TTLS.some((candidate) => candidate === ttl));
};

/** Keep the entire assistant message, including this origin, when continuing a Gemini turn. */
export type CompletionGeminiSource = {
  provider: string;
  model: string;
  api: "google-generative-ai" | "google-vertex";
  /** Opaque replay scope. Copy unchanged; never used for authentication. */
  scope: string;
};

/** Raw completion message. Reuses session ContentBlock content shape. */
export type CompletionMessage = {
  role: CompletionMessageRole;
  geminiSource?: CompletionGeminiSource;
  content: ContentBlock[];
  clearAt?: SystemMessageClearAt;
  cacheControl?: PromptCacheControl;
};

export type CompletionImageInput =
  | { type: "image_url"; image_url: string | { url: string; detail?: string } }
  | { type: "input_image"; image_url: string; detail?: string };

export type CompletionMessageInput = {
  role: CompletionMessageRole;
  geminiSource?: CompletionGeminiSource;
  content: string | Array<ContentBlock | CompletionImageInput>;
  /** System messages only. */
  clearAt?: SystemMessageClearAt | null;
  /** User and assistant messages only; at most 2. */
  cacheControl?: PromptCacheControl | null;
};

export type CreateSpaceCompletionInput = {
  /** Optional provider. Defaults to the first available model provider. */
  provider?: string | null;
  /** Optional model id. Defaults to the first available model. */
  model?: string | null;
  /**
   * Optional space-relative markdown/text path used as system prompt.
   * Omitted/null/empty → empty system prompt.
   */
  systemPromptPath?: string | null;
  /** Full conversation history controlled by the caller. */
  messages: CompletionMessageInput[];
  temperature?: number | null;
  maxTokens?: number | null;
  thinkingLevel?: ModelThinkingLevel | null;
  /** As OpenAI's `prompt_cache_key`. Defaults to one per user and conversation. */
  promptCacheKey?: string | null;
  /** Stable caller conversation ID for platform Gemini. Scoped to the authenticated user and Space. */
  sessionId?: string | null;
  cacheControl?: PromptCacheControl | null;
  /** When true, respond with SSE. Default false (JSON). */
  stream?: boolean | null;
};

export type CompletionUsage = Usage;

export type CompletionAssistantMessage = {
  role: "assistant";
  geminiSource?: CompletionGeminiSource;
  content: ContentBlock[];
  stopReason: "stop" | "length" | "error" | "aborted";
  errorMessage?: string | null;
};

export type CompletionImageDescriptionFallback = {
  type: "image_description";
  messageIndex: number;
  imageIndex: number;
  provider: string;
  model: string;
  status: "succeeded" | "failed";
  description?: {
    text: string;
    provider: string;
    model: string;
    generatedAt: string;
  };
  usage: CompletionUsage | null;
  durationMs: number;
  error?: string;
};

export type SpaceCompletionResult = {
  completionId: string;
  provider: string;
  model: string;
  systemPromptPath: string | null;
  message: CompletionAssistantMessage;
  usage: CompletionUsage | null;
  /** Newly generated fallbacks. Persist successful descriptions in the source image `_meta` for reuse. */
  contextFallbacks?: CompletionImageDescriptionFallback[];
};

export type SpaceCompletionStreamEvent =
  | {
      type: "meta";
      completionId: string;
      provider: string;
      model: string;
      systemPromptPath: string | null;
    }
  | {
      type: "delta";
      text: string;
    }
  | {
      type: "thinking_delta";
      text: string;
    }
  | {
      type: "usage";
      usage: CompletionUsage;
    }
  | {
      type: "done";
      completionId: string;
      message: CompletionAssistantMessage;
      usage: CompletionUsage | null;
      contextFallbacks?: CompletionImageDescriptionFallback[];
    }
  | {
      type: "error";
      code: string;
      message: string;
      completionId?: string | null;
    };
