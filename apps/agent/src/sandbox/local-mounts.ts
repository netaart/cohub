import { createHash, randomUUID } from "node:crypto";
import { lstat, open, readdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import type { SpaceModListItem } from "@cohub/core/space-mods";
import type { MountsPutParams, RpcMethod, RpcRequestMap, SandboxCapabilities } from "@cohub/protocol/sandbox";
import { logger } from "../logger.js";
import {
  getAgentModSnapshotPath,
  getAgentPlatformAgentsPath,
  getAgentUserAgentsPath,
  SANDBOX_PLATFORM_AGENTS_PATH,
  SANDBOX_USER_AGENTS_PATH,
} from "../runtime/paths.js";

// A Local Runtime gets no Pod mounts, so the agent mirrors the same read-only
// directories from its own copy into the Runtime's cache. A mount is staged in
// pieces (mounts.put) and swapped in whole (mounts.commit); each put stays well
// under the 50 MiB relay frame limit. Older Runtimes take one mounts.write.
const MAX_MOUNT_BYTES = 128 * 1024 * 1024;
const MAX_MOUNT_FILES = 20_000;
const PUT_BYTES = 8 * 1024 * 1024;
const LEGACY_MAX_MOUNT_BYTES = 16 * 1024 * 1024;
const LEGACY_MAX_MOUNT_FILES = 5_000;
const SCAN_TTL_MS = 15_000;

export type LocalMountSource = { path: string; dir: string };
export type RpcCall = <M extends RpcMethod>(method: M, params: RpcRequestMap[M]["params"]) => Promise<RpcRequestMap[M]["result"]>;

/** Mounts a Runtime holds at their current revision. */
export type LocalMounts = {
  hostPaths: Record<string, string>;
  revisions: Record<string, string>;
  /** Every sandbox file path the held mounts contain. */
  files: ReadonlySet<string>;
};

type SourceFile = { path: string; absolute: string; size: number; mtimeMs: number; executable: boolean };
type Scan = { revision: string; files: SourceFile[] };

const scanCache = new Map<string, { expiresAt: number; scan: Promise<Scan> }>();

/** The cloud sandbox Pod's read-only mounts: platform and owner skills, and the latest snapshot of each enabled Mod. */
export function localMountSources(input: { ownerUserId: string | null; mods: SpaceModListItem[] }): LocalMountSource[] {
  return [
    { path: SANDBOX_PLATFORM_AGENTS_PATH, dir: getAgentPlatformAgentsPath() },
    ...(input.ownerUserId ? [{ path: SANDBOX_USER_AGENTS_PATH, dir: getAgentUserAgentsPath(input.ownerUserId) }] : []),
    ...input.mods.map((mod) => ({ path: mod.mountPath, dir: getAgentModSnapshotPath(mod.modSpaceId) })),
  ];
}

// Symlinks are skipped: following one could copy agent files from outside the source directory.
async function listFiles(root: string, dir = ""): Promise<SourceFile[]> {
  const names = await readdir(join(root, dir)).catch(() => [] as string[]);
  const groups = await Promise.all(names.sort().map(async (name): Promise<SourceFile[]> => {
    if (name === ".git" || /[\\:]/.test(name)) return [];
    const path = dir ? `${dir}/${name}` : name;
    const absolute = join(root, path);
    const info = await lstat(absolute).catch(() => null);
    if (info?.isDirectory()) return listFiles(root, path);
    if (!info?.isFile()) return [];
    return [{ path, absolute, size: info.size, mtimeMs: info.mtimeMs, executable: (info.mode & 0o111) !== 0 }];
  }));
  return groups.flat();
}

// The sources live on PVCs shared by every agent instance, so path/size/mtime fingerprints agree across them.
function scanSource(dir: string): Promise<Scan> {
  const now = Date.now();
  const cached = scanCache.get(dir);
  if (cached && cached.expiresAt > now) return cached.scan;
  const scan = listFiles(dir).then((files) => {
    const hash = createHash("sha256");
    for (const file of files) hash.update(`${file.path}\0${file.size}\0${file.mtimeMs}\0${file.executable}\n`);
    return { revision: hash.digest("hex").slice(0, 32), files };
  });
  scanCache.set(dir, { expiresAt: now + SCAN_TTL_MS, scan });
  scan.catch(() => {
    if (scanCache.get(dir)?.scan === scan) scanCache.delete(dir);
  });
  return scan;
}

type Piece = { file: SourceFile; offset: number; length: number };

function assertWithin(path: string, files: SourceFile[], maxFiles: number, maxBytes: number) {
  const bytes = files.reduce((sum, file) => sum + file.size, 0);
  if (files.length > maxFiles || bytes > maxBytes) {
    throw new Error(`mount ${path} has ${files.length} files and ${bytes} bytes; the limit is ${maxFiles} files and ${maxBytes} bytes`);
  }
}

/** Groups file ranges into puts of at most PUT_BYTES; a larger file spans several puts. */
function planPuts(files: SourceFile[]): Piece[][] {
  const puts: Piece[][] = [];
  let current: Piece[] = [];
  let room = PUT_BYTES;
  for (const file of files) {
    let offset = 0;
    do {
      if (room === 0) {
        puts.push(current);
        current = [];
        room = PUT_BYTES;
      }
      const length = Math.min(file.size - offset, room);
      current.push({ file, offset, length });
      offset += length;
      room -= length;
    } while (offset < file.size);
  }
  if (current.length > 0) puts.push(current);
  return puts;
}

async function readPiece({ file, offset, length }: Piece): Promise<string> {
  const handle = await open(file.absolute, "r");
  try {
    const buffer = Buffer.alloc(length);
    const { bytesRead } = await handle.read(buffer, 0, length, offset);
    if (bytesRead !== length) throw new Error(`${file.path} changed while uploading`);
    return buffer.toString("base64");
  } finally {
    await handle.close();
  }
}

async function uploadMountStaged(rpc: RpcCall, path: string, { revision, files }: Scan) {
  assertWithin(path, files, MAX_MOUNT_FILES, MAX_MOUNT_BYTES);
  const upload = randomUUID();
  for (const pieces of planPuts(files)) {
    const batch: MountsPutParams["files"] = [];
    for (const piece of pieces) {
      batch.push({ path: piece.file.path, contentBase64: await readPiece(piece), ...(piece.offset > 0 ? { offset: piece.offset } : {}) });
    }
    await rpc("mounts.put", { upload, files: batch });
  }
  await rpc("mounts.commit", {
    upload,
    path,
    revision,
    files: files.map((file) => ({ path: file.path, size: file.size, ...(file.executable ? { executable: true } : {}) })),
  });
}

async function uploadMountLegacy(rpc: RpcCall, path: string, { revision, files }: Scan) {
  assertWithin(path, files, LEGACY_MAX_MOUNT_FILES, LEGACY_MAX_MOUNT_BYTES);
  await rpc("mounts.write", {
    path,
    revision,
    files: await Promise.all(files.map(async (file) => ({
      path: file.path,
      contentBase64: (await readFile(file.absolute)).toString("base64"),
      ...(file.executable ? { executable: true } : {}),
    }))),
  });
}

/**
 * Bring the Runtime's mounts to the current sources, or return null when this Runtime cannot
 * hold mounts. A mount that fails to upload is left out, so nothing lists its files, and is
 * retried on the next Turn.
 */
export async function syncLocalMounts(input: {
  rpc: RpcCall;
  signal?: AbortSignal;
  capabilities: SandboxCapabilities | undefined;
  spaceId: string;
  sources: LocalMountSource[];
}): Promise<LocalMounts | null> {
  if (!input.capabilities?.mounts) return null;
  const scanned = await Promise.all(input.sources.map(async (source) => ({ path: source.path, scan: await scanSource(source.dir) })));
  const { mounts } = await input.rpc("mounts.sync", { mounts: scanned.map(({ path, scan }) => ({ path, revision: scan.revision })) });
  const holding = new Map(mounts.map((mount) => [mount.path, mount]));
  const uploadMount = input.capabilities.mountsStaged ? uploadMountStaged : uploadMountLegacy;

  const hostPaths: Record<string, string> = {};
  const revisions: Record<string, string> = {};
  const files = new Set<string>();
  for (const { path, scan } of scanned) {
    input.signal?.throwIfAborted();
    const mount = holding.get(path);
    if (!mount) continue;
    if (mount.revision !== scan.revision) {
      try {
        await uploadMount(input.rpc, path, scan);
      } catch (error) {
        input.signal?.throwIfAborted();
        logger.warn(`[LocalMounts] failed to sync ${path} spaceId=${input.spaceId}`, error);
        continue;
      }
    }
    hostPaths[path] = mount.hostPath;
    revisions[path] = scan.revision;
    for (const file of scan.files) files.add(`${path}/${file.path}`);
  }
  return { hostPaths, revisions, files };
}
