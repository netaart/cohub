import assert from "node:assert/strict";
import { test } from "node:test";
import sharp from "sharp";
import { normalizeImage } from "./image.js";

type Rgba = [number, number, number, number];

/** 32-bit images get a BITMAPV3INFOHEADER with an alpha mask; the plain header marks that byte unused. */
function bmp(width: number, height: number, bitsPerPixel: 24 | 32, pixel: (x: number, y: number) => Rgba) {
  const bytesPerPixel = bitsPerPixel / 8;
  const stride = Math.ceil((width * bytesPerPixel) / 4) * 4;
  const dibSize = bitsPerPixel === 32 ? 56 : 40;
  const header = Buffer.alloc(14 + dibSize);
  header.write("BM", 0, "ascii");
  header.writeUInt32LE(header.length + stride * height, 2);
  header.writeUInt32LE(header.length, 10);
  header.writeUInt32LE(dibSize, 14);
  header.writeInt32LE(width, 18);
  header.writeInt32LE(height, 22);
  header.writeUInt16LE(1, 26);
  header.writeUInt16LE(bitsPerPixel, 28);
  if (bitsPerPixel === 32) {
    header.writeUInt32LE(3, 30);
    for (const [index, mask] of [0x00ff0000, 0x0000ff00, 0x000000ff, 0xff000000].entries()) header.writeUInt32LE(mask, 54 + index * 4);
  }
  const pixels = Buffer.alloc(stride * height);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const [r, g, b, a] = pixel(x, height - 1 - y);
      pixels.set(bitsPerPixel === 32 ? [b, g, r, a] : [b, g, r], y * stride + x * bytesPerPixel);
    }
  }
  return Buffer.concat([header, pixels]);
}

async function decoded(data: Buffer) {
  const { data: pixels, info } = await sharp(data).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  return { info, at: (x: number, y: number) => [...pixels.subarray((y * info.width + x) * 4, (y * info.width + x) * 4 + 4)] };
}

const near = (actual: number[], expected: number[]) =>
  assert.ok(actual.every((value, index) => Math.abs(value - expected[index]!) <= 12), `${actual} ≉ ${expected}`);

test("a 24-bit BMP becomes an opaque WebP with its colors", async () => {
  const image = await normalizeImage(bmp(64, 32, 24, (x) => (x < 32 ? [220, 30, 30, 0] : [30, 30, 220, 0])), "image/bmp");
  assert.equal(image.mimeType, "image/webp");
  assert.equal(image.changed, true);
  assert.deepEqual([image.width, image.height], [64, 32]);
  assert.equal(image.original.mimeType, "image/bmp");
  const output = await decoded(image.data);
  assert.equal(output.info.width, 64);
  near(output.at(8, 16), [220, 30, 30, 255]);
  near(output.at(56, 16), [30, 30, 220, 255]);
});

test("a 32-bit BMP with zeroed alpha stays opaque, and real alpha is kept", async () => {
  const unused = await decoded((await normalizeImage(bmp(32, 32, 32, () => [10, 200, 10, 0]))).data);
  near(unused.at(16, 16), [10, 200, 10, 255]);

  const translucent = await decoded((await normalizeImage(bmp(32, 32, 32, (x) => [10, 200, 10, x < 16 ? 255 : 0]))).data);
  assert.equal(translucent.at(4, 16)[3], 255);
  assert.equal(translucent.at(28, 16)[3], 0);
});

test("TIFF and AVIF become WebP", async () => {
  const solid = () => sharp({ create: { width: 40, height: 20, channels: 3, background: "#3366cc" } });
  for (const [mimeType, data] of [["image/tiff", await solid().tiff().toBuffer()], ["image/avif", await solid().avif().toBuffer()]] as const) {
    const image = await normalizeImage(data, mimeType);
    assert.equal(image.mimeType, "image/webp");
    assert.equal(image.original.mimeType, mimeType);
  }
});

test("a small JPEG carrying EXIF is re-encoded without it; other formats keep their bytes", async () => {
  const solid = () => sharp({ create: { width: 16, height: 16, channels: 3, background: "#808080" } });
  const exif = { IFD0: { Make: "Phone", Copyright: "owner" } };
  const jpeg = await solid().jpeg().withExif(exif).toBuffer();
  assert.ok((await sharp(jpeg).metadata()).exif);
  const image = await normalizeImage(jpeg, "image/jpeg");
  assert.equal(image.changed, true);
  assert.equal((await sharp(image.data).metadata()).exif, undefined);

  const webp = await solid().webp().withExif(exif).toBuffer();
  assert.ok((await sharp(webp).metadata()).exif);
  assert.equal((await normalizeImage(webp, "image/webp")).data, webp);
});

test("a BMP header claiming too many pixels is refused before decoding", async () => {
  const header = bmp(1, 1, 24, () => [0, 0, 0, 0]);
  header.writeInt32LE(50_000, 18);
  header.writeInt32LE(50_000, 22);
  await assert.rejects(normalizeImage(header, "image/bmp"), /exceed/);
});
