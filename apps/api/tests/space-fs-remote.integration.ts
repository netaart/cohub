import assert from "node:assert/strict";
import { after, mock, test } from "node:test";
import { Hono } from "hono";
import { fileRangeResponse } from "../src/lib/file-range.js";
import type { RpcMethod } from "@cohub/protocol/sandbox";
import type { SandboxConnection } from "../../../packages/sandbox-client/src/index.js";

process.env.LOG_LEVEL = "silent";

const sandboxClient = await import("../../../packages/sandbox-client/src/index.js");
let connection: SandboxConnection;
const mocks = [
  mock.module("@cohub/sandbox-client", { exports: {
    ...sandboxClient,
    getSandboxClientConnection: () => connection,
  } }),
  mock.module("../src/config.js", { exports: { config: { apiOrigin: "https://api.test", appEncryptionKey: "test-key" } } }),
  mock.module("../src/space-sandboxes.js", { exports: { getSpaceSandboxBySpaceId: async () => null } }),
  mock.module("../src/db/index.js", { exports: { db: {
    select: () => ({ from: () => ({ where: () => ({ limit: async () => [] }) }) }),
    update: () => ({ set: () => ({ where: () => ({ returning: async () => [] }) }) }),
  } } }),
  mock.module("../src/space-fs-cdn-cache.js", { exports: {
    buildPreparingFile: () => {}, buildUrlFileResponse: () => {}, ensureFsCdnManifest: () => {},
    enqueueFsCdnWarmForMeta: () => {}, getFreshFsCdnManifests: () => {}, shouldUseFsCdnForMeta: () => {},
    waitForFsCdnManifests: () => {},
  } }),
];
after(() => { for (const item of mocks.reverse()) item.restore(); });

const { deleteSpaceNode, moveSpaceNode, readSpaceFile, readSpaceFiles, downloadSpaceFile } = await import("../src/space-fs-remote.js");
const { readLocalFileTicket } = await import("../src/local-file-urls.js");
const { SpaceFsError } = await import("../src/space-fs.js");
const { SandboxOfflineError } = await import("../src/space-sandbox-rpc.js");

const spaceId = "space-fs-errors";
const failureMessage = "open connection closed.txt: access is denied";

function connect(failingMethod: RpcMethod, disconnected = false) {
  const registration: ConstructorParameters<typeof sandboxClient.SandboxConnection>[6] = {
    spaceId, wsUrl: "ws://sandbox.test", identity: "api-test", started: false, generation: 0,
    activeRun: null, connection: null, resolveWaiters: [], pendingByRequestId: new Map(), requestIdByOpId: new Map(),
  };
  const socket = {
    readyState: WebSocket.OPEN,
    send(data: string) {
      const request = JSON.parse(data);
      if (request.method === failingMethod && disconnected) {
        connection.dispose(new Error("connection closed"));
        return;
      }
      const base = {
        version: "1" as const, spaceId, sandboxId: "sandbox-test", timestamp: Date.now(),
        requestId: request.requestId, opId: request.requestId,
      };
      if (request.method === failingMethod) {
        connection.handleMessage({
          ...base, type: "rpc.failed", error: { code: "IO_ERROR", message: failureMessage, retryable: false },
        });
      } else {
        assert.equal(request.method, "fs.stat");
        connection.handleMessage({
          ...base, type: "rpc.completed", result: { exists: request.params.path !== "target.txt", isDirectory: false, size: 1 },
        });
      }
    },
  } as ConstructorParameters<typeof sandboxClient.SandboxConnection>[5];
  connection = new sandboxClient.SandboxConnection(spaceId, "sandbox-test", "api-test", "connection-test", { fsDelete: true, fsMove: true }, socket, registration);
}

for (const operation of [
  { method: "fs.delete", code: "delete_failed", run: () => deleteSpaceNode(spaceId, "source.txt") },
  { method: "fs.move", code: "move_failed", run: () => moveSpaceNode(spaceId, { fromPath: "source.txt", toPath: "target.txt" }) },
] as const) {
  test(`${operation.method} reports remote OS failures without marking the runtime offline`, async (t) => {
    t.mock.timers.enable({ apis: ["setTimeout"] });
    connect(operation.method);
    await assert.rejects(operation.run, (error: unknown) => error instanceof SpaceFsError
      && error.status === 400 && error.code === operation.code && error.message === failureMessage);
  });

  test(`${operation.method} preserves offline errors when the transport disconnects`, async (t) => {
    t.mock.timers.enable({ apis: ["setTimeout"] });
    connect(operation.method, true);
    await assert.rejects(operation.run, SandboxOfflineError);
  });
}

test("local video previews seek without reading the whole file and downloads preserve every byte", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout", "Date"], now: 1_000 });
  const data = Buffer.alloc(10 * 1024 * 1024 + 3);
  data.set([255, 1, 0], data.length - 3);
  const ranges: number[][] = [];
  const path = "videos/a & b.mp4";
  const version = "v1";
  let truncate = false;
  connection = {
    async request(method: string, params: { path: string; version: string; offset: number; length: number }) {
      assert.equal(params.path, path);
      if (method === "fs.stat") return { exists: true, size: data.length, readVersion: version };
      assert.equal(method, "fs.readChunk");
      assert.equal(params.version, version);
      const { offset, length } = params;
      ranges.push([offset, length]);
      return { contentBase64: data.subarray(offset, offset + length - Number(truncate)).toString("base64") };
    },
  } as unknown as SandboxConnection;

  const meta = await readSpaceFile(spaceId, path, { stream: true });
  assert.equal(meta.delivery, "url");
  assert.equal(meta.readVersion, version);
  assert.ok(meta.url && meta.downloadUrl && meta.urlExpiresAt);
  const token = new URL(meta.url).searchParams.get("ticket");
  assert.ok(token);
  assert.equal(readLocalFileTicket(spaceId, token)?.path, path);
  assert.equal(readLocalFileTicket("other", token), null);
  const batch = await readSpaceFiles(spaceId, [path], { stream: true });
  assert.equal(batch.files[0]?.delivery, "url");
  assert.equal(batch.files[0]?.readVersion, version);
  assert.deepEqual(ranges, []);
  await assert.rejects(downloadSpaceFile(spaceId, path, { version: "old" }), { code: "file_conflict" });
  const file = await downloadSpaceFile(spaceId, path, { version });
  const app = new Hono().get("/", (c) => fileRangeResponse(c, file, {}));
  const seek = (range: string) => app.request("/", { headers: { range } });
  assert.equal((await seek(`bytes=${data.length}-`)).status, 416);
  const tail = await seek("bytes=-3");
  assert.equal(tail.status, 206);
  assert.equal(tail.headers.get("content-range"), `bytes ${data.length - 3}-${data.length - 1}/${data.length}`);
  assert.deepEqual(Buffer.from(await tail.arrayBuffer()), data.subarray(-3));
  assert.deepEqual(ranges, [[data.length - 3, 3]]);

  const full = await app.request("/");
  assert.equal(full.status, 200);
  assert.equal(full.headers.get("content-length"), String(data.length));
  assert.deepEqual(Buffer.from(await full.arrayBuffer()), data);
  const reader = (await seek("bytes=42-")).body?.getReader();
  assert.ok(reader);
  const count = ranges.length;
  await reader.read();
  await reader.cancel();
  assert.equal(ranges.length, count + 1);
  assert.equal(ranges.at(-1)?.[0], 42);
  truncate = true;
  await assert.rejects((await seek("bytes=0-1")).arrayBuffer(), /Incomplete file chunk/);
  t.mock.timers.setTime(meta.urlExpiresAt);
  assert.equal(readLocalFileTicket(spaceId, token), null);
});

test("batch reads report remote OS failures per file", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  connect("fs.read");
  assert.deepEqual(await readSpaceFiles(spaceId, ["source.txt"]), {
    files: [], errors: [{ path: "source.txt", code: "space_fs_error", message: failureMessage, status: 500 }],
  });
});

test("batch reads preserve offline errors when the transport disconnects", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  connect("fs.read", true);
  await assert.rejects(() => readSpaceFiles(spaceId, ["source.txt"]), SandboxOfflineError);
});
