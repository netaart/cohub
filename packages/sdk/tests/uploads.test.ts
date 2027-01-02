import assert from "node:assert/strict";
import { test } from "node:test";
import { createHttpClient, type SpaceUploadImport } from "../src/http.js";

test("cancelling a send keeps the staged file private and reusable", async () => {
  const calls: string[] = [];
  const client = createHttpClient({
    fetch: async (url) => {
      const path = new URL(String(url)).pathname;
      if (path.endsWith("/complete")) {
        calls.push("commit");
        return Response.json({
          purpose: "chat_attachment",
          transferId: path.split("/").at(-2),
          objectKey: "asset",
          publicUrl: "https://files.example/asset",
        });
      }
      calls.push("start");
      return Response.json({
        mode: "multipart",
        partSize: 8,
        parts: [],
        requests: [{ number: 1, uploadUrl: "https://files.example/part" }],
      });
    },
    uploads: {
      put: async () => {
        calls.push("put");
        return { etag: "part" };
      },
    },
  });
  const task = client.uploads.prepareChatAttachment({ file: new Blob(["draft"]) });
  const send = new AbortController();
  const stop = task.subscribe(({ phase }) => {
    if (phase === "committing") send.abort();
  });
  await assert.rejects(client.uploads.commitAll([task], { signal: send.signal }), { name: "AbortError" });
  stop();
  assert.equal(task.getSnapshot().phase, "staged");
  assert.deepEqual(calls, ["start", "put"]);
  await Promise.all([task.commit(), task.commit()]);
  assert.deepEqual(calls, ["start", "put", "commit"]);
});

test("retry reuses an uncertain import, never a terminal failure", async () => {
  for (const [status, code, keep] of [
    [503, "upload_status_unavailable", true],
    [503, "sandbox_unsupported", false],
    [409, "upload_busy", true],
    [409, "upload_conflict", false],
    [500, "upload_import_failed", false],
  ] as const) {
    let plans = 0;
    let resumeImport: SpaceUploadImport | undefined;
    const client = createHttpClient({
      fetch: async (url, init) => {
        if (String(url).endsWith("/uploads")) {
          const { entries } = JSON.parse(String(init?.body));
          return Response.json({ uploadId: `batch${++plans}`, entries });
        }
        if (String(url).includes("/complete")) return Response.json({ phase: "queued" }, { status: 202 });
        return Response.json({ code, retryAfterSeconds: 60 }, { status });
      },
    });
    const run = () =>
      client.space("space").files.uploadEntries({
        destination: { kind: "workspace" },
        entries: [{ relativePath: "a", name: "a", size: 4, downloadUrl: "https://files.example/a" }],
        resumeImport,
        onProgress: (p) => {
          resumeImport = p.pendingImport;
        },
      });
    await assert.rejects(run(), { code });
    await assert.rejects(run(), { code });
    assert.equal(plans, keep ? 1 : 2, code);
  }
});
