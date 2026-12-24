import assert from "node:assert/strict";
import { test } from "node:test";
import { CohubHttpClient } from "../src/http.js";
import type { Fetch } from "../src/transport.js";

function jsonResponse(body: unknown = {}) {
  return new Response(JSON.stringify(body), {
    status: 200,
    headers: { "Content-Type": "application/json" },
  });
}

test("space file and board mutations forward client mutation ids", async () => {
  const requests: Array<{ url: string; init?: RequestInit }> = [];
  const fetch: Fetch = async (input, init) => {
    requests.push({ url: String(input), init });
    return jsonResponse();
  };
  const space = new CohubHttpClient({ baseUrl: "https://api.example.test", fetch }).space("space-1");
  const files = space.files;

  await files.createDir("docs", "mutation-dir");
  await files.delete("docs", true, "mutation-delete");
  await files.move({ fromPath: "a.txt", toPath: "b.txt", mutationId: "mutation-move" });

  assert.deepEqual(JSON.parse(String(requests[0]?.init?.body)), {
    path: "docs",
    mutationId: "mutation-dir",
  });

  const deleteUrl = new URL(requests[1]?.url ?? "");
  assert.equal(deleteUrl.pathname, "/api/spaces/space-1/fs/node");
  assert.equal(deleteUrl.searchParams.get("path"), "docs");
  assert.equal(deleteUrl.searchParams.get("recursive"), "true");
  assert.equal(deleteUrl.searchParams.get("mutationId"), "mutation-delete");

  assert.deepEqual(JSON.parse(String(requests[2]?.init?.body)), {
    fromPath: "a.txt",
    toPath: "b.txt",
    mutationId: "mutation-move",
  });

  await space.boards.create({ path: "plan.board", mutationId: "mutation-board" });
  assert.deepEqual(JSON.parse(String(requests[3]?.init?.body)), {
    path: "plan.board",
    mutationId: "mutation-board",
  });
});

test("space files resolve preview and playback URLs with distinct delivery rules", async () => {
  const responses = [
    {
      path: "image.png",
      name: "image.png",
      size: 3,
      mimeType: "image/png",
      mtimeMs: 1,
      kind: "binary",
      encoding: "base64",
      content: "YWJj",
      delivery: "inline",
    },
    {
      path: "video.mp4",
      name: "video.mp4",
      size: 100,
      mimeType: "video/mp4",
      mtimeMs: 2,
      kind: "binary",
      encoding: "base64",
      content: "",
      delivery: "url",
      url: "https://cdn.example/video.mp4",
    },
    {
      path: "audio.mp3",
      name: "audio.mp3",
      size: 3,
      mimeType: "audio/mpeg",
      mtimeMs: 3,
      kind: "binary",
      encoding: "base64",
      content: "YWJj",
      delivery: "inline",
    },
  ];
  const fetch: Fetch = async () => jsonResponse(responses.shift());
  const files = new CohubHttpClient({ baseUrl: "https://api.example.test", fetch })
    .space("space-1")
    .files;

  assert.equal(
    (await files.resolve("image.png", { purpose: "preview" }))?.url,
    "data:image/png;base64,YWJj",
  );
  assert.equal(
    (await files.resolve("video.mp4", { purpose: "playback" }))?.url,
    "https://cdn.example/video.mp4",
  );
  assert.equal(await files.resolve("audio.mp3", { purpose: "playback" }), null);
});

test("space file URL resolution respects a zero preparation timeout", async () => {
  const video = { path: "video.mp4", name: "video.mp4", size: 100, mimeType: "video/mp4", mtimeMs: 1 };
  let reads = 0;
  const fetch: Fetch = async () =>
    jsonResponse(reads++ === 0
      ? { ...video, retryAfterMs: 2_000 }
      : { ...video, kind: "binary", encoding: "base64", content: "", delivery: "url", url: "https://cdn.example/video.mp4" });
  const files = new CohubHttpClient({ baseUrl: "https://api.example.test", fetch })
    .space("space-1")
    .files;

  assert.equal(await files.resolve("video.mp4", { timeoutMs: 0 }), null);
});

test("space file URL resolution stops waiting for a stuck request at its deadline", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  let requestSignal: AbortSignal | null = null;
  const fetch: Fetch = async (_input, init) => {
    requestSignal = init?.signal as AbortSignal;
    return await new Promise<Response>((_resolve, reject) => {
      requestSignal?.addEventListener(
        "abort",
        () => reject(requestSignal?.reason),
        { once: true },
      );
    });
  };
  const files = new CohubHttpClient({ baseUrl: "https://api.example.test", fetch })
    .space("space-1")
    .files;

  const resolved = files.resolve("video.mp4", { timeoutMs: 5 });
  await new Promise((resolve) => setImmediate(resolve));
  t.mock.timers.tick(0);
  await Promise.resolve();
  t.mock.timers.tick(5);
  assert.equal(await resolved, null);
  assert.equal(requestSignal?.aborted, false, "other callers may still share the request");
  t.mock.timers.tick(30_000);
  assert.equal(requestSignal?.aborted, true, "a stalled shared request is abandoned");
});

test("space file reads revalidate a cached body by ETag", async () => {
  const file = {
    path: "manifest.json",
    name: "manifest.json",
    size: 2,
    mimeType: "application/json",
    mtimeMs: 1,
    kind: "text",
    encoding: "utf-8",
    content: "{}",
    delivery: "inline",
  };
  const sentTags: Array<string | null> = [];
  const fetch: Fetch = async (_input, init) => {
    const ifNoneMatch = new Headers(init?.headers).get("If-None-Match");
    sentTags.push(ifNoneMatch);
    if (ifNoneMatch === '"v1"') return new Response(null, { status: 304, headers: { ETag: '"v1"' } });
    return new Response(JSON.stringify(file), {
      status: 200,
      headers: { "Content-Type": "application/json", ETag: '"v1"' },
    });
  };
  const files = new CohubHttpClient({ baseUrl: "https://api.example.test", fetch })
    .space("space-revalidate")
    .files;

  const first = await files.read("manifest.json");
  const second = await files.read("manifest.json");

  assert.deepEqual(sentTags, [null, '"v1"']);
  assert.deepEqual(first, file);
  assert.deepEqual(second, file);
  assert.notEqual(first, second);
});

const directoryChanged = () =>
  new Response(JSON.stringify({ code: "directory_changed", message: "Directory changed. Restart the listing." }), {
    status: 409,
    headers: { "Content-Type": "application/json" },
  });

const entry = (name: string) => ({ name, path: `world/${name}`, type: "file", size: 1, mimeType: null, mtimeMs: 1 });

test("space file listing restarts from the first page when the directory changes", async () => {
  const cursors: Array<string | null> = [];
  let conflicts = 1;
  const fetch: Fetch = async (input) => {
    const cursor = new URL(String(input)).searchParams.get("cursor");
    cursors.push(cursor);
    if (!cursor) return jsonResponse({ path: "world", entries: [entry("a.md")], nextCursor: "c1", truncated: false });
    if (conflicts-- > 0) return directoryChanged();
    return jsonResponse({ path: "world", entries: [entry("b.md")], nextCursor: null, truncated: false });
  };
  const files = new CohubHttpClient({ baseUrl: "https://api.example.test", fetch }).space("space-1").files;

  const listing = await files.list("world");

  assert.deepEqual(cursors, [null, "c1", null, "c1"]);
  assert.deepEqual(listing.entries.map((item) => item.name), ["a.md", "b.md"]);
});
