import assert from "node:assert/strict";
import { test } from "node:test";
import {
  isDecorativeNewChatBackground,
  parseSpaceConfig,
} from "./src/space-config.js";

function background(value: unknown) {
  const config = parseSpaceConfig(
    JSON.stringify({ version: 1, ui: { newChat: { background: value } } }),
  );
  const parsed = config?.ui?.newChat?.background;
  assert.ok(parsed, "expected the background to parse");
  return parsed;
}

test("only image and video New Chat backgrounds are decoration; html stays exposed", () => {
  for (const [value, decorative] of [
    [{ type: "image", url: "https://example.com/bg.png" }, true],
    [{ type: "video", url: "https://example.com/bg.mp4" }, true],
    [{ type: "html", url: "onboarding/index.html" }, false],
    [{ type: "html", url: "https://example.com/board.html" }, false],
    [{ type: "canvas", url: "onboarding/index.html" }, false],
  ] as const) {
    assert.equal(isDecorativeNewChatBackground(background(value)), decorative, JSON.stringify(value));
  }
  assert.deepEqual(background({ type: "html", url: "onboarding/index.html" }).source, {
    kind: "space",
    path: "onboarding/index.html",
  });
});
