import {
  CONVERTIBLE_IMAGE_MIME_TYPES,
  imageMimeTypeFromPath,
  isModelImageMimeType,
  MODEL_IMAGE_MIME_TYPES,
  sniffImageMimeType,
} from "@cohub/protocol/core";

/** Read hands the model JPEG, PNG, GIF and WebP as they are, and converts BMP, TIFF and AVIF first. */
const SUPPORTED_READ_IMAGE_MIME_TYPE_LABEL = [...MODEL_IMAGE_MIME_TYPES, ...CONVERTIBLE_IMAGE_MIME_TYPES].join(", ");

export function isSupportedReadImageMimeType(mimeType: string | null | undefined): boolean {
  return isModelImageMimeType(mimeType) || (mimeType != null && CONVERTIBLE_IMAGE_MIME_TYPES.has(mimeType));
}

export function detectUnsupportedReadImageMimeType(mimeType: string | null | undefined): string | null {
  if (!mimeType?.startsWith("image/")) return null;
  return isSupportedReadImageMimeType(mimeType) ? null : mimeType;
}

export function unsupportedReadImageMimeTypeMessage(mimeType: string) {
  return `Unsupported image type: ${mimeType}. Supported image types: ${SUPPORTED_READ_IMAGE_MIME_TYPE_LABEL}.`;
}

export function detectReadImageMimeType(path: string, data?: Buffer): string | null {
  return imageMimeTypeFromPath(path) ?? (data ? sniffImageMimeType(data) : null);
}
