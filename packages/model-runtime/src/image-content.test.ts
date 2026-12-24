import assert from "node:assert/strict";
import { test } from "node:test";
import { imageUrlContent, isNonModelImageUrl } from "@cohub/protocol/core";
import type { Api, Model, ProviderStreams, TranscriptContext } from "@earendil-works/pi-ai";
import { prepareImageInputs, withImageInputs } from "./image-content.js";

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
  return Buffer.concat([header, Buffer.alloc(stride * height, 0x80)]);
}

const userContext = (...content: unknown[]) =>
  ({ messages: [{ role: "user", content, timestamp: 0 }] }) as unknown as TranscriptContext;

const contentOf = (context: TranscriptContext) => (context.messages[0] as unknown as { content: Array<Record<string, unknown>> }).content;

test("a fetched BMP reaches the model as WebP, and an undecodable image as a note", async () => {
  const images: Record<string, { data: Buffer; mimeType: string }> = {
    "https://files.example/a.bmp": { data: bmp24(4, 4), mimeType: "image/bmp" },
    "https://files.example/b.heic": { data: Buffer.from("not really an image"), mimeType: "image/heic" },
  };
  const context = await prepareImageInputs(userContext(imageUrlContent("https://files.example/a.bmp"), imageUrlContent("https://files.example/b.heic")), {
    fetchImage: async ({ url }) => ({ data: Buffer.from(images[url]!.data), mimeType: images[url]!.mimeType }),
  });
  const [converted, note] = contentOf(context);
  assert.equal(converted?.type, "image");
  assert.equal(converted?.mimeType, "image/webp");
  assert.deepEqual(note, { type: "text", text: "[Image unavailable: image/heic is not supported]" });
});

test("for a model that fetches URLs itself, only URLs naming a type it rejects are inlined", async () => {
  const context = await prepareImageInputs(userContext(imageUrlContent("https://files.example/d.bmp"), imageUrlContent("https://files.example/e.png")), {
    inlineUrl: isNonModelImageUrl,
    fetchImage: async () => ({ data: Buffer.from(bmp24(4, 4)), mimeType: "image/bmp" }),
  });
  const [converted, url] = contentOf(context);
  assert.equal(converted?.mimeType, "image/webp");
  assert.deepEqual(url, imageUrlContent("https://files.example/e.png"));
});

test("a BMP already inline in history is converted before a URL-capable model sees it, and URLs stay URLs", async () => {
  let sent: TranscriptContext | undefined;
  const streams = withImageInputs({
    stream: (_model: Model<Api>, context: TranscriptContext) => {
      sent = context;
      return (async function* () {})();
    },
    streamSimple: () => { throw new Error("unused"); },
  } as unknown as ProviderStreams);
  const model = { id: "claude", api: "anthropic-messages", provider: "cohub" } as Model<Api>;
  const bmp = { type: "image", data: bmp24(4, 4).toString("base64"), mimeType: "image/bmp" };
  streams.stream(model, userContext(bmp, imageUrlContent("https://files.example/c.png")), { originalImageUrls: true } as never);

  for (let attempt = 0; !sent && attempt < 100; attempt += 1) await new Promise((resolve) => setTimeout(resolve, 10));
  const [converted, url] = contentOf(sent!);
  assert.equal(converted?.mimeType, "image/webp");
  assert.deepEqual(url, imageUrlContent("https://files.example/c.png"));
});
