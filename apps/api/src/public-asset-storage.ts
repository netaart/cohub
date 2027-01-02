import { randomUUID } from "node:crypto";
import { AVATAR_MAX_FILE_BYTES, LIKE_STICKER_MAX_FILE_BYTES, UPLOAD_ERROR_FILE_TOO_LARGE, UPLOAD_MAX_FILE_BYTES } from "@cohub/protocol";
import { mimeTypeForPath } from "@cohub/protocol/fs";
import { config } from "./config.js";
import { createPresignedPutObjectUrl } from "./object-presign.js";
import { buildPublicAssetCdnUrl, publicAssetObjectExists, requirePublicAssetOssStorage } from "./public-file-storage.js";
import {
  buildChatAttachmentPublicUrl,
  createUserUploadPutUrl,
} from "./user-upload-storage.js";

const IMMUTABLE_PUBLIC_CACHE_CONTROL = "public, max-age=31536000, immutable";

export const PUBLIC_ASSET_PURPOSES = [
  "user_avatar",
  "space_avatar",
  "space_like_sticker",
  "chat_attachment",
  "app_source",
  "generation_input",
  "session_image",
  "board_preview",
] as const;
export type PublicAssetPurpose = (typeof PUBLIC_ASSET_PURPOSES)[number];

export function isPublicAssetPurpose(value: unknown): value is PublicAssetPurpose {
  return PUBLIC_ASSET_PURPOSES.includes(value as PublicAssetPurpose);
}
export type PublicAssetUploadProtocol = "presigned_put_v1";

export type CreatePublicAssetUploadInput = {
  purpose: PublicAssetPurpose;
  uploadProtocol: PublicAssetUploadProtocol;
  spaceId?: string;
  sessionId?: string;
  key?: string;
  file: {
    size: number;
    mimeType: string;
    /** Optional original name: gives the object key its extension and identifies 3D model generation inputs. */
    filename?: string;
  };
};

type PublicAssetUploadBase = {
  purpose: PublicAssetPurpose;
  objectKey: string;
  publicUrl: string;
  uploadUrl: string;
  uploadMethod: "PUT";
  uploadHeaders?: Record<string, string>;
};

export type CreatePublicAssetUploadResponse = {
  expiresAt: string;
  asset: PublicAssetUploadBase;
};

export type StoredPublicAssetResponse = {
  stored: true;
  asset: Pick<PublicAssetUploadBase, "purpose" | "objectKey" | "publicUrl">;
};

export type CreateInternalPublicAssetUploadResponse = {
  expiresAt: string;
  asset: PublicAssetUploadBase & {
    uploadMethod: "PUT";
    uploadHeaders?: Record<string, string>;
  };
};

const IMAGE_MIME_TYPES = new Set(["image/webp", "image/jpeg", "image/png", "image/gif"]);
const IMAGE_EXTENSIONS: Record<string, string> = {
  "image/webp": "webp",
  "image/jpeg": "jpg",
  "image/png": "png",
  "image/gif": "gif",
};

const BOARD_PREVIEW_MAX_FILE_BYTES = 2 * 1024 * 1024;
const BOARD_PREVIEW_KEY = /^[0-9a-f]{64}-[0-9a-z]{1,32}$/;

const LIKE_STICKER_EXTENSIONS: Record<string, string> = {
  "image/webp": "webp",
  "image/png": "png",
  "image/gif": "gif",
};

/** Common mime → extension for chat attachments (fallback when filename has no ext). */
const CHAT_MIME_EXTENSIONS: Record<string, string> = {
  "image/webp": "webp",
  "image/jpeg": "jpg",
  "image/png": "png",
  "image/gif": "gif",
  "image/svg+xml": "svg",
  "application/pdf": "pdf",
  "text/plain": "txt",
  "text/markdown": "md",
  "text/csv": "csv",
  "text/html": "html",
  "text/css": "css",
  "text/javascript": "js",
  "application/javascript": "js",
  "application/json": "json",
  "application/xml": "xml",
  "application/zip": "zip",
  "application/gzip": "gz",
  "application/octet-stream": "bin",
  "audio/mpeg": "mp3",
  "audio/wav": "wav",
  "video/mp4": "mp4",
  "video/webm": "webm",
};


export class PublicAssetConfigError extends Error {
  override name = "PublicAssetConfigError";
}

export class PublicAssetValidationError extends Error {
  override name = "PublicAssetValidationError";
  constructor(message: string, readonly code?: typeof UPLOAD_ERROR_FILE_TOO_LARGE) {
    super(message);
  }
}

const envPrefix = () => (config.env === "prod" ? "" : `${config.env}/`);
const likeStickerKeyPrefix = (spaceId: string) => `${envPrefix()}like-stickers/spaces/${spaceId}/`;

const safeExtensionFromFilename = (filename: string | undefined) => {
  if (!filename) return null;
  const base = filename.split(/[/\\]/).pop()?.trim() ?? "";
  const dot = base.lastIndexOf(".");
  if (dot <= 0 || dot === base.length - 1) return null;
  const ext = base.slice(dot + 1).toLowerCase();
  if (!/^[a-z0-9]{1,16}$/.test(ext)) return null;
  return ext;
};

const extensionForChatAttachment = (input: { mimeType: string; filename?: string }) => {
  const fromName = safeExtensionFromFilename(input.filename);
  if (fromName) return fromName;
  const fromMime = CHAT_MIME_EXTENSIONS[input.mimeType.toLowerCase()];
  if (fromMime) return fromMime;
  return "bin";
};

/** Active web content must not be served as navigable public assets. */
const ACTIVE_PUBLIC_MIME_TYPES = new Set([
  "text/html",
  "application/xhtml+xml",
  "image/svg+xml",
  "text/javascript",
  "application/javascript",
  "application/x-javascript",
  "text/css",
]);

const normalizeChatMimeType = (mimeType: unknown) => {
  if (typeof mimeType !== "string") throw new PublicAssetValidationError("invalid mime type");
  const value = mimeType.trim().toLowerCase();
  if (!value || value.length > 255) throw new PublicAssetValidationError("invalid mime type");
  // Basic type/subtype check; allow +suffix (e.g. application/ld+json).
  if (!/^[a-z0-9!#$&\-^_.+]{1,127}\/[a-z0-9!#$&\-^_.+]{1,127}$/i.test(value)) {
    throw new PublicAssetValidationError("invalid mime type");
  }
  // Force non-executable content-type for active formats (still stored; not rendered inline).
  if (ACTIVE_PUBLIC_MIME_TYPES.has(value)) return "application/octet-stream";
  return value;
};

/**
 * Media a public asset may serve inline. Browsers render any `+xml` type as an XML document that can run scripts,
 * whatever its top-level type, so inline media excludes them.
 */
const isInlineMediaType = (value: string, family: RegExp) => family.test(value) && !value.endsWith("+xml");

const normalizeSessionImageMimeType = (mimeType: unknown) => {
  const value = normalizeChatMimeType(mimeType);
  if (!isInlineMediaType(value, /^image\//)) throw new PublicAssetValidationError("session images must be raster images");
  return value;
};

/**
 * 3D model formats generation providers fetch by URL (Meshy takes GLB, glTF, OBJ, FBX and STL). Providers read the
 * format from the URL extension, so a model input is recognized by its filename extension and stored with that
 * extension's type; FBX has no registered type and stays `application/octet-stream`.
 */
const GENERATION_INPUT_MODEL_EXTENSIONS = new Set(["glb", "gltf", "obj", "fbx", "stl"]);
const UNKNOWN_BINARY_TYPE = "application/octet-stream";

const generationInputModelType = (mimeType: string, filename: string | undefined) => {
  const extension = safeExtensionFromFilename(filename);
  if (!extension || !GENERATION_INPUT_MODEL_EXTENSIONS.has(extension)) return null;
  const modelType = mimeTypeForPath(`model.${extension}`) ?? UNKNOWN_BINARY_TYPE;
  return mimeType === modelType || mimeType === UNKNOWN_BINARY_TYPE ? modelType : null;
};

/** Generation inputs are media and 3D models a provider fetches by URL; they are served inline. */
const normalizeGenerationInputMimeType = (mimeType: unknown, filename: string | undefined) => {
  const value = normalizeChatMimeType(mimeType);
  if (isInlineMediaType(value, /^(image|video|audio)\//)) return value;
  const modelType = generationInputModelType(value, filename);
  if (!modelType) {
    throw new PublicAssetValidationError(
      "generation inputs must be image, video, or audio, or a GLB, glTF, OBJ, FBX, or STL model named with its extension",
    );
  }
  return modelType;
};

const normalizeUploadMimeType = (purpose: PublicAssetPurpose, file: { mimeType: string; filename?: string }) => {
  if (purpose === "chat_attachment") return normalizeChatMimeType(file.mimeType);
  if (purpose === "generation_input") return normalizeGenerationInputMimeType(file.mimeType, file.filename);
  if (purpose === "session_image") return normalizeSessionImageMimeType(file.mimeType);
  if (purpose === "board_preview") {
    if (normalizeSessionImageMimeType(file.mimeType) !== "image/webp") throw new PublicAssetValidationError("board previews must be WebP images");
    return "image/webp";
  }
  return file.mimeType;
};

const chatAttachmentContentDisposition = (filename?: string) => {
  const raw = (filename ?? "attachment").split(/[/\\]/).pop()?.trim() || "attachment";
  const safe = raw.replace(/[\r\n"]/g, "_").slice(0, 180) || "attachment";
  const fallback = safe.replace(/[^\x20-\x7e]/g, "_");
  const encoded = encodeURIComponent(safe).replace(/['()*]/g, (char) =>
    `%${char.charCodeAt(0).toString(16).toUpperCase()}`
  );
  return `attachment; filename="${fallback}"; filename*=UTF-8''${encoded}`;
};

export const buildPublicAssetObjectKey = (input: {
  purpose: PublicAssetPurpose;
  userUuid: string;
  mimeType: string;
  spaceId?: string;
  sessionId?: string;
  filename?: string;
  key?: string;
}) => {
  if (input.purpose === "board_preview") {
    if (typeof input.key !== "string" || !BOARD_PREVIEW_KEY.test(input.key)) throw new PublicAssetValidationError("invalid board preview key");
    return `${envPrefix()}board-previews/${input.userUuid}/${input.key}.webp`;
  }
  if (input.purpose === "user_avatar" || input.purpose === "space_avatar") {
    const extension = IMAGE_EXTENSIONS[input.mimeType];
    if (!extension) throw new PublicAssetValidationError("avatar images must be WebP, JPEG, PNG, or GIF");
    const assetId = randomUUID();
    if (input.purpose === "user_avatar") {
      return `${envPrefix()}avatars/users/${input.userUuid}/${assetId}.${extension}`;
    }
    if (!input.spaceId) throw new PublicAssetValidationError("spaceId is required for space avatar uploads");
    return `${envPrefix()}avatars/spaces/${input.spaceId}/${assetId}.${extension}`;
  }
  if (input.purpose === "space_like_sticker") {
    const extension = LIKE_STICKER_EXTENSIONS[input.mimeType];
    if (!extension) throw new PublicAssetValidationError("like stickers must be WebP, PNG, or GIF");
    if (!input.spaceId) throw new PublicAssetValidationError("spaceId is required for like sticker uploads");
    return `${likeStickerKeyPrefix(input.spaceId)}${randomUUID()}.${extension}`;
  }
  if (input.purpose === "session_image") {
    if (!input.spaceId) throw new PublicAssetValidationError("spaceId is required for session images");
    const subtype = input.mimeType.slice("image/".length).replace(/[^a-z0-9]/g, "").slice(0, 16);
    return `${envPrefix()}session-images/${input.spaceId}/${randomUUID()}.${IMAGE_EXTENSIONS[input.mimeType] ?? (subtype || "img")}`;
  }
  if (input.purpose === "app_source") {
    if (!input.sessionId) throw new PublicAssetValidationError("sessionId is required for app source uploads");
    return `${envPrefix()}app-sources/${input.userUuid}/${input.sessionId}/${randomUUID()}`;
  }
  // Chat attachments and generation inputs are user-scoped; spaceId/sessionId
  // are optional association only.
  const extension = extensionForChatAttachment({
    mimeType: input.mimeType,
    filename: input.filename,
  });
  const folder = input.purpose === "generation_input" ? "generation-inputs" : "chat-attachments";
  return `${envPrefix()}${folder}/${input.userUuid}/${randomUUID()}.${extension}`;
};

const tryParseOrigin = (value: string | undefined) => {
  if (!value) return null;
  try {
    return new URL(value.replace(/\/+$/, "")).origin;
  } catch {
    return null;
  }
};

/** Trusted legacy and current origins clients may pass as durable chat download URLs. */
export const listPublicAssetClientOrigins = () => {
  const origins = new Set<string>();
  const legacyCdn = tryParseOrigin(config.publicAssetCdnBaseUrl);
  if (legacyCdn) origins.add(legacyCdn);
  const chatCdn = tryParseOrigin(config.chatAttachmentPublicBaseUrl);
  if (chatCdn) origins.add(chatCdn);
  if (config.publicAssetOssBucket) {
    const publicEndpoint =
      config.publicAssetOssPublicEndpoint ??
      config.publicAssetOssEndpoint?.replace("-internal.", ".");
    if (publicEndpoint) {
      try {
        const parsed = new URL(publicEndpoint.replace(/\/+$/, ""));
        if (!parsed.hostname.startsWith(`${config.publicAssetOssBucket}.`)) {
          parsed.hostname = `${config.publicAssetOssBucket}.${parsed.hostname}`;
        }
        origins.add(parsed.origin);
      } catch {
        // ignore invalid config
      }
    }
  }
  return origins;
};

export const isAllowedPublicAssetDownloadUrl = (value: string) => {
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return false;
  }
  if (url.protocol !== "https:") return false;
  if (url.username || url.password) return false;
  const origins = listPublicAssetClientOrigins();
  return origins.size > 0 && origins.has(url.origin);
};

export const isSpaceLikeStickerUrl = (value: string, spaceId: string) => {
  if (!isAllowedPublicAssetDownloadUrl(value)) return false;
  const [, name] = new URL(value).pathname.split(`/${likeStickerKeyPrefix(spaceId)}`);
  return /^[0-9a-f-]{36}\.(webp|png|gif)$/.test(name ?? "");
};

export const assertPublicAssetUploadFile = (input: {
  purpose: PublicAssetPurpose;
  file: CreatePublicAssetUploadInput["file"];
}) => {
  const { file } = input;
  if (!file || typeof file !== "object") throw new PublicAssetValidationError("file is required");
  if (!Number.isSafeInteger(file.size) || file.size <= 0) throw new PublicAssetValidationError("invalid file size");

  if (input.purpose === "chat_attachment" || input.purpose === "app_source" || input.purpose === "generation_input" || input.purpose === "session_image") {
    if (file.filename != null && (typeof file.filename !== "string" || file.filename.length > 255)) {
      throw new PublicAssetValidationError("invalid filename");
    }
    normalizeUploadMimeType(input.purpose, file);
    if (file.size > UPLOAD_MAX_FILE_BYTES) {
      throw new PublicAssetValidationError(`${input.purpose.replace("_", " ")} is too large`, UPLOAD_ERROR_FILE_TOO_LARGE);
    }
    return;
  }

  if (input.purpose === "board_preview") {
    normalizeUploadMimeType(input.purpose, file);
    if (file.size > BOARD_PREVIEW_MAX_FILE_BYTES) throw new PublicAssetValidationError("board preview is too large", UPLOAD_ERROR_FILE_TOO_LARGE);
    return;
  }

  if (input.purpose === "space_like_sticker") {
    if (!LIKE_STICKER_EXTENSIONS[file.mimeType]) throw new PublicAssetValidationError("like stickers must be WebP, PNG, or GIF");
    if (file.size > LIKE_STICKER_MAX_FILE_BYTES) throw new PublicAssetValidationError("like sticker is too large", UPLOAD_ERROR_FILE_TOO_LARGE);
    return;
  }

  if (!IMAGE_MIME_TYPES.has(file.mimeType)) {
    throw new PublicAssetValidationError("avatar images must be WebP, JPEG, PNG, or GIF");
  }
  if (file.size > AVATAR_MAX_FILE_BYTES) throw new PublicAssetValidationError("avatar image is too large", UPLOAD_ERROR_FILE_TOO_LARGE);
};

/**
 * Attachments download under their name. Avatars, generation inputs and session
 * images are served inline: they render as images and providers fetch them by
 * URL; an input's extension still comes from its filename via the object key.
 */
const servesAsAttachment = (purpose: PublicAssetPurpose) =>
  purpose === "chat_attachment" || purpose === "app_source";

export const assetUploadMetadata = (purpose: PublicAssetPurpose, file: CreatePublicAssetUploadInput["file"]) => ({
  contentType: normalizeUploadMimeType(purpose, file),
  cacheControl: IMMUTABLE_PUBLIC_CACHE_CONTROL,
  contentDisposition: servesAsAttachment(purpose) ? chatAttachmentContentDisposition(file.filename) : undefined,
});

type PublicAssetPlanInput = {
  purpose: PublicAssetPurpose;
  userUuid: string;
  spaceId?: string;
  sessionId?: string;
  key?: string;
  file: CreatePublicAssetUploadInput["file"];
  endpoint?: "internal" | "public";
};

const signPutUrl = (input: PublicAssetPlanInput, objectKey: string, mimeType: string) => {
  if (input.purpose === "session_image" || input.purpose === "board_preview") {
    const storage = requirePublicAssetOssStorage();
    const signed = createPresignedPutObjectUrl(
      input.endpoint === "internal" ? { ...storage, publicEndpoint: storage.endpoint } : storage,
      objectKey,
      mimeType,
      IMMUTABLE_PUBLIC_CACHE_CONTROL,
      undefined,
      { contentLength: input.file.size },
    );
    return { ...signed, publicUrl: buildPublicAssetCdnUrl(objectKey) };
  }
  const signed = createUserUploadPutUrl({
    kind: "chat_attachment",
    objectKey,
    ...assetUploadMetadata(input.purpose, input.file),
  });
  return { ...signed, publicUrl: buildChatAttachmentPublicUrl(objectKey) };
};

const createPutPlan = (input: PublicAssetPlanInput): CreateInternalPublicAssetUploadResponse => {
  assertPublicAssetUploadFile({ purpose: input.purpose, file: input.file });
  const mimeType = normalizeUploadMimeType(input.purpose, input.file);
  const objectKey = buildPublicAssetObjectKey({
    purpose: input.purpose,
    userUuid: input.userUuid,
    spaceId: input.spaceId,
    sessionId: input.sessionId,
    mimeType,
    filename: input.file.filename,
    key: input.key,
  });
  const signed = signPutUrl(input, objectKey, mimeType);
  return {
    expiresAt: signed.expiresAt,
    asset: {
      purpose: input.purpose,
      objectKey,
      publicUrl: signed.publicUrl,
      uploadMethod: "PUT",
      uploadUrl: signed.uploadUrl,
      uploadHeaders: signed.headers,
    },
  };
};

export const createPublicAssetUploadPlan = (
  input: PublicAssetPlanInput & { uploadProtocol: PublicAssetUploadProtocol },
): CreatePublicAssetUploadResponse => createPutPlan(input);

export const createInternalPublicAssetUploadPlan = (
  input: PublicAssetPlanInput,
): CreateInternalPublicAssetUploadResponse => createPutPlan(input);

export const createBoardPreviewUpload = async (
  input: Omit<PublicAssetPlanInput, "purpose"> & { uploadProtocol: PublicAssetUploadProtocol },
): Promise<CreatePublicAssetUploadResponse | StoredPublicAssetResponse> => {
  const plan = createPutPlan({ ...input, purpose: "board_preview" });
  const { purpose, objectKey, publicUrl } = plan.asset;
  return (await publicAssetObjectExists(objectKey)) ? { stored: true, asset: { purpose, objectKey, publicUrl } } : plan;
};
