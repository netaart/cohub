import { createLogger } from "@cohub/infra/logging";
import { fetchRemoteImage } from "@cohub/infra/safe-fetch";
import { normalizeImage } from "@cohub/media";
import {
  CONVERTIBLE_IMAGE_MIME_TYPES,
  IMAGE_UNAVAILABLE_TEXT,
  imageMimeTypeFromUrl,
  type ContentBlock,
  type ImageBlock,
} from "@cohub/protocol/core";
import { createInternalPublicAssetUploadPlan, isAllowedPublicAssetDownloadUrl } from "./public-asset-storage.js";

const logger = createLogger({ serviceName: "cohub-api" });

const MAX_HOSTED_IMAGES = 16;
const HOST_CONCURRENCY = 2;
const REMOTE_IMAGE_MAX_BYTES = 20 * 1024 * 1024;
const UPLOAD_TIMEOUT_MS = 30_000;

type Scope = { userUuid: string; spaceId: string; sessionId?: string | null };

const hostedUrl = (block: ImageBlock) =>
  block.source.type === "url" && isAllowedPublicAssetDownloadUrl(block.source.url) ? block.source.url : null;

/**
 * A client may upload a BMP, TIFF or AVIF as is; it is converted once here instead of on every model call.
 * Other hosted types, such as SVG, stay as uploaded and the model runtime handles them per request.
 */
const isUnconvertedHostedImage = (block: ImageBlock) => {
  const url = hostedUrl(block);
  if (!url) return false;
  const mediaType = block._meta?.mediaType;
  const urlType = imageMimeTypeFromUrl(url);
  return (typeof mediaType === "string" && CONVERTIBLE_IMAGE_MIME_TYPES.has(mediaType)) || (urlType !== null && CONVERTIBLE_IMAGE_MIME_TYPES.has(urlType));
};

const needsHosting = (block: ContentBlock): block is ImageBlock =>
  block.type === "image" && (!hostedUrl(block) || isUnconvertedHostedImage(block));

async function upload(scope: Scope, data: Buffer, mimeType: string) {
  const { asset } = createInternalPublicAssetUploadPlan({
    purpose: "session_image",
    userUuid: scope.userUuid,
    spaceId: scope.spaceId,
    sessionId: scope.sessionId ?? undefined,
    file: { size: data.byteLength, mimeType },
    endpoint: "internal",
  });
  const response = await fetch(asset.uploadUrl, { method: "PUT", headers: asset.uploadHeaders, body: new Uint8Array(data), signal: AbortSignal.timeout(UPLOAD_TIMEOUT_MS) });
  if (!response.ok) throw new Error(`Session image upload failed ${response.status}`);
  return asset.publicUrl;
}

/** A hosted image that cannot be converted stays as is; the model runtime leaves it out of model requests. */
const unhosted = (block: ImageBlock): ContentBlock => block.source.type === "base64" || hostedUrl(block)
  ? block
  : { type: "text", text: IMAGE_UNAVAILABLE_TEXT, _meta: { ...block._meta, originalUrl: block.source.url } };

async function hostImage(scope: Scope, block: ImageBlock): Promise<ContentBlock> {
  const received = block.source.type === "base64"
    ? { data: Buffer.from(block.source.data, "base64"), mimeType: block.source.media_type }
    : await fetchRemoteImage({ url: block.source.url, maxBytes: REMOTE_IMAGE_MAX_BYTES });
  const image = await normalizeImage(received.data, received.mimeType);
  const sourceUrl = block.source.type === "url" ? block.source.url : null;
  const hostedOriginal = hostedUrl(block);
  const [url, original] = await Promise.all([
    upload(scope, image.data, image.mimeType),
    hostedOriginal ?? (image.changed
      ? upload(scope, received.data, image.original.mimeType ?? received.mimeType).catch((error: unknown) => {
          logger.warn("[SessionImages] original image upload failed", { spaceId: scope.spaceId, error });
          return null;
        })
      : null),
  ]);
  const { objectKey: _staleObjectKey, ...meta } = block._meta ?? {};
  return {
    type: "image",
    source: { type: "url", url },
    _meta: {
      ...meta,
      mediaType: image.mimeType,
      size: image.data.byteLength,
      width: image.width,
      height: image.height,
      ...(sourceUrl && !hostedOriginal ? { originalUrl: sourceUrl } : {}),
      ...(original ? { original: { url: original, mediaType: image.original.mimeType, size: image.original.size } } : {}),
    },
  };
}

export async function hostPromptImages(content: ContentBlock[], scope: Scope): Promise<ContentBlock[]> {
  const pending = content.flatMap((block, index) => needsHosting(block) ? [index] : []);
  if (pending.length === 0) return content;
  const hosted = [...content];
  for (const index of pending.slice(MAX_HOSTED_IMAGES)) hosted[index] = unhosted(content[index] as ImageBlock);
  const hostable = pending.slice(0, MAX_HOSTED_IMAGES);
  let cursor = 0;
  await Promise.all(Array.from({ length: Math.min(HOST_CONCURRENCY, hostable.length) }, async () => {
    for (let index = hostable[cursor++]; index !== undefined; index = hostable[cursor++]) {
      const block = content[index] as ImageBlock;
      hosted[index] = await hostImage(scope, block).catch((error: unknown) => {
        logger.warn("[SessionImages] image could not be hosted", { spaceId: scope.spaceId, source: block.source.type, error });
        return unhosted(block);
      });
    }
  }));
  return hosted;
}
