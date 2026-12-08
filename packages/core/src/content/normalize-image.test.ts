import assert from "node:assert/strict";
import { test } from "node:test";
import { imageBlockToPi } from "@cohub/protocol/core";
import { normalizeContentBlockStrict } from "./normalize.js";

const png = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAAAAAA6fptVAAAACklEQVQI12OoAwAAgAB/zkuMpAAAAABJRU5ErkJggg==";

test("PNG bytes take precedence over a stale WebP label on ingest and replay", () => {
  const image = { type: "image", source: { type: "base64", data: png, media_type: "image/webp" } } as const;
  assert.deepEqual(imageBlockToPi(image), { type: "image", data: png, mimeType: "image/png" });
  assert.deepEqual(normalizeContentBlockStrict({ type: "input_image", image_url: `data:image/webp;base64,${png}` }), {
    type: "image", source: { type: "base64", data: png, media_type: "image/png" },
  });
});
