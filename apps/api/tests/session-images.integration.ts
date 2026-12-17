import assert from "node:assert/strict";
import { mock, test } from "node:test";
import type { ContentBlock } from "@cohub/protocol/core";

const HOST = "https://public.cohub.test/";

function bmp24(width: number, height: number) {
  const stride = Math.ceil((width * 3) / 4) * 4;
  const header = Buffer.alloc(54);
  header.write("BM", 0, "ascii");
  header.writeUInt32LE(54 + stride * height, 2);
  header.writeUInt32LE(54, 10);
  header.writeUInt32LE(40, 14);
  header.writeInt32LE(width, 18);
  header.writeInt32LE(height, 22);
  header.writeUInt16LE(1, 26);
  header.writeUInt16LE(24, 28);
  return Buffer.concat([header, Buffer.alloc(stride * height, 0x40)]);
}

const fetched: string[] = [];
const uploads: Array<{ mimeType: string; url: string }> = [];

mock.module("@cohub/infra/safe-fetch", { namedExports: {
  fetchRemoteImage: async ({ url }: { url: string }) => {
    fetched.push(url);
    return { data: bmp24(8, 8), mimeType: "image/bmp" };
  },
} });
mock.module("../src/public-asset-storage.js", { namedExports: {
  isAllowedPublicAssetDownloadUrl: (url: string) => url.startsWith(HOST),
  createInternalPublicAssetUploadPlan: ({ file }: { file: { mimeType: string } }) => {
    const url = `${HOST}sessions/${uploads.length}.webp`;
    uploads.push({ mimeType: file.mimeType, url });
    return { asset: { uploadUrl: `${url}?upload`, uploadHeaders: {}, publicUrl: url } };
  },
} });
globalThis.fetch = (async () => new Response(null, { status: 200 })) as typeof fetch;

const { hostPromptImages } = await import("../src/session-images.js");

test("a BMP a client uploaded as is becomes a hosted WebP that keeps the upload as its original", async () => {
  const bmpUrl = `${HOST}chat/ab12.bmp`;
  const webpUrl = `${HOST}chat/cd34.webp`;
  const svg: ContentBlock = { type: "image", source: { type: "url", url: `${HOST}chat/ef56.svg` }, _meta: { mediaType: "image/svg+xml" } };
  const [converted, untouched, vector] = await hostPromptImages([
    { type: "image", source: { type: "url", url: bmpUrl }, _meta: { filename: "scan.bmp", mediaType: "image/bmp", objectKey: "chat/ab12.bmp" } },
    { type: "image", source: { type: "url", url: webpUrl }, _meta: { mediaType: "image/webp" } },
    svg,
  ], { userUuid: "user-1", spaceId: "space-1" }) as [Extract<ContentBlock, { type: "image" }>, ContentBlock, ContentBlock];
  assert.equal(vector, svg);

  assert.deepEqual(fetched, [bmpUrl]);
  assert.deepEqual(uploads.map((upload) => upload.mimeType), ["image/webp"]);
  assert.deepEqual(converted.source, { type: "url", url: uploads[0]!.url });
  assert.equal(converted._meta?.mediaType, "image/webp");
  assert.equal(converted._meta?.filename, "scan.bmp");
  assert.equal(converted._meta?.objectKey, undefined);
  assert.deepEqual(converted._meta?.original, { url: bmpUrl, mediaType: "image/bmp", size: bmp24(8, 8).byteLength });
  assert.deepEqual(untouched, { type: "image", source: { type: "url", url: webpUrl }, _meta: { mediaType: "image/webp" } });
});
