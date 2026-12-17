import { readFile, stat } from "node:fs/promises";
import { LIKE_STICKER_MAX_EDGE, LIKE_STICKER_MAX_FILE_BYTES, type CohubHttpClient, type PublicAssetPurpose } from "@neta-art/cohub";

const loadSharp = async () => (await import("sharp")).default;

const AVATAR_SIZE = 1024;
const AVATAR_QUALITY = 86;

type PreparedAvatar = {
  body: Buffer;
  mimeType: "image/webp" | "image/jpeg" | "image/png" | "image/gif";
  extension: "webp" | "jpg" | "png" | "gif";
};

const detectAvatarFormat = (body: Buffer): Omit<PreparedAvatar, "body"> | null => {
  if (body.subarray(0, 3).equals(Buffer.from([0xff, 0xd8, 0xff]))) {
    return { mimeType: "image/jpeg", extension: "jpg" };
  }
  if (body.subarray(0, 8).equals(Buffer.from("89504e470d0a1a0a", "hex"))) {
    return { mimeType: "image/png", extension: "png" };
  }
  if (body.subarray(0, 6).toString("ascii") === "GIF87a" || body.subarray(0, 6).toString("ascii") === "GIF89a") {
    return { mimeType: "image/gif", extension: "gif" };
  }
  if (body.subarray(0, 4).toString("ascii") === "RIFF" && body.subarray(8, 12).toString("ascii") === "WEBP") {
    return { mimeType: "image/webp", extension: "webp" };
  }
  return null;
};

export async function normalizeAvatarFile(path: string): Promise<PreparedAvatar> {
  const original = await readFile(path);
  const originalFormat = detectAvatarFormat(original);
  if (!originalFormat) throw new Error("Avatar must be a JPEG, PNG, GIF, or WebP image");
  if (originalFormat.mimeType === "image/gif") return { body: original, ...originalFormat };

  try {
    const sharp = await loadSharp();
    const body = await sharp(original)
      .rotate()
      .resize(AVATAR_SIZE, AVATAR_SIZE, { fit: "cover", position: "centre" })
      .webp({ quality: AVATAR_QUALITY })
      .toBuffer();
    return { body, mimeType: "image/webp", extension: "webp" };
  } catch {
    return { body: original, ...originalFormat };
  }
}

export async function uploadAvatarAsset(input: {
  client: CohubHttpClient;
  purpose: PublicAssetPurpose;
  path: string;
  spaceId?: string;
}) {
  const avatar = await normalizeAvatarFile(input.path);
  return input.client.publicAssets.upload({
    purpose: input.purpose,
    spaceId: input.spaceId,
    file: new Blob([new Uint8Array(avatar.body)], { type: avatar.mimeType }),
    mimeType: avatar.mimeType,
    filename: `avatar.${avatar.extension}`,
  });
}

export async function normalizeLikeStickerFile(path: string): Promise<PreparedAvatar> {
  const original = await readFile(path);
  const format = detectAvatarFormat(original);
  if (!format) throw new Error("Like sticker must be a PNG, GIF, WebP, or JPEG image");
  const sharp = await loadSharp().catch(() => null);
  let prepared: PreparedAvatar = { body: original, ...format };
  if (sharp) {
    const body = await sharp(original, { animated: true })
      .resize(LIKE_STICKER_MAX_EDGE, LIKE_STICKER_MAX_EDGE, { fit: "inside", withoutEnlargement: true })
      .webp({ quality: AVATAR_QUALITY, effort: 5 })
      .toBuffer();
    prepared = { body, mimeType: "image/webp", extension: "webp" };
  } else if (format.mimeType === "image/jpeg") {
    throw new Error("Converting a JPEG like sticker needs sharp; use a PNG, GIF, or WebP image");
  }
  if (prepared.body.byteLength > LIKE_STICKER_MAX_FILE_BYTES) {
    throw new Error(`Like sticker must be at most ${LIKE_STICKER_MAX_FILE_BYTES / 1024 / 1024} MiB after resizing`);
  }
  return prepared;
}

export async function uploadLikeStickerAsset(input: { client: CohubHttpClient; spaceId: string; path: string }) {
  const sticker = await normalizeLikeStickerFile(input.path);
  return input.client.publicAssets.upload({
    purpose: "space_like_sticker",
    spaceId: input.spaceId,
    file: new Blob([new Uint8Array(sticker.body)], { type: sticker.mimeType }),
    mimeType: sticker.mimeType,
    filename: `like-sticker.${sticker.extension}`,
  });
}

/** Same conversion the server applies: oversized or model-rejected images such as BMP become WebP. */
export async function normalizeChatImageFile(path: string) {
  const { IMAGE_MAX_INPUT_BYTES, normalizeImage } = await import("@cohub/media");
  const { size } = await stat(path);
  if (size > IMAGE_MAX_INPUT_BYTES) throw new Error(`${path} is ${size} bytes; images can be at most ${IMAGE_MAX_INPUT_BYTES} bytes`);
  const image = await normalizeImage(await readFile(path)).catch((error: unknown) => {
    const reason = error instanceof Error ? error.message : String(error);
    throw new Error(`Could not read ${path} as an image (${reason}); use JPEG, PNG, GIF, WebP, BMP, TIFF or AVIF`);
  });
  return { body: image.data, mimeType: image.mimeType, width: image.width, height: image.height };
}

export async function uploadChatImageAsset(input: {
  client: CohubHttpClient;
  spaceId?: string;
  sessionId?: string;
  path: string;
}) {
  const { body, mimeType, width, height } = await normalizeChatImageFile(input.path);
  const extension = mimeType === "image/jpeg" ? "jpg" : mimeType.slice("image/".length);
  const asset = await input.client.publicAssets.uploadChatAttachment({
    spaceId: input.spaceId,
    sessionId: input.sessionId,
    file: new Blob([new Uint8Array(body)], { type: mimeType }),
    mimeType,
    filename: `image.${extension}`,
  });
  return { ...asset, mimeType, size: body.byteLength, width, height };
}
