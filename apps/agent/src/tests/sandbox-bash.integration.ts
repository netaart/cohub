import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, renameSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { after, mock, test } from "node:test";
import { pathToFileURL } from "node:url";
import { SandboxRpcError } from "@cohub/sandbox-client";

const dir = mkdtempSync(join(tmpdir(), "upload test "));
after(() => rmSync(dir, { recursive: true, force: true }));
const cwd = join(dir, "bound");
mkdirSync(cwd);
const input = join(dir, "sample.png");
writeFileSync(input, "png");

const receipts = new Map<string, string>();
mock.module("../redis.js", { exports: { redis: { async set(key: string, value: string) { receipts.set(key, value); } } } });
mock.module("../logger.js", { exports: { logger: { error() {}, warn() {} } } });
mock.module("../queue.js", { exports: { AGENT_SANDBOX_BASH_ATOMIC_JOB_NAME: "sandbox_bash_atomic" } });
mock.module("../runtime/space-env.js", { exports: { loadSpaceEnvSnapshot: async () => ({ values: {}, secrets: {} }) } });
mock.module("../sandbox-pool.js", { exports: {
  ensureSandboxConnection: async () => ({ capabilities: { fsWriteSource: true, fsWriteExpected: true, fsWriteDisposition: true } }),
  recoverSandboxForUpgrade() {},
} });
mock.module("../sandbox/tools.js", { exports: {
  createSandboxCodingTools: () => [{ name: "bash", execute(_: string, { command }: { command: string }) {
    const run = spawnSync("bash", ["-c", command], { cwd, encoding: "utf8" });
    return { details: { exitCode: run.status, rawOutput: run.stdout + run.stderr } };
  } }],
  tracedRpc(_: unknown, method: string, params: { argv: [string, ...string[]]; path: string; sourcePath: string }) {
    if (method === "process.start") {
      execFileSync(params.argv[0], params.argv.slice(1), { cwd });
      return { exitCode: 0 };
    }
    if (params.path === "/workspace/conflict.png") {
      throw new SandboxRpcError("changed", { method, rpcErrorCode: "CONFLICT", retryable: false });
    }
    const target = resolve(cwd, params.path.slice("/workspace/".length));
    const source = resolve(cwd, params.sourcePath);
    if (!source.startsWith(`${cwd}/`) || !target.startsWith(`${cwd}/`)) throw new Error("Outside workspace");
    renameSync(source, target);
    return { bytesWritten: 3 };
  },
} });
const { processSandboxBashJob } = await import("../sandbox-bash.js");

function upload(destinationRoot: string, ...paths: string[]) {
  const files = paths.map((relativePath, index) => ({
    relativePath, name: "sample.png", size: 3, mimeType: "image/png", targetVersion: { exists: false as const },
    downloadUrl: pathToFileURL(index === 0 ? input : `${input}.missing`).href,
  }));
  return processSandboxBashJob({
    name: "sandbox_bash_atomic", data: { spaceId: "space", sessionId: "session", uploadId: "upload", importUserId: "owner", destinationRoot, materialize: "atomic", files },
    async updateProgress() {}, async log() { return 0; },
  } as unknown as Parameters<typeof processSandboxBashJob>[0]);
}

test("a root upload writes the downloaded bytes under the bound cwd", async () => {
  const { uploaded } = await upload("/workspace", "root.png");
  assert.deepEqual(JSON.parse(receipts.get("space:fs:upload:complete:space:upload") ?? "null"), {
    userId: "owner", result: { ok: true, uploaded },
  });
  assert.equal(readFileSync(join(cwd, "root.png"), "utf8"), "png");
});

test("a nested upload returns the virtual destination", async () => {
  const result = await upload("/workspace/-user's photos", "album/photo.png");
  assert.equal(result.uploaded[0]?.path, "/workspace/-user's photos/album/photo.png");
});

test("the upload result does not expose the binding", async () => {
  const result = await upload("/workspace", "private.png");
  assert.equal(JSON.stringify(result).includes(cwd), false);
});

test("a conflict removes the staged download from the bound cwd", async () => {
  await assert.rejects(upload("/workspace", "conflict.png"), /upload_conflict:/);
  assert.deepEqual(readdirSync(cwd).filter((file) => file.startsWith(".cohub-upload.")), []);
});

test("a failed download leaves no partial batch behind", async () => {
  await assert.rejects(upload("/workspace/batch", "first.png", "second.png"));
  assert.deepEqual(readdirSync(join(cwd, "batch")), []);
});

test("a linked destination cannot create directories outside the binding", async () => {
  const outside = join(dir, "outside");
  mkdirSync(outside);
  symlinkSync(outside, join(cwd, "link"));
  await assert.rejects(upload("/workspace/link/new", "file.png"), /escapes upload root/);
  assert.deepEqual(readdirSync(outside), []);
});
