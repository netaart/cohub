import assert from "node:assert/strict";
import { test } from "node:test";
import { createHttpClient, UploadError, type UploadCheckpoint, type UploadPut, type UploadTask } from "../src/http.js";

function fixture(options: { put?: (request: UploadPut) => Promise<void>; concurrency?: number; idleTimeoutMs?: number } = {}) {
  const requests: string[] = [];
  const stored = new Map<string, Map<number, string>>();
  const commits = new Map<string, unknown>();
  let loseResponse = false;
  const signed = (id: string, number: number) => ({
    number,
    uploadUrl: `${id}/${number}`,
    expiresAt: new Date(Date.now() + 60000).toISOString(),
  });
  const client = createHttpClient({
    fetch: async (url, init) => {
      const path = String(url).split("/transfers/").at(-1) ?? "";
      const [id, action = "start"] = path.split("/") as [string, string?];
      const body = JSON.parse(String(init?.body ?? "{}"));
      requests.push(init?.method === "DELETE" ? "abort" : action);
      if (init?.method === "DELETE") return new Response(null, { status: 204 });
      const parts = stored.get(id) ?? new Map();
      stored.set(id, parts);
      if (action === "complete") {
        assert.deepEqual(
          body.parts,
          [...parts].sort(([a], [b]) => a - b).map(([number, etag]) => ({ number, etag })),
        );
        commits.set(id, {
          purpose: "chat_attachment",
          transferId: id,
          publicUrl: "https://files.example/asset",
          objectKey: "asset",
        });
        if (loseResponse) {
          loseResponse = false;
          throw new TypeError("Connection lost");
        }
        return Response.json(commits.get(id));
      }
      if (action === "parts")
        return Response.json({
          requests: body.numbers.map((n: number) => signed(id, n)),
        });
      return Response.json({
        mode: "multipart",
        partSize: 4,
        requests: [signed(id, 1)],
        parts: [...parts].map(([number, etag]) => ({ number, etag })),
      });
    },
    uploads: {
      concurrency: options.concurrency,
      idleTimeoutMs: options.idleTimeoutMs,
      async put(request) {
        const [id, number] = request.url.split("/");
        requests.push(`put:${number}`);
        await options.put?.(request);
        request.signal.throwIfAborted();
        const etag = `opaque-${number}`;
        if (!id) throw new Error("Missing id");
        stored.get(id)?.set(Number(number), etag);
        return { etag };
      },
    },
  });
  return {
    client,
    requests,
    commits,
    loseNextResponse() {
      loseResponse = true;
    },
  };
}

async function staged(task: UploadTask) {
  const { promise, resolve, reject } = Promise.withResolvers<void>();
  const stop = task.subscribe((state) => {
    if (state.phase === "staged") resolve();
    if (state.error) reject(state.error);
  });
  try {
    await promise;
  } finally {
    stop();
  }
}

test("staging is private until one shared commit, including a lost completion response", async () => {
  const { client, requests, commits, loseNextResponse } = fixture();
  const task = client.uploads.prepareChatAttachment({
    file: new File(["one-two-three"], "notes.txt"),
  });
  const stop = task.subscribe(() => {
    throw new Error("View unmounted");
  });
  stop();
  await staged(task);
  assert.equal(commits.size, 0);
  assert.equal(task.getSnapshot().confirmedBytes, 13);
  loseNextResponse();
  const a = task.commit();
  assert.equal(task.commit(), a);
  assert.equal((await a).objectKey, "asset");
  assert.equal(task.commit(), a);
  assert.equal(commits.size, 1);
  assert.equal(requests.filter((r) => r.startsWith("put:")).length, 4);
  assert.equal(task.getSnapshot().phase, "completed");
});

test("the client bounds concurrent files and parts; only failed parts retry", async () => {
  let active = 0;
  let peak = 0;
  let fail = true;
  const { client, requests } = fixture({
    concurrency: 2,
    async put(req) {
      peak = Math.max(peak, ++active);
      await new Promise((resolve) => setTimeout(resolve, 1));
      active--;
      if (fail) {
        fail = false;
        throw new UploadError("upload_failed", 503);
      }
      req.onProgress(req.body.size);
    },
  });
  await Promise.all(Array.from({ length: 4 }, () => client.uploads.chatAttachment({ file: new Blob(["abcdefghij"]) })));
  assert.equal(peak, 2);
  assert.equal(requests.filter((r) => r.startsWith("put:")).length, 13);
});

test("pause releases a slot, resume keeps confirmed parts, cancel never commits", async () => {
  const entered = Promise.withResolvers<void>();
  let block = true;
  const { client, requests } = fixture({
    concurrency: 1,
    async put({ url, signal }) {
      if (block && url.endsWith("/2")) {
        block = false;
        entered.resolve();
        await new Promise((_, reject) => signal.addEventListener("abort", () => reject(signal.reason)));
      }
    },
  });
  const task = client.uploads.prepareChatAttachment({
    file: new Blob(["123456789"]),
  });
  await entered.promise;
  task.pause();
  assert.equal(task.getSnapshot().confirmedBytes, 4);
  task.resume();
  await staged(task);
  assert.equal(requests.filter((r) => r === "put:1").length, 1);
  task.cancel();
  await assert.rejects(task.commit(), { name: "AbortError" });
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(requests.at(-1), "abort");
  assert.equal(requests.includes("complete"), false);
});

test("checkpoints verify bytes before reuse, not just file name and length", async () => {
  const { client, requests } = fixture();
  let checkpoint: UploadCheckpoint | undefined;
  const file = new Blob(["abcdef"]);
  await staged(
    client.uploads.prepareChatAttachment({
      file,
      onCheckpoint: (value) => {
        checkpoint = value;
      },
    }),
  );
  assert.ok(checkpoint);
  const changed = client.uploads.prepareChatAttachment({
    file: new Blob(["abcdeg"]),
    checkpoint,
  });
  await assert.rejects(changed.commit(), { code: "upload_source_changed" });
  const resumed = client.uploads.prepareChatAttachment({ file, checkpoint });
  await resumed.commit();
  assert.equal(requests.filter((r) => r.startsWith("put:")).length, 2);
});

test("watchdog recovers an unresponsive adapter; authorization failures renew the part once", async () => {
  let attempts = 0;
  const { client, requests } = fixture({
    idleTimeoutMs: 10,
    async put({ signal }) {
      attempts++;
      if (attempts === 1) await new Promise((_, reject) => signal.addEventListener("abort", () => reject(signal.reason)));
      if (attempts === 2) throw new UploadError("upload_failed", 403);
    },
  });
  await client.uploads.chatAttachment({ file: new Blob(["a"]) });
  assert.deepEqual(requests, ["start", "put:1", "put:1", "parts", "put:1", "complete"]);
});

test("cancelling a pending group leaves the draft private, a later send reuses the same transfers", async () => {
  const { client, requests, commits } = fixture();
  const first = client.uploads.prepareChatAttachment({
    file: new Blob(["abc"]),
  });
  const last = client.uploads.prepareChatAttachment({
    file: new Blob(["def"]),
  });
  last.pause();
  const controller = new AbortController();
  const send = client.uploads.commitAll([first, last], {
    signal: controller.signal,
  });
  await staged(first);
  controller.abort();
  await assert.rejects(send, { name: "AbortError" });
  assert.equal(commits.size, 0);
  last.resume();
  const assets = await client.uploads.commitAll([first, last]);
  assert.deepEqual(
    assets.map((a) => a.transferId),
    [first.getSnapshot().id, last.getSnapshot().id],
  );
  assert.equal(requests.filter((r) => r.startsWith("put:")).length, 2);
});

test("space uploads reuse a private multipart plan, keep remote entries server-side and follow the import", async () => {
  const calls: string[] = [];
  const transferId = crypto.randomUUID();
  const client = createHttpClient({
    fetch: async (url, init) => {
      const { pathname, search } = new URL(String(url));
      const body = JSON.parse(String(init?.body ?? "{}"));
      calls.push(pathname.split("/").at(-1) ?? "");
      if (pathname.endsWith("/uploads")) {
        assert.equal(body.resumable, true);
        assert.equal(body.entries[1].transferId, "remote");
        return Response.json({
          uploadId: "batch",
          entries: [{ id: body.entries[0].id, transferId }, body.entries[1]],
        });
      }
      if (pathname.endsWith(transferId)) {
        assert.equal(body.purpose, "space_upload");
        return Response.json({
          mode: "multipart",
          partSize: 8,
          parts: [],
          requests: [{ number: 1, uploadUrl: "https://files.example/part" }],
        });
      }
      if (pathname.endsWith(`${transferId}/complete`)) return Response.json({ purpose: "space_upload", transferId });
      if (pathname.endsWith("/batch/complete")) {
        assert.equal(search, "?async=1");
        return Response.json({ phase: "queued" }, { status: 202 });
      }
      return Response.json({
        ok: true,
        uploaded: [{ path: "a" }, { path: "b" }],
      });
    },
    uploads: {
      put: async () => {
        calls.push("PUT");
        return { etag: "opaque" };
      },
    },
  });
  const result = await client.space("space").files.uploadEntries({
    destination: { kind: "workspace" },
    entries: [
      { name: "a", relativePath: "a", file: new Blob(["abc"]), size: 3 },
      {
        name: "b",
        relativePath: "b",
        downloadUrl: "https://files.example/b",
        transferId: "remote",
        size: 512,
      },
    ],
  });
  assert.equal(result.uploaded.length, 2);
  assert.deepEqual(calls, ["uploads", transferId, "PUT", "complete", "complete", "status"]);
});

test("a lost single PUT response is probed before retransmission, without sharing API credentials", async () => {
  let stored = false;
  let puts = 0;
  const client = createHttpClient({
    getAccessToken: () => "test-token",
    fetch: async (url, init) => {
      const path = new URL(String(url));
      if (path.host === "storage.example") {
        assert.equal(init?.credentials, "omit");
        assert.equal(new Headers(init?.headers).has("authorization"), false);
        puts++;
        stored = true;
        throw new TypeError("Lost response");
      }
      const id = path.pathname.split("/transfers/").at(-1)?.split("/")[0];
      const result = {
        purpose: "chat_attachment",
        transferId: id,
        objectKey: "key",
        publicUrl: "https://files.example/a",
      };
      if (path.pathname.endsWith("/complete")) return Response.json(result);
      return Response.json(
        stored
          ? { mode: "complete", result }
          : {
              mode: "single",
              request: { uploadUrl: "https://storage.example/file" },
            },
      );
    },
  });
  const asset = await client.uploads.chatAttachment({
    file: new Blob(["test"]),
  });
  assert.equal(puts, 1);
  assert.equal(asset.objectKey, "key");
  assert.equal("uploadUrl" in asset, false);
});

test("legacy servers receive no public PUT before explicit commit", async () => {
  const calls: string[] = [];
  const client = createHttpClient({
    fetch: async (url) => {
      if (String(url).includes("/transfers/")) return new Response(null, { status: 404 });
      calls.push("legacy");
      return Response.json({
        asset: {
          uploadUrl: "https://storage.example/put",
          publicUrl: "https://files.example/a",
          objectKey: "a",
        },
      });
    },
    uploads: {
      put: async () => {
        calls.push("put");
        return {};
      },
    },
  });
  const task = client.uploads.prepareChatAttachment({ file: new Blob(["a"]) });
  await staged(task);
  assert.deepEqual(calls, []);
  await task.commit();
  assert.deepEqual(calls, ["legacy", "put"]);
});
