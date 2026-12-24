import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtemp, mkdir, rename, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, mock, test } from "node:test";

process.env.LOG_LEVEL = "silent";
const root = await mkdtemp(join(tmpdir(), "cohub-checkpoint-fs-test-"));
const spaceId = "space";
const repo = join(root, spaceId, "repo");
const checkpoint = { id: "checkpoint", spaceId, commitHash: "", createdAt: new Date(0), parentCheckpointId: null };
const redisCalls: string[] = [];
const redis = new Proxy({}, { get: (_target, method: string) => () => { redisCalls.push(method); throw new Error("redis is unavailable"); } });
const mocks = [
  mock.module("../src/config.js", { exports: { config: { spaceStorageRoot: root, spaceSystemRoot: root } } }),
  mock.module("../src/db/index.js", { exports: { db: {
    select: () => ({ from: () => ({ where: () => ({ limit: async () => [checkpoint] }) }) }),
  } } }),
  mock.module("../src/redis.js", { exports: { redisCommandClient: redis } }),
  mock.module("../src/object-presign.js", { exports: {
    createPresignedGetObjectUrl: (_storage: unknown, key: string, options?: { attachmentName?: string }) => ({ downloadUrl: `https://oss.test/${key}${options?.attachmentName ? "?download" : ""}` }),
  } }),
  mock.module("../src/checkpoint-storage.js", { exports: { ensureCheckpointObjects: async () => undefined } }),
  mock.module("../src/space-fs-cdn-cache.js", { exports: {
    buildPreparingFile: () => {}, buildUrlFileResponse: () => {}, ensureFsCdnManifest: () => {},
    enqueueFsCdnWarmForMeta: () => {}, getFreshFsCdnManifests: () => {}, shouldUseFsCdnForMeta: () => {},
    waitForFsCdnManifests: () => {},
  } }),
];
after(async () => { for (const item of mocks.reverse()) item.restore(); await rm(root, { recursive: true, force: true }); });

const git = (...args: string[]) => execFileSync("git", ["-C", repo, ...args], {
  encoding: "utf8",
  stdio: ["ignore", "pipe", "pipe"],
  env: { ...process.env, GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@example.test", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@example.test" },
}).trim();


const MANIFEST = ".cohub/system/checkpoint-assets.v1.json";
await mkdir(join(repo, "docs/[draft]"), { recursive: true });
await mkdir(join(repo, ".cohub/system"), { recursive: true });
await writeFile(join(repo, "docs/[draft]/notes*.md"), "literal\n");
await writeFile(join(repo, "video.mp4"), "version https://cohub.run/spec/asset-pointer/v1\n");
await writeFile(join(repo, MANIFEST), JSON.stringify({
  version: 1,
  assets: [{ path: "video.mp4", sha256: "f".repeat(64), size: 9_000_000, mimeType: "video/mp4", objectKey: "checkpoint-assets/ff" }],
}));
git("init", "-q");
git("add", ".");
git("commit", "-q", "-m", "checkpoint");
checkpoint.commitHash = git("rev-parse", "HEAD");

const { listCheckpointDirectory, readCheckpointFile } = await import("../src/checkpoint-fs.js");
const read = (path: string) => readCheckpointFile({ spaceId, checkpointId: checkpoint.id, path, visibility: "full" });
const list = (path = "") => listCheckpointDirectory({ spaceId, checkpointId: checkpoint.id, path, visibility: "full" });

async function withoutObject(path: string, fn: () => Promise<void>) {
  const oid = git("rev-parse", `HEAD:${path}`);
  const object = join(repo, ".git/objects", oid.slice(0, 2), oid.slice(2));
  await rename(object, `${object}.away`);
  try {
    await fn();
  } finally {
    await rename(`${object}.away`, object);
  }
}

test("missing git objects fail with 503 and are not cached", async () => {
  const unavailable = { status: 503, code: "checkpoint_repo_unavailable" };
  await withoutObject(MANIFEST, () => assert.rejects(read("video.mp4"), unavailable));
  await withoutObject("docs/[draft]/notes*.md", () => assert.rejects(list("docs/[draft]"), unavailable));
  assert.equal((await read("video.mp4")).delivery, "url");
  assert.equal((await list("docs/[draft]")).entries[0]?.size, 8);
});

test("reads paths literally and serves assets by URL", async () => {
  assert.equal((await read("docs/[draft]/notes*.md")).content, "literal\n");
  const asset = await read("video.mp4");
  assert.deepEqual([asset.url, asset.size, asset.mimeType], ["https://oss.test/checkpoint-assets/ff", 9_000_000, "video/mp4"]);
});

test("never touches Redis", () => {
  assert.deepEqual(redisCalls, []);
});
