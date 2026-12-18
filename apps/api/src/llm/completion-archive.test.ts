import assert from "node:assert/strict";
import { test } from "node:test";
import { encodeCompletionArchive } from "./completion-archive.js";

test("completion archive preserves JSON bytes, including repeated images and trailing newline", () => {
  const image = { type: "image", source: { type: "base64", data: "aGVsbG8=".repeat(8192) } };
  const record = {
    request: { messages: [{ role: "user", content: [{ type: "text", text: '中文🌍\n"\\\ud800' }, image, image] }] },
    response: { usage: undefined, cost: 1.23e-7, metadata: [null, undefined, true, 42] },
  };
  assert.deepEqual(encodeCompletionArchive(record), Buffer.from(`${JSON.stringify(record)}\n`));
  const largeInteger = { ...record, maxTokens: 1e21 };
  assert.deepEqual(encodeCompletionArchive(largeInteger), Buffer.from(`${JSON.stringify(largeInteger)}\n`));
});
