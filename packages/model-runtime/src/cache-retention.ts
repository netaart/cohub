import type { Api, Model, ProviderStreams, StreamOptions, TranscriptContext } from "@earendil-works/pi-ai";
import { estimateContextTokens } from "@earendil-works/pi-ai/utils/estimate";
import type { ModelCacheRetention } from "@cohub/infra/config-runtime/models";

export type RetentionModel = Model<Api> & { cacheRetention?: ModelCacheRetention };

function withRetention<T extends StreamOptions>(model: RetentionModel, context: TranscriptContext, options?: T) {
  const policy = model.cacheRetention;
  if (options?.cacheRetention !== undefined || policy === undefined) return options;
  const retention = typeof policy === "string" ? policy
    : options?.sessionId && estimateContextTokens(context).tokens >= policy.longFromTokens ? "long" : "short";
  return { ...options, cacheRetention: retention };
}

// Keep a text-only user message in block form after the trailing breakpoint moves on.
function stableTextBlocks(context: TranscriptContext): TranscriptContext {
  if (!context.messages.some((m) => m.role === "user" && typeof m.content === "string")) return context;
  return { ...context, messages: context.messages.map((m) => m.role === "user" && typeof m.content === "string"
    ? { ...m, content: [{ type: "text", text: m.content }] } : m) };
}

export function withAnthropicCacheRetention(streams: ProviderStreams): ProviderStreams {
  return {
    ...streams,
    stream: (model, context, options) => streams.stream(model, stableTextBlocks(context), withRetention(model, context, options)),
    streamSimple: (model, context, options) => streams.streamSimple(model, stableTextBlocks(context), withRetention(model, context, options)),
  };
}
