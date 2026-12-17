import { createHash } from "node:crypto";
import { sniffImageMimeType } from "@cohub/protocol/core";
import { decode as decodeBmp } from "bmp-ts";
import sharp, { type Sharp, type SharpOptions } from "sharp";

export const IMAGE_MAX_EDGE = 1984;
export const IMAGE_MAX_INPUT_BYTES = 32 * 1024 * 1024;
export const IMAGE_MAX_OUTPUT_BYTES = 4 * 1024 * 1024;
const IMAGE_MAX_INPUT_PIXELS = 64_000_000;

type ImageSource = { open: (options?: SharpOptions) => Sharp; mimeType: string | null };

function bmpDimensions(data: Buffer) {
  return data.readUInt32LE(14) === 12
    ? { width: data.readUInt16LE(18), height: data.readUInt16LE(20) }
    : { width: Math.abs(data.readInt32LE(18)), height: Math.abs(data.readInt32LE(22)) };
}

/**
 * The decode is synchronous and allocates 4 bytes per pixel, and a small RLE or 1-bit file can claim many pixels,
 * so BMPs get a lower cap. Any 24- or 32-bit BMP within the input byte limit fits under it.
 */
const BMP_MAX_PIXELS = 4096 * 4096;

/** sharp has no BMP decoder, so BMP pixels are decoded here and handed to sharp raw. */
function bmpSource(data: Buffer): ImageSource {
  const { width, height } = bmpDimensions(data);
  if (!width || !height || width * height > BMP_MAX_PIXELS) {
    throw new Error(`BMP dimensions ${width}x${height} exceed ${BMP_MAX_PIXELS} pixels`);
  }
  const bmp = decodeBmp(data, { toRGBA: true });
  let translucent = false;
  let visible = false;
  if (bmp.bitPP === 32) {
    for (let index = 3; index < bmp.data.length; index += 4) {
      const alpha = bmp.data[index];
      if (alpha !== 0) visible = true;
      if (alpha !== 255) translucent = true;
      if (visible && translucent) break;
    }
  }
  // Only 32-bit BMPs carry alpha, and many of them leave it zeroed.
  const opaque = !(visible && translucent);
  const raw = { width: bmp.width, height: bmp.height, channels: 4 } as const;
  return {
    open: () => {
      const image = sharp(bmp.data, { raw, limitInputPixels: IMAGE_MAX_INPUT_PIXELS });
      return opaque ? image.removeAlpha() : image;
    },
    mimeType: "image/bmp",
  };
}

function imageSource(data: Buffer): ImageSource {
  const mimeType = sniffImageMimeType(data);
  if (mimeType === "image/bmp") return bmpSource(data);
  return { open: (options) => sharp(data, { limitInputPixels: IMAGE_MAX_INPUT_PIXELS, ...options }), mimeType };
}

export async function normalizeJevImage(data: Buffer): Promise<{ data: Buffer; mimeType: string }> {
  if (!data.length || data.length > IMAGE_MAX_INPUT_BYTES) throw new Error("Invalid image size");
  const image = imageSource(data).open();
  const meta = await image.metadata();
  if (!meta.width || !meta.height || (meta.pages ?? 1) > 1) throw new Error("Jev requires a still image");
  const scale = Math.min(1, 1568 / Math.max(meta.width, meta.height));
  const width = Math.round(meta.width * scale);
  const height = Math.round(meta.height * scale);
  if (Math.min(width, height) < 256 || width * height < 78_400) {
    throw new Error("Jev requires at least 256 pixels per side and 78400 pixels total after resizing");
  }
  if (scale === 1 && (meta.orientation ?? 1) === 1 && data.length <= 16 * 1024 * 1024 && (meta.format === "jpeg" || meta.format === "png")) {
    return { data, mimeType: `image/${meta.format}` };
  }
  const fitted = image.rotate().resize(1568, 1568, { fit: "inside", withoutEnlargement: true });
  return meta.hasAlpha
    ? { data: await fitted.png().toBuffer(), mimeType: "image/png" }
    : { data: await fitted.jpeg({ quality: 90 }).toBuffer(), mimeType: "image/jpeg" };
}

export type ImageProfile = { maxEdge: number; quality: number };

export const STORED_IMAGE: ImageProfile = { maxEdge: IMAGE_MAX_EDGE, quality: 86 };

const FALLBACK_EDGES = [1600, 1280, 1024];
const QUALITY_STEP = 8;

const encodeAttempts = ({ maxEdge, quality }: ImageProfile) =>
  [maxEdge, ...FALLBACK_EDGES.filter((edge) => edge < maxEdge)].flatMap((edge, index) =>
    [0, 1].map((step) => ({ edge, quality: quality - QUALITY_STEP * (index + step) })));

const PASSTHROUGH_FORMATS: Record<string, string> = {
  jpeg: "image/jpeg",
  png: "image/png",
  webp: "image/webp",
  gif: "image/gif",
};

const KEPT_FORMATS = new Set(["webp", "gif"]);

export type NormalizedImage = {
  data: Buffer;
  mimeType: string;
  changed: boolean;
  width: number | null;
  height: number | null;
  original: {
    mimeType: string | null;
    size: number;
    width: number | null;
    height: number | null;
    sha256: string;
  };
};

export async function normalizeImage(data: Buffer, mimeType?: string | null, profile: ImageProfile = STORED_IMAGE): Promise<NormalizedImage> {
  if (data.byteLength === 0) throw new Error("Image is empty");
  if (data.byteLength > IMAGE_MAX_INPUT_BYTES) throw new Error(`Image exceeds ${IMAGE_MAX_INPUT_BYTES} bytes`);

  const source = imageSource(data);
  const open = () => source.open({ animated: false });
  const metadata = await open().metadata();
  const passthroughMimeType = metadata.format ? PASSTHROUGH_FORMATS[metadata.format] : undefined;
  const original = {
    mimeType: passthroughMimeType ?? source.mimeType ?? (metadata.format ? `image/${metadata.format}` : mimeType ?? null),
    size: data.byteLength,
    width: metadata.width ?? null,
    height: metadata.height ?? null,
    sha256: createHash("sha256").update(data).digest("hex"),
  };

  const upright = !metadata.orientation || metadata.orientation === 1;
  // A camera JPEG's EXIF can carry GPS; re-encoding drops it from the converted image (a kept original still
  // has it). Other formats keep their bytes so animations and lossless screenshots survive.
  const bare = metadata.format !== "jpeg" || !metadata.exif;
  const fits = (metadata.width ?? Infinity) <= profile.maxEdge && (metadata.height ?? Infinity) <= profile.maxEdge;
  const passthrough: NormalizedImage | null = passthroughMimeType && upright && bare && fits && data.byteLength <= IMAGE_MAX_OUTPUT_BYTES
    ? { data, mimeType: passthroughMimeType, changed: false, width: original.width, height: original.height, original }
    : null;
  if (passthrough && KEPT_FORMATS.has(metadata.format)) return passthrough;

  for (const attempt of encodeAttempts(profile)) {
    const output = await open()
      .rotate()
      .resize(attempt.edge, attempt.edge, { fit: "inside", withoutEnlargement: true })
      .webp({ quality: attempt.quality })
      .toBuffer({ resolveWithObject: true });
    if (passthrough && output.data.byteLength >= data.byteLength) return passthrough;
    if (output.data.byteLength <= IMAGE_MAX_OUTPUT_BYTES) {
      return { data: output.data, mimeType: "image/webp", changed: true, width: output.info.width, height: output.info.height, original };
    }
  }
  throw new Error(`Image does not fit ${IMAGE_MAX_OUTPUT_BYTES} bytes after compression`);
}
