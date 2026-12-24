import type { Api, Model, ProviderStreams, StreamOptions } from "@earendil-works/pi-ai";
import type { UsageCredential } from "@cohub/protocol/runtime";

/** Relay routing only. Keep Pi's sessionId and provider-specific cache keys intact. */
export type SessionAffinityOptions = { affinityId?: string };

const HEADER = "x-session-affinity";

function relayOptions<T extends StreamOptions>(
  model: Model<Api> & { credential?: UsageCredential },
  options?: T & SessionAffinityOptions,
) {
  if (!options || !("affinityId" in options)) return options;
  const { affinityId, ...rest } = options;
  if (!affinityId || model.provider !== "cohub" || model.credential !== "platform") return rest;
  for (const headers of [model.headers, rest.headers]) {
    if (headers && Object.keys(headers).some((name) => name.toLowerCase() === HEADER)) return rest;
  }
  return { ...rest, headers: { ...rest.headers, [HEADER]: affinityId } };
}

export function withSessionAffinity(streams: ProviderStreams): ProviderStreams {
  return {
    ...streams,
    stream: (model, context, options) => streams.stream(model, context, relayOptions(model, options)),
    streamSimple: (model, context, options) => streams.streamSimple(model, context, relayOptions(model, options)),
  };
}
