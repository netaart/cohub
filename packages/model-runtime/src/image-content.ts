import { createHash } from "node:crypto";
import {
  IMAGE_UNAVAILABLE_TEXT,
  IMAGE_URL_MIME_TYPE,
  imageUrlContent,
  isModelImageMimeType,
  isNonModelImageUrl,
  MODEL_IMAGE,
  modelImageUrl,
} from "@cohub/protocol/core";
import { fetchRemoteImage } from "@cohub/infra/safe-fetch";
import { createLogger } from "@cohub/infra/logging";
import { normalizeImage } from "@cohub/media";
import {
  lazyStream,
  type Api,
  type ImageContent,
  type Message,
  type Model,
  type ProviderStreams,
  type StreamOptions,
  type TextContent,
  type TranscriptContext,
} from "@earendil-works/pi-ai";

const logger = createLogger({ serviceName: "cohub-model-runtime" });

const IMAGE_URL_APIS: ReadonlySet<string> = new Set([
  "anthropic-messages",
  "openai-completions",
  "openai-responses",
  "azure-openai-responses",
  "openai-codex-responses",
]);

const MARKER_DATA_URL_PREFIX = `data:${IMAGE_URL_MIME_TYPE};base64,`;
const INLINE_CONCURRENCY = 4;
const INLINE_TIMEOUT_MS = 15_000;
const INLINE_MAX_BYTES = 20 * 1024 * 1024;

export type ImageInputModel = Model<Api> & { imageUrlInput?: boolean };

export const acceptsImageUrls = (model: Model<Api>) =>
  (model as ImageInputModel).imageUrlInput !== false && IMAGE_URL_APIS.has(model.api);

const contentOf = (message: Message) =>
  (message.role === "user" || message.role === "toolResult") && Array.isArray(message.content) ? message.content : null;

const isPlainRecord = (value: unknown): value is Record<string, unknown> => {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const prototype = Object.getPrototypeOf(value);
  return prototype === Object.prototype || prototype === null;
};

export function restoreImageUrls(payload: unknown): unknown {
  if (typeof payload === "string") {
    if (payload.startsWith(MARKER_DATA_URL_PREFIX)) return payload.slice(MARKER_DATA_URL_PREFIX.length);
    if (payload === IMAGE_URL_MIME_TYPE) throw new Error("Remote image URL reached a payload without URL support");
    return payload;
  }
  if (Array.isArray(payload)) {
    let changed = false;
    const items = payload.map((item) => {
      const next = restoreImageUrls(item);
      if (next !== item) changed = true;
      return next;
    });
    return changed ? items : payload;
  }
  if (!isPlainRecord(payload)) return payload;

  const source = payload.source;
  if (payload.type === "image" && isPlainRecord(source) && source.media_type === IMAGE_URL_MIME_TYPE && typeof source.data === "string") {
    return { ...payload, source: { type: "url", url: source.data } };
  }
  let next: Record<string, unknown> | null = null;
  for (const [key, value] of Object.entries(payload)) {
    const restored = restoreImageUrls(value);
    if (restored === value) continue;
    next ??= { ...payload };
    next[key] = restored;
  }
  return next ?? payload;
}

const unavailableImage = (mimeType?: string): TextContent => ({
  type: "text",
  text: mimeType ? `[Image unavailable: ${mimeType} is not supported]` : IMAGE_UNAVAILABLE_TEXT,
});

export type ImageInputCache = Map<string, ImageContent | TextContent>;

export const createImageInputCache = (): ImageInputCache => new Map();

export type ImageInputOptions = {
  imageInputCache?: ImageInputCache;
  originalImageUrls?: boolean;
};

const imagesOf = (context: TranscriptContext) =>
  context.messages.flatMap((message) => contentOf(message)?.filter((block): block is ImageContent => block.type === "image") ?? []);

const isUrlImage = (image: ImageContent) => image.mimeType === IMAGE_URL_MIME_TYPE;

const isUnsupportedInlineImage = (image: ImageContent) => !isUrlImage(image) && !isModelImageMimeType(image.mimeType);

const mapImages = (context: TranscriptContext, replace: (image: ImageContent) => ImageContent | TextContent): TranscriptContext => ({
  ...context,
  messages: context.messages.map((message) => {
    const content = contentOf(message);
    if (!content?.some((block) => block.type === "image")) return message;
    return { ...message, content: content.map((block) => block.type === "image" ? replace(block) : block) } as Message;
  }),
});

const withModelImageUrls = (context: TranscriptContext): TranscriptContext =>
  mapImages(context, (image) => isUrlImage(image) ? imageUrlContent(modelImageUrl(image.data)) : image);

/** Providers take only JPEG, PNG, GIF and WebP, and one other image fails the whole request, so the rest are converted or noted. */
async function toModelImage(data: Buffer, mimeType: string, label: string): Promise<ImageContent | TextContent> {
  if (isModelImageMimeType(mimeType)) return { type: "image", data: data.toString("base64"), mimeType };
  const converted = await normalizeImage(data, mimeType, MODEL_IMAGE).catch((error: unknown) => {
    logger.warn("[ImageInput] image could not be converted for the model", { label, mimeType, error });
    return null;
  });
  return converted ? { type: "image", data: converted.data.toString("base64"), mimeType: converted.mimeType } : unavailableImage(mimeType);
}

/**
 * Inlines the remote images `inlineUrl` selects (all by default) and converts every image no provider accepts.
 * Results are cached by URL or content hash, so a turn's repeated model calls do the work once.
 */
export async function prepareImageInputs(
  context: TranscriptContext,
  options: { signal?: AbortSignal; cache?: ImageInputCache; fetchImage?: typeof fetchRemoteImage; inlineUrl?: (url: string) => boolean } = {},
): Promise<TranscriptContext> {
  const { signal, cache = createImageInputCache(), fetchImage = fetchRemoteImage, inlineUrl = () => true } = options;
  const keys = new Map<ImageContent, string>();
  const tasks = new Map<string, () => Promise<ImageContent | TextContent | undefined>>();
  for (const image of imagesOf(context)) {
    if (isUrlImage(image)) {
      const url = image.data;
      if (!inlineUrl(url)) continue;
      keys.set(image, url);
      if (cache.has(url) || tasks.has(url)) continue;
      tasks.set(url, async () => {
        const fetched = await fetchImage({ url, maxBytes: INLINE_MAX_BYTES, timeoutMs: INLINE_TIMEOUT_MS, signal }).catch((error: unknown) => {
          if (signal?.aborted) return undefined;
          logger.warn("[ImageInput] failed to inline remote image", { url, error });
          return null;
        });
        if (fetched === undefined) return undefined;
        return fetched ? toModelImage(fetched.data, fetched.mimeType, url) : unavailableImage();
      });
    } else if (!isModelImageMimeType(image.mimeType)) {
      const key = `sha256:${createHash("sha256").update(image.data).digest("base64url")}`;
      keys.set(image, key);
      if (cache.has(key) || tasks.has(key)) continue;
      tasks.set(key, () => toModelImage(Buffer.from(image.data, "base64"), image.mimeType, "inline"));
    }
  }
  const pending = [...tasks];
  let cursor = 0;
  await Promise.all(Array.from({ length: Math.min(INLINE_CONCURRENCY, pending.length) }, async () => {
    for (let task = pending[cursor++]; task !== undefined; task = pending[cursor++]) {
      const [key, run] = task;
      const result = await run();
      if (result) cache.set(key, result);
    }
  }));
  return mapImages(context, (image) => {
    const key = keys.get(image);
    return key === undefined ? image : cache.get(key) ?? unavailableImage();
  });
}

export function withImageInputs(streams: ProviderStreams): ProviderStreams {
  const wrap = <O extends StreamOptions>(call: (model: Model<Api>, context: TranscriptContext, options?: O) => ReturnType<ProviderStreams["stream"]>) =>
    (model: Model<Api>, rawContext: TranscriptContext, rawOptions?: O) => {
      const { imageInputCache, originalImageUrls, ...rest } = (rawOptions ?? {}) as O & ImageInputOptions;
      const options = rawOptions ? rest as O : undefined;
      const images = imagesOf(rawContext);
      const unsupported = images.some(isUnsupportedInlineImage);
      if (!unsupported && !images.some(isUrlImage)) return call(model, rawContext, options);
      const context = originalImageUrls ? rawContext : withModelImageUrls(rawContext);
      const prepare = (inlineUrl?: (url: string) => boolean) =>
        prepareImageInputs(context, { signal: options?.signal, cache: imageInputCache, inlineUrl });
      if (!acceptsImageUrls(model)) return lazyStream(model, async () => call(model, await prepare(), options));

      const onPayload = options?.onPayload;
      const urlOptions = {
        ...options,
        onPayload: async (payload: unknown, payloadModel: Model<Api>) =>
          restoreImageUrls(onPayload ? (await onPayload(payload, payloadModel)) ?? payload : payload),
      } as O;
      // A provider fetching a BMP or TIFF URL itself would reject it, so those are inlined and converted here.
      const convertUrls = images.some((image) => isUrlImage(image) && isNonModelImageUrl(image.data));
      if (!unsupported && !convertUrls) return call(model, context, urlOptions);
      return lazyStream(model, async () => call(model, await prepare(isNonModelImageUrl), urlOptions));
    };
  return {
    ...streams,
    stream: wrap((model, context, options) => streams.stream(model, context, options)),
    streamSimple: wrap((model, context, options) => streams.streamSimple(model, context, options)),
  };
}
