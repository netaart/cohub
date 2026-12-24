import assert from "node:assert/strict";
import { mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import type { CohubHttpClient } from "@neta-art/cohub";
import sharp from "sharp";
import { uploadChatImageAsset } from "../src/avatar.js";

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
  return Buffer.concat([header, Buffer.alloc(stride * height, 0x60)]);
}

async function upload(name: string, data: Buffer) {
  const dir = await mkdtemp(join(tmpdir(), "cohub-chat-image-"));
  const path = join(dir, name);
  await writeFile(path, data);
  const sent: Array<{ mimeType: string; filename?: string; type: string }> = [];
  const client = {
    publicAssets: {
      uploadChatAttachment: async (input: { file: Blob; mimeType: string; filename?: string }) => {
        sent.push({ mimeType: input.mimeType, filename: input.filename, type: input.file.type });
        return { purpose: "chat_attachment", objectKey: "k", publicUrl: "https://public.example/k" };
      },
    },
  } as unknown as CohubHttpClient;
  return { asset: await uploadChatImageAsset({ client, path }), sent };
}

test("--image uploads a BMP as WebP and a GIF as it is", async () => {
  const bmp = await upload("scan.bmp", bmp24(32, 16));
  assert.deepEqual(bmp.sent, [{ mimeType: "image/webp", filename: "image.webp", type: "image/webp" }]);
  assert.deepEqual([bmp.asset.mimeType, bmp.asset.width, bmp.asset.height], ["image/webp", 32, 16]);

  const gif = await upload("dot.gif", await sharp({ create: { width: 8, height: 8, channels: 3, background: "#fff" } }).gif().toBuffer());
  assert.deepEqual(gif.sent, [{ mimeType: "image/gif", filename: "image.gif", type: "image/gif" }]);
});

test("--image names the file and the accepted types when it is not an image", async () => {
  await assert.rejects(upload("notes.bmp", Buffer.from("not an image at all")), /notes\.bmp as an image .*BMP, TIFF or AVIF/);
});
