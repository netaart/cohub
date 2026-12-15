import assert from "node:assert/strict";
import { test } from "node:test";
import { CohubHttpClient } from "../src/http.js";
import { symlinkOf } from "../src/apis/space-file-reads.js";
import { HttpError, type Fetch } from "../src/transport.js";

type Answer = { status?: number; body: unknown };
type Routes = Record<string, (url: URL, init?: RequestInit) => Answer | Response>;

const meta = (path: string) => ({ path, name: path.split("/").pop(), size: 5, mimeType: "text/plain", mtimeMs: 7 });
const preparing = (path: string) => ({ ...meta(path), retryAfterMs: 250 });
const missing = { status: 404, body: { code: "path_not_found", message: "File or directory not found." } };

function setup(routes: Routes) {
  const fetch: Fetch = async (input, init) => {
    const url = new URL(String(input));
    const route = routes[`${init?.method ?? "GET"} ${url.origin === "https://api.test" ? url.pathname : url.origin}`];
    if (!route) return new Response("not found", { status: 404 });
    const answer = route(url, init);
    if (answer instanceof Response) return answer;
    return new Response(JSON.stringify(answer.body), { status: answer.status ?? 200, headers: { "content-type": "application/json" } });
  };
  const client = new CohubHttpClient({ baseUrl: "https://api.test", fetch, getAccessToken: () => "token" });
  return client.space("s").files;
}

test("a file still being prepared at the deadline throws instead of reading as missing", async () => {
  const files = setup({ "GET /api/spaces/s/fs/file": (url) => ({ status: 202, body: preparing(url.searchParams.get("path") as string) }) });

  await assert.rejects(files.get("v.mp4", { timeoutMs: 300 }), (error) => error instanceof HttpError && error.code === "file_preparing");
});

test("saving an oversized Local Space file uses the authenticated download instead of the inline viewer", async () => {
  const bytes = new Uint8Array(10 * 1024 * 1024 + 1);
  bytes[bytes.length - 1] = 255;
  const files = setup({
    "GET /api/spaces/s/fs/file": () => ({ status: 413, body: { code: "file_too_large" } }),
    "GET /api/spaces/s/fs/download": (url, init) => {
      assert.equal(url.searchParams.get("path"), "videos/a & b.mp4");
      assert.equal(new Headers(init?.headers).get("authorization"), "Bearer token");
      return new Response(bytes, { headers: { "content-type": "video/mp4" } });
    },
  });
  const saved = await files.saveSource("videos/a & b.mp4");
  assert.equal(saved.kind, "blob");
  assert.equal(saved.filename, "a & b.mp4");
  assert.deepEqual(await saved.blob.bytes(), bytes);
});

test("get exposes the stream version and expiry without downloading media bytes", async () => {
  const files = setup({
    "GET /api/spaces/s/fs/file": () => ({ body: {
      ...meta("v.mp4"), mimeType: "video/mp4", kind: "binary", encoding: "base64", content: "",
      delivery: "url", url: "https://api.test/stream", urlExpiresAt: 123456, readVersion: "v1",
    } }),
  });
  const file = await files.get("v.mp4");
  assert.equal(file?.urlExpiresAt, 123456);
  assert.equal(file?.readVersion, "v1");
});

test("get returns null only when the file is missing", async () => {
  const files = setup({
    "GET /api/spaces/s/fs/file": (url) => {
      const path = url.searchParams.get("path");
      if (path === "gone.txt") return missing;
      if (path === "link") return { body: { kind: "symlink", path, name: path, target: "elsewhere" } };
      return { status: 404, body: { message: "space not found" } };
    },
  });

  assert.equal(await files.get("gone.txt"), null);
  await assert.rejects(files.get("link"), (error) => symlinkOf(error)?.target === "elsewhere");
  await assert.rejects(files.get("other.txt"), (error) => error instanceof HttpError && error.status === 404);
});
