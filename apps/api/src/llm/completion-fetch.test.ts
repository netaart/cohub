import assert from "node:assert/strict";
import { test } from "node:test";
import { completionFetch } from "./completion-fetch.js";

test("large JSON remains replayable across a UTF-16 surrogate boundary", async (t) => {
  const json = JSON.stringify(["x".repeat(65533) + "🌍中文", "a".repeat(1024 * 1024)]);
  t.mock.method(globalThis, "fetch", async (url: string, init: RequestInit) => {
    assert.ok(init.body instanceof Blob);
    assert.equal(init.body.size, Buffer.byteLength(json));
    for (let attempt = 0; attempt < 2; attempt++) {
      const request = new Request(url, init);
      assert.equal(await request.text(), json);
    }
    return new Response();
  });
  await completionFetch("https://upstream.test", {
    method: "POST",
    body: json,
    headers: { "Content-Type": "application/json; charset=utf-8" },
  });
});
