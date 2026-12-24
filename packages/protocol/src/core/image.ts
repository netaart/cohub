import type { ContentBlock } from "./content.js";

export type ImageBlock = Extract<ContentBlock, { type: "image" }>;

export type PiImageContent = { type: "image"; data: string; mimeType: string };

/** Pi only models inline image bytes; remote images travel through it under this MIME type with the URL as `data`. */
export const IMAGE_URL_MIME_TYPE = "application/x-cohub-image-url";

export const IMAGE_UNAVAILABLE_TEXT = "[Image unavailable]";

export const imageUrlContent = (url: string): PiImageContent => ({ type: "image", data: url, mimeType: IMAGE_URL_MIME_TYPE });

export const isImageUrlContent = (value: unknown): value is PiImageContent => {
  if (!value || typeof value !== "object") return false;
  const record = value as Record<string, unknown>;
  return record.type === "image" && record.mimeType === IMAGE_URL_MIME_TYPE && typeof record.data === "string";
};

const DATA_URL_PATTERN = /^data:([^;,]*)((?:;[^;,]*)*);base64,/i;

export function parseBase64DataUrl(value: string): { mediaType: string | null; data: string } | null {
  const match = DATA_URL_PATTERN.exec(value.trimStart());
  if (!match) return null;
  return { mediaType: match[1]?.trim().toLowerCase() || null, data: value.trimStart().slice(match[0].length).trim() };
}

const stripDataUrlPrefix = (data: string) => parseBase64DataUrl(data)?.data ?? data.trim();

/** Image types every model provider accepts; anything else is converted or left out before a model sees it. */
export const MODEL_IMAGE_MIME_TYPES: ReadonlySet<string> = new Set(["image/jpeg", "image/png", "image/gif", "image/webp"]);

export const isModelImageMimeType = (mimeType: string | null | undefined): boolean =>
  mimeType != null && MODEL_IMAGE_MIME_TYPES.has(mimeType.split(";")[0]?.trim().toLowerCase() ?? "");

/** Raster types the server converts to WebP for models. */
export const CONVERTIBLE_IMAGE_MIME_TYPES: ReadonlySet<string> = new Set(["image/bmp", "image/tiff", "image/avif"]);

const IMAGE_EXTENSION_MIME_TYPES: Record<string, string> = {
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  png: "image/png",
  gif: "image/gif",
  webp: "image/webp",
  bmp: "image/bmp",
  dib: "image/bmp",
  tif: "image/tiff",
  tiff: "image/tiff",
  avif: "image/avif",
  heic: "image/heic",
  heif: "image/heif",
  ico: "image/x-icon",
  svg: "image/svg+xml",
  svgz: "image/svg+xml",
};

export function imageMimeTypeFromPath(path: string): string | null {
  const extension = /\.([a-z0-9]+)$/i.exec(path)?.[1]?.toLowerCase();
  return (extension && IMAGE_EXTENSION_MIME_TYPES[extension]) || null;
}

export function imageMimeTypeFromUrl(url: string): string | null {
  try {
    return imageMimeTypeFromPath(new URL(url).pathname);
  } catch {
    return null;
  }
}

/** Whether a URL names an image file of a type no model accepts, judged by its path extension. */
export function isNonModelImageUrl(url: string): boolean {
  const mimeType = imageMimeTypeFromUrl(url);
  return mimeType !== null && !isModelImageMimeType(mimeType);
}

const ascii = (b: Uint8Array, offset: number, text: string) =>
  [...text].every((char, index) => b[offset + index] === char.charCodeAt(0));

const BMP_DIB_HEADER_SIZES = new Set([12, 16, 40, 52, 56, 64, 108, 124]);

const uint32le = (b: Uint8Array, offset: number) =>
  ((b[offset] ?? 0) | ((b[offset + 1] ?? 0) << 8) | ((b[offset + 2] ?? 0) << 16) | ((b[offset + 3] ?? 0) << 24)) >>> 0;

const IMAGE_SIGNATURES: Array<[string, (bytes: Uint8Array) => boolean]> = [
  ["image/png", (b) => b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47],
  ["image/jpeg", (b) => b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff],
  ["image/gif", (b) => b[0] === 0x47 && b[1] === 0x49 && b[2] === 0x46],
  ["image/webp", (b) => b[0] === 0x52 && b[1] === 0x49 && b[2] === 0x46 && b[3] === 0x46 && b[8] === 0x57 && b[9] === 0x45 && b[10] === 0x42 && b[11] === 0x50],
  ["image/bmp", (b) => b.length >= 18 && ascii(b, 0, "BM") && BMP_DIB_HEADER_SIZES.has(uint32le(b, 14))],
  ["image/tiff", (b) => ascii(b, 0, "II*\0") || ascii(b, 0, "MM\0*")],
  ["image/avif", (b) => ascii(b, 4, "ftypavif") || ascii(b, 4, "ftypavis")],
  ["image/heic", (b) => ascii(b, 4, "ftypheic") || ascii(b, 4, "ftypheix") || ascii(b, 4, "ftyphevc") || ascii(b, 4, "ftyphevx")],
];

export function sniffImageMimeType(bytes: Uint8Array): string | null {
  return IMAGE_SIGNATURES.find(([, matches]) => matches(bytes))?.[0] ?? null;
}

export function sniffBase64ImageMimeType(data: string): string | null {
  try {
    return sniffImageMimeType(Uint8Array.from(atob(stripDataUrlPrefix(data).slice(0, 24)), (char) => char.charCodeAt(0)));
  } catch {
    return null;
  }
}

export function imageBlockToPi(block: ImageBlock): PiImageContent | null {
  if (block.source.type === "url") {
    const url = block.source.url.trim();
    return url ? imageUrlContent(url) : null;
  }
  const data = stripDataUrlPrefix(block.source.data);
  if (!data) return null;
  const mimeType = block.source.media_type && block.source.media_type !== "application/octet-stream"
    ? block.source.media_type
    : sniffBase64ImageMimeType(data) ?? "application/octet-stream";
  return { type: "image", data, mimeType };
}
