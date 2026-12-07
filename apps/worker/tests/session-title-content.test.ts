import assert from "node:assert/strict";
import { test } from "node:test";
import type { ContentBlock } from "@cohub/protocol/core";
import {
  buildSessionTitleContent,
  unwrapGenerationRequest,
} from "../src/session-title-content.js";

const image: ContentBlock = {
  type: "image",
  source: { type: "url", url: "https://example.com/image.png" },
};

test("keeps images for a multimodal title model and leaves them out of text-only input", () => {
  const result = buildSessionTitleContent([
    { type: "text", text: "Identify this interface" },
    image,
  ], true);

  assert.equal(result.hasImages, true);
  assert.equal(result.parts.length, 2);
  assert.equal(result.parts[0]?.type, "text");
  assert.equal(result.parts[1]?.type, "image");

  const textOnly = buildSessionTitleContent([image], false);
  assert.equal(textOnly.hasImages, true);
  assert.deepEqual(textOnly.parts, []);
});

test("unwraps generation request content before title generation", () => {
  const nested = [{ type: "text", text: "Create a product mockup" }, image] satisfies ContentBlock[];
  const content: ContentBlock[] = [{
    type: "text",
    text: JSON.stringify({ type: "generation.request", content: nested }),
  }];

  assert.deepEqual(unwrapGenerationRequest(content), nested);
});
