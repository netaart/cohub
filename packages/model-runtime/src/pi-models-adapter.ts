import {
  createModels,
  createProvider,
  type Api,
  type AssistantMessageEventStream,
  type CredentialStore,
  type Model,
  type Models,
  type OAuthAuth,
  type ProviderStreams,
  type SimpleStreamOptions,
  type StreamOptions,
} from "@earendil-works/pi-ai";
import { anthropicMessagesApi } from "@earendil-works/pi-ai/api/anthropic-messages.lazy";
import { azureOpenAIResponsesApi } from "@earendil-works/pi-ai/api/azure-openai-responses.lazy";
import { bedrockConverseStreamApi } from "@earendil-works/pi-ai/api/bedrock-converse-stream.lazy";
import { googleGenerativeAIApi } from "@earendil-works/pi-ai/api/google-generative-ai.lazy";
import { googleVertexApi } from "@earendil-works/pi-ai/api/google-vertex.lazy";
import { mistralConversationsApi } from "@earendil-works/pi-ai/api/mistral-conversations.lazy";
import { openAICodexResponsesApi } from "@earendil-works/pi-ai/api/openai-codex-responses.lazy";
import { openAICompletionsApi } from "@earendil-works/pi-ai/api/openai-completions.lazy";
import { openAIResponsesApi } from "@earendil-works/pi-ai/api/openai-responses.lazy";
import { piMessagesApi } from "@earendil-works/pi-ai/api/pi-messages.lazy";
import { usageLimitResetAt } from "./byok/index.js";
import { withImageInputs, type ImageInputOptions } from "./image-content.js";
import { withCacheRetention, type RetentionModel } from "./cache-retention.js";
import { withoutMessageThreads } from "./message-threads.js";
import { withRequestProfiles } from "./request-profile/index.js";
import { withSessionAffinity, type SessionAffinityOptions } from "./session-affinity.js";

/** Auth + catalog surface shared by completion registries. */
export type PiModelAuthSource = {
  getAvailable(): Array<Model<Api>>;
  getApiKey(provider: string): string | undefined;
  getHeaders(provider: string, modelId?: string): Record<string, string> | undefined;
  /** BYOK providers sign in with OAuth; their credentials live in `credentials`. */
  byok?: ByokAuthSource;
};

export type ByokAuthSource = {
  credentials: CredentialStore;
  oauth(provider: string): OAuthAuth | undefined;
  /** Record that the provider's subscription is out of usage until `until`. */
  reportUsageLimit(provider: string, until: Date): void;
  /** Record that the provider answered HTTP 401 to `accessToken`. */
  reportUnauthorized(provider: string, accessToken: string): void;
};

/** Watch a BYOK provider's responses for a reached usage limit or a rejected access token. */
function withByokReports(streams: ProviderStreams, provider: string, byok: ByokAuthSource): ProviderStreams {
  const watch = <T extends AssistantMessageEventStream>(stream: T): T => {
    void stream.result().then((message) => {
      const until = message.stopReason === "error" ? usageLimitResetAt(message.errorMessage) : null;
      if (until) byok.reportUsageLimit(provider, until);
    }, () => undefined);
    return stream;
  };
  const observe = <O extends { apiKey?: string; onResponse?: StreamOptions["onResponse"] }>(options: O | undefined): O | undefined => {
    const accessToken = options?.apiKey;
    if (!accessToken) return options;
    return {
      ...options,
      onResponse: (response, model) => {
        if (response.status === 401) byok.reportUnauthorized(provider, accessToken);
        return options.onResponse?.(response, model);
      },
    } as O;
  };
  return {
    ...streams,
    stream: (model, context, options) => watch(streams.stream(model, context, observe(options))),
    streamSimple: (model, context, options) => watch(streams.streamSimple(model, context, observe(options))),
  };
}

// The agent may issue a proof only inside its final fetch. Provider and per-call headers are untrusted.
export function stripSessionProof<T extends Record<string, string | null>>(headers: T | undefined) {
  if (!headers) return headers;
  const clean = { ...headers };
  for (const key of Object.keys(clean)) {
    if (key.trim().toLowerCase() === "x-acp-session-proof") delete clean[key];
  }
  return clean;
}

function nativeGoogleStreams(streams: ProviderStreams): ProviderStreams {
  return {
    ...streams,
    stream: (model, context, options) => streams.stream(
      { ...model, headers: stripSessionProof(model.headers) }, context,
      { ...options, headers: stripSessionProof(options?.headers) },
    ),
    streamSimple: (model, context, options) => streams.streamSimple(
      { ...model, headers: stripSessionProof(model.headers) }, context,
      { ...options, headers: stripSessionProof(options?.headers) },
    ),
  };
}

const PI_API_STREAMS = {
  "anthropic-messages": withCacheRetention(withoutMessageThreads(anthropicMessagesApi())),
  "azure-openai-responses": azureOpenAIResponsesApi(),
  "bedrock-converse-stream": bedrockConverseStreamApi(),
  "google-generative-ai": nativeGoogleStreams(googleGenerativeAIApi()),
  "google-vertex": nativeGoogleStreams(googleVertexApi()),
  "mistral-conversations": mistralConversationsApi(),
  "openai-codex-responses": openAICodexResponsesApi(),
  "openai-completions": openAICompletionsApi(),
  "openai-responses": openAIResponsesApi(),
  "pi-messages": piMessagesApi(),
} satisfies Partial<Record<Api, ProviderStreams>>;

const API_STREAMS: Partial<Record<Api, ProviderStreams>> = Object.fromEntries(
  Object.entries(PI_API_STREAMS).map(([api, streams]) => [api, withImageInputs(withSessionAffinity(withRequestProfiles(streams)))]),
);

type ModelsCacheEntry = {
  signature: string;
  models: Models;
};

/** Cache Models per registry instance; rebuild only when catalog shape changes. */
const modelsCache = new WeakMap<PiModelAuthSource, ModelsCacheEntry>();

function modelFingerprint(model: RetentionModel): string {
  return [
    model.provider,
    model.id,
    model.api,
    model.baseUrl ?? "",
    model.reasoning ? "1" : "0",
    String(model.contextWindow ?? 0),
    String(model.maxTokens ?? 0),
    JSON.stringify(model.cacheRetention ?? null),
    JSON.stringify(model.compat ?? null),
    JSON.stringify(model.headers ?? null),
  ].join("\0");
}

function catalogSignature(available: readonly Model<Api>[], focusModel?: Model<Api>): string {
  const fingerprints = available.map(modelFingerprint);
  if (
    focusModel &&
    !available.some(
      (model) => model.provider === focusModel.provider && model.id === focusModel.id,
    )
  ) {
    fingerprints.push(modelFingerprint(focusModel));
  }
  fingerprints.sort();
  return fingerprints.join("\n");
}

function buildModelsFromRegistry(
  registry: PiModelAuthSource,
  available: readonly Model<Api>[],
  focusModel?: Model<Api>,
): Models {
  const models = createModels(registry.byok ? { credentials: registry.byok.credentials } : undefined);
  const byProvider = new Map<string, Model<Api>[]>();

  for (const model of available) {
    const list = byProvider.get(model.provider) ?? [];
    list.push(model);
    byProvider.set(model.provider, list);
  }

  if (focusModel && !byProvider.has(focusModel.provider)) {
    byProvider.set(focusModel.provider, [focusModel]);
  } else if (focusModel) {
    const list = byProvider.get(focusModel.provider) ?? [];
    if (!list.some((item) => item.id === focusModel.id)) {
      list.push(focusModel);
      byProvider.set(focusModel.provider, list);
    }
  }

  for (const [providerId, catalog] of byProvider) {
    const apiMap: Partial<Record<Api, ProviderStreams>> = {};
    for (const model of catalog) {
      const streams = API_STREAMS[model.api];
      if (streams) apiMap[model.api] = streams;
    }
    if (Object.keys(apiMap).length === 0) continue;

    const byok = registry.byok;
    const oauth = byok?.oauth(providerId);
    if (byok && oauth) {
      for (const [api, streams] of Object.entries(apiMap) as Array<[Api, ProviderStreams]>) {
        apiMap[api] = withByokReports(streams, providerId, byok);
      }
    }
    models.setProvider(
      createProvider({
        id: providerId,
        name: providerId,
        models: catalog as readonly Model<Api>[],
        auth: oauth ? { oauth } : {
          apiKey: {
            name: `${providerId} API key`,
            // Live provider-scoped lookup; Pi merges the selected model's headers later.
            resolve: async () => {
              const apiKey = registry.getApiKey(providerId);
              if (!apiKey) return undefined;
              return {
                auth: { apiKey },
                source: "cohub-model-registry",
              };
            },
          },
        },
        api: apiMap,
      }),
    );
  }

  return models;
}

/**
 * Build a pi-ai Models collection around a Cohub completion registry.
 * Cached per registry + catalog signature; auth still resolves live each request.
 */
export function createModelsFromRegistry(
  registry: PiModelAuthSource,
  focusModel?: Model<Api>,
): Models {
  const available = registry.getAvailable();
  const signature = catalogSignature(available, focusModel);
  const cached = modelsCache.get(registry);
  if (cached?.signature === signature) return cached.models;

  const models = buildModelsFromRegistry(registry, available, focusModel);
  modelsCache.set(registry, { signature, models });
  return models;
}

export function streamSimpleWithModels(
  models: Models,
  model: Model<Api>,
  context: Parameters<Models["streamSimple"]>[1],
  options?: SimpleStreamOptions & ImageInputOptions & SessionAffinityOptions & { threadId?: string },
) {
  return models.streamSimple(model, context, options);
}
