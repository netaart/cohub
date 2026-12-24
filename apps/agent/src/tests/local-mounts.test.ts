import assert from "node:assert/strict";
import { mkdtemp, mkdir, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

const root = await mkdtemp(join(tmpdir(), "cohub-local-mounts-"));
process.env.PLATFORM_CONFIG_ROOT = join(root, "configs");
process.env.CHECKPOINT_CACHE_ROOT = join(root, "checkpoints");

const modSpaceId = "22222222-2222-4222-8222-222222222222";
const modDir = join(root, "checkpoints", modSpaceId, "latest");
await mkdir(join(modDir, ".agents", "skills", "demo"), { recursive: true });
await writeFile(join(modDir, ".agents", "skills", "demo", "SKILL.md"), "Demo skill.");
await writeFile(join(modDir, "run.sh"), "echo hi", { mode: 0o755 });
await symlink("/etc/passwd", join(modDir, "leak"));
const large = Buffer.alloc(17 * 1024 * 1024, "a");

const { localMountSources, syncLocalMounts } = await import("../sandbox/local-mounts.js");

const held = new Map<string, string>();
const staged = new Map<string, Map<string, Buffer>>();
const committed = new Map<string, Map<string, Buffer>>();
const calls: Array<{ method: string; params: Record<string, unknown> }> = [];
let failWrites = false;
const rpc = async (method: string, params: Record<string, unknown>) => {
  calls.push({ method, params });
  if (method === "mounts.sync") {
    return { mounts: (params.mounts as Array<{ path: string }>).map(({ path }) => ({ path, hostPath: `/host${path}`, revision: held.get(path) })) };
  }
  if (failWrites) throw new Error("connection dropped");
  if (method === "mounts.put") {
    const upload = staged.get(params.upload as string) ?? new Map<string, Buffer>();
    staged.set(params.upload as string, upload);
    for (const file of params.files as Array<{ path: string; contentBase64: string; offset?: number }>) {
      const content = Buffer.from(file.contentBase64, "base64");
      upload.set(file.path, Buffer.concat([(upload.get(file.path) ?? Buffer.alloc(0)).subarray(0, file.offset ?? 0), content]));
    }
    return {};
  }
  if (method === "mounts.commit") committed.set(params.path as string, staged.get(params.upload as string) ?? new Map());
  held.set(params.path as string, params.revision as string);
  return { path: params.path, hostPath: `/host${params.path}`, revision: params.revision };
};
const sources = localMountSources({ ownerUserId: null, mods: [{ modSpaceId, mountPath: "/mods/demo" }] as never });
const sync = (capabilities: Record<string, boolean> = { mounts: true }) => syncLocalMounts({ signal: new AbortController().signal, rpc: rpc as never, capabilities: capabilities as never, spaceId: "s", sources });

failWrites = true;
assert.deepEqual((await sync())?.hostPaths, {}, "a mount whose upload failed is not reported as held");
failWrites = false;

calls.length = 0;
const mounted = await sync();
assert.deepEqual(mounted?.hostPaths, { "/configs/platform/.agents": "/host/configs/platform/.agents", "/mods/demo": "/host/mods/demo" });
assert.ok(mounted?.files.has("/mods/demo/.agents/skills/demo/SKILL.md"));
const files = calls.find((call) => call.method === "mounts.write" && call.params.path === "/mods/demo")?.params.files as Array<{ path: string; executable?: boolean }>;
assert.deepEqual(files.map((file) => file.path).sort(), [".agents/skills/demo/SKILL.md", "run.sh"], "symlinks are not mirrored");
assert.equal(files.find((file) => file.path === "run.sh")?.executable, true);

calls.length = 0;
await sync();
assert.deepEqual(calls.map((call) => call.method), ["mounts.sync"], "an up-to-date Runtime needs no uploads");

assert.equal(await sync({}), null, "an older Runtime holds no mounts");

const largeModId = "33333333-3333-4333-8333-333333333333";
const largeDir = join(root, "checkpoints", largeModId, "latest");
await mkdir(largeDir, { recursive: true });
await writeFile(join(largeDir, "large.bin"), large);
await writeFile(join(largeDir, "run.sh"), "echo hi", { mode: 0o755 });
const largeSources = localMountSources({ ownerUserId: null, mods: [{ modSpaceId: largeModId, mountPath: "/mods/large" }] as never });
const syncLarge = (capabilities: Record<string, boolean>) => syncLocalMounts({ signal: new AbortController().signal, rpc: rpc as never, capabilities: capabilities as never, spaceId: "s", sources: largeSources });

assert.equal((await syncLarge({ mounts: true }))?.hostPaths["/mods/large"], undefined, "an older Runtime cannot take a mount over one message");

calls.length = 0;
assert.equal((await syncLarge({ mounts: true, mountsStaged: true }))?.hostPaths["/mods/large"], "/host/mods/large");
const puts = calls.filter((call) => call.method === "mounts.put");
assert.ok(puts.length > 1, "a mount over one put's budget is split across puts");
assert.equal(new Set(puts.map((call) => call.params.upload)).size, 1);
assert.ok(committed.get("/mods/large")?.get("large.bin")?.equals(large), "a file split across puts is reassembled");
const manifest = calls.find((call) => call.method === "mounts.commit")?.params.files as Array<{ path: string; size: number; executable?: boolean }>;
assert.deepEqual(manifest.find((file) => file.path === "run.sh"), { path: "run.sh", size: 7, executable: true });

const deadline = new AbortController();
const slowRpc = async (method: string, params: Record<string, unknown>) => {
  if (method !== "mounts.put") return rpc(method, params);
  deadline.abort();
  return new Promise(() => {});
};
held.delete("/mods/large");
calls.length = 0;
const partial = await syncLocalMounts({
  rpc: slowRpc as never, signal: deadline.signal, capabilities: { mounts: true, mountsStaged: true } as never, spaceId: "s",
  sources: [...largeSources, ...sources.filter((source) => source.path === "/mods/demo")],
});
assert.deepEqual(partial?.hostPaths, mounted?.hostPaths, "a timeout preserves current mounts before and after the slow upload");
assert.ok(partial?.files.has("/mods/demo/.agents/skills/demo/SKILL.md"));
assert.ok(!partial?.files.has("/mods/large/large.bin"));
assert.ok(!calls.some(({ method }) => method === "mounts.commit"));
