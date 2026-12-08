import { FsPaginationError, pageDirectory } from "./fs-pagination.js";
import type { SpaceFsListOptions } from "@cohub/protocol/fs";
import { spawn } from "node:child_process";
import { access } from "node:fs/promises";
import { basename, isAbsolute, relative, resolve } from "node:path";
import { performance } from "node:perf_hooks";
import { context, trace, SpanStatusCode, type Span } from "@opentelemetry/api";
import { and, eq } from "drizzle-orm";
import { LRUCache } from "lru-cache";
import { checkpoints, spaces } from "@cohub/db";
import { createLogger } from "@cohub/infra/logging";
import { getTracer } from "@cohub/infra/tracing/propagator";
import { isTextMime, mimeTypeForPath, type SpaceFsEntry, type SpaceFsFileResponse, type SpaceFsTreeResponse } from "@cohub/protocol/fs";
import { createSpaceGitignoreFilter, type SpaceFsVisibility, type SpaceGitignoreFilter } from "@cohub/core/space-fs";
import { config } from "./config.js";
import { db } from "./db/index.js";
import { getSpaceRoot } from "./space-fs.js";
import { createPresignedGetObjectUrl } from "./object-presign.js";
import { CheckpointObjectsUnavailableError } from "@cohub/core/checkpoint/storage";
import { ensureCheckpointObjects } from "./checkpoint-storage.js";

const logger = createLogger({ serviceName: "cohub-api" });
const tracer = getTracer("cohub-api");

const GIT_TIMEOUT_MS = 3000;
const GIT_ENTRY_MAX_BYTES = 64 * 1024;
const GIT_TREE_MAX_BYTES = 2 * 1024 * 1024;
const GIT_BLOB_MAX_BYTES = 20 * 1024 * 1024;
const ASSET_MANIFEST_PATH = ".cohub/system/checkpoint-assets.v1.json";
const OBJECT_CACHE_MAX_BYTES = 128 * 1024 * 1024;
const OBJECT_CACHE_ENTRY_MAX_BYTES = 8 * 1024 * 1024;
const BLOB_CACHE_MAX_BYTES = 1024 * 1024;
const OBJECT_OVERHEAD_BYTES = 128;

export class CheckpointFsError extends Error {
  constructor(
    public status: number,
    public code: string,
    message: string,
  ) {
    super(message);
  }
}

type CheckpointRecord = typeof checkpoints.$inferSelect;

type GitOutput = {
  stdout: Buffer;
  stderr: string;
};

type GitEntry = {
  mode: string;
  type: string;
  oid: string;
  size: number;
  path: string;
};

type AssetPointer = {
  sha256: string;
  size: number;
  mimeType: string | null;
  objectKey: string;
};

type AssetManifest = { assets: Map<string, AssetPointer>; bytes: number };

type CachedObject = Buffer | GitEntry | GitEntry[] | AssetManifest;

type CacheLoad = { load: () => Promise<CachedObject>; bytes: (value: CachedObject) => number };

const objectCache = new LRUCache<string, CachedObject, CacheLoad>({
  maxSize: OBJECT_CACHE_MAX_BYTES,
  maxEntrySize: OBJECT_CACHE_ENTRY_MAX_BYTES,
  // Keep in-flight loads alive when evicted.
  ignoreFetchAbort: true,
  fetchMethod: async (key, _stale, { context: { load, bytes }, options }) => {
    const value = await load();
    options.size = key.length + bytes(value);
    return value;
  },
});

const unpooled = (buffer: Buffer) => buffer.length < Buffer.poolSize >>> 1 ? Buffer.from(new Uint8Array(buffer).buffer) : buffer;

async function cached<T extends CachedObject>(key: string, load: () => Promise<T>, bytes: (value: T) => number) {
  const status: LRUCache.Status<string, CachedObject, CacheLoad> = {};
  const value = await objectCache.fetch(key, { context: { load, bytes: bytes as CacheLoad["bytes"] }, status });
  return { value: value as T, cacheHit: status.fetch === "hit" || status.fetch === "inflight" };
}

type CheckpointFsOperation = "tree" | "file";

type ObservationMeta = Record<string, string | number | boolean | null | undefined>;

type CheckpointFsStage = ObservationMeta & {
  name: string;
  durationMs: number;
  outcome: "ok" | "error";
};

type CheckpointFsObservation = {
  operation: CheckpointFsOperation;
  stages: CheckpointFsStage[];
  normalizedPath?: string;
  resolvedCheckpointId?: string;
  commitHash?: string;
  result?: ObservationMeta;
};

const roundMs = (value: number) => Math.round(value * 100) / 100;

function envFlag(name: string, defaultValue = false) {
  const value = process.env[name]?.trim().toLowerCase();
  if (value == null || value === "") return defaultValue;
  return value === "1" || value === "true" || value === "yes" || value === "on";
}

function envNumber(name: string, defaultValue: number) {
  const value = Number(process.env[name]);
  return Number.isFinite(value) ? value : defaultValue;
}

const FS_OBSERVABILITY_DETAILED = envFlag("OTEL_FS_OBSERVABILITY_DETAILED", false);
const FS_OBSERVABILITY_LOG_MIN_MS = envNumber("OTEL_FS_OBSERVABILITY_LOG_MIN_MS", 1000);

const pathTelemetry = (path: string | undefined) => {
  const normalized = path ?? "";
  const dotIndex = normalized.lastIndexOf(".");
  const slashIndex = normalized.lastIndexOf("/");
  const extension = dotIndex > slashIndex ? normalized.slice(dotIndex + 1).toLowerCase() : "";
  return {
    pathLength: normalized.length,
    pathDepth: normalized ? normalized.split("/").length : 0,
    pathExtension: extension || null,
  };
};

const setSpanAttributes = (span: Span, attributes: ObservationMeta) => {
  for (const [key, value] of Object.entries(attributes)) {
    if (value === null || value === undefined) continue;
    span.setAttribute(key, value);
  }
};

const errorTelemetry = (error: unknown): ObservationMeta => ({
  errorName: error instanceof Error ? error.name : typeof error,
  errorCode: error instanceof CheckpointFsError ? error.code : null,
  errorStatus: error instanceof CheckpointFsError ? error.status : null,
});

const isExpectedError = (error: unknown) => error instanceof CheckpointFsError && error.status < 500;

const safeErrorMessage = (error: unknown) => {
  const telemetry = errorTelemetry(error);
  return String(telemetry.errorCode ?? telemetry.errorName ?? "checkpoint_fs_error");
};

const recordSpanError = (span: Span, error: unknown) => {
  if (isExpectedError(error)) return;
  span.recordException({ name: error instanceof Error ? error.name : typeof error, message: safeErrorMessage(error) });
  span.setStatus({ code: SpanStatusCode.ERROR, message: safeErrorMessage(error) });
};

const shouldLogObservation = (durationMs: number, error: unknown) =>
  logger.isInfoEnabled() && (FS_OBSERVABILITY_DETAILED || durationMs >= FS_OBSERVABILITY_LOG_MIN_MS || (error != null && !isExpectedError(error)));

async function observeStage<T>(
  observation: CheckpointFsObservation | undefined,
  name: string,
  fn: () => Promise<T> | T,
  metaForResult?: (result: T) => ObservationMeta,
): Promise<T> {
  if (!observation) return await fn();
  const span = tracer.startSpan(`api.checkpoint_fs.${observation.operation}.${name}`);
  const startedAt = performance.now();
  const finish = (outcome: CheckpointFsStage["outcome"], meta: ObservationMeta) => {
    const durationMs = roundMs(performance.now() - startedAt);
    observation.stages.push({ name, outcome, durationMs, ...meta });
    setSpanAttributes(span, {
      "checkpoint_fs.stage.name": name,
      "checkpoint_fs.stage.outcome": outcome,
      "checkpoint_fs.stage.duration_ms": durationMs,
      ...Object.fromEntries(Object.entries(meta).map(([key, value]) => [`checkpoint_fs.stage.${key}`, value])),
    });
  };
  return await context.with(trace.setSpan(context.active(), span), async () => {
    try {
      const result = await fn();
      finish("ok", metaForResult?.(result) ?? {});
      span.setStatus({ code: SpanStatusCode.OK });
      return result;
    } catch (error) {
      finish("error", errorTelemetry(error));
      recordSpanError(span, error);
      throw error;
    } finally {
      span.end();
    }
  });
}

async function observeCheckpointFs<T>(
  operation: CheckpointFsOperation,
  input: { spaceId: string; checkpointId: string; path?: string },
  fn: (observation: CheckpointFsObservation) => Promise<T>,
): Promise<T> {
  const span = tracer.startSpan(`api.checkpoint_fs.${operation}`, {
    attributes: {
      "checkpoint_fs.operation": operation,
      "checkpoint_fs.space_id": input.spaceId,
      "checkpoint_fs.requested_checkpoint_id": input.checkpointId,
      "checkpoint_fs.requested_checkpoint_is_latest": input.checkpointId === "latest",
      ...Object.fromEntries(Object.entries(pathTelemetry(input.path)).map(([key, value]) => [`checkpoint_fs.request.${key}`, value ?? ""])),
    },
  });
  const observation: CheckpointFsObservation = { operation, stages: [] };
  const startedAt = performance.now();
  let operationError: unknown;

  return await context.with(trace.setSpan(context.active(), span), async () => {
    try {
      const result = await fn(observation);
      span.setStatus({ code: SpanStatusCode.OK });
      return result;
    } catch (error) {
      operationError = error;
      recordSpanError(span, error);
      throw error;
    } finally {
      const durationMs = roundMs(performance.now() - startedAt);
      const result = observation.result ?? {};
      setSpanAttributes(span, {
        "checkpoint_fs.duration_ms": durationMs,
        "checkpoint_fs.stage_count": observation.stages.length,
        "checkpoint_fs.outcome": operationError ? "error" : "ok",
        "checkpoint_fs.resolved_checkpoint_id": observation.resolvedCheckpointId,
        "checkpoint_fs.commit_hash": observation.commitHash?.slice(0, 12),
        ...Object.fromEntries(Object.entries(result).map(([key, value]) => [`checkpoint_fs.result.${key}`, value])),
      });
      if (shouldLogObservation(durationMs, operationError)) {
        logger.info("[checkpoint-fs] operation observed", {
          operation,
          outcome: operationError ? "error" : "ok",
          durationMs,
          spaceId: input.spaceId,
          requestedCheckpointId: input.checkpointId,
          resolvedCheckpointId: observation.resolvedCheckpointId,
          commitHash: observation.commitHash?.slice(0, 12),
          ...(operationError ? { error: errorTelemetry(operationError) } : {}),
          requestedPath: pathTelemetry(input.path),
          normalizedPath: pathTelemetry(observation.normalizedPath),
          stages: observation.stages,
          result,
        });
      }
      span.end();
    }
  });
}

const normalizeCheckpointPath = (input = "", options: { allowEmpty?: boolean } = {}) => {
  const value = String(input ?? "").replace(/\\/g, "/");
  if (!value) {
    if (options.allowEmpty) return "";
    throw new CheckpointFsError(400, "path_invalid", "Invalid path.");
  }
  if (value.length > 4096 || value.includes("\0") || isAbsolute(value)) {
    throw new CheckpointFsError(400, "path_invalid", "Invalid path.");
  }
  const parts = value.split("/");
  if (parts.some((part) => !part || part === "." || part === "..")) {
    throw new CheckpointFsError(400, "path_invalid", "Invalid path.");
  }
  return parts.join("/");
};

/** Cache repository for a space's checkpoints, with `commits` ready to read. */
export async function resolveCheckpointRepo(spaceId: string, commits: string[]) {
  const repoDir = getCheckpointRepoDir(spaceId);
  try {
    await ensureCheckpointObjects(repoDir, commits);
  } catch (error) {
    if (error instanceof CheckpointObjectsUnavailableError) throw new CheckpointFsError(503, "checkpoint_repo_unavailable", "Checkpoint objects are unavailable.");
    logger.warn("[checkpoint-fs] failed to prepare checkpoint objects", { spaceId, commits, error: errorTelemetry(error) });
    throw new CheckpointFsError(503, "checkpoint_repo_unavailable", "Checkpoint storage is temporarily unavailable.");
  }
  return repoDir;
}

const getCheckpointRepoDir = (spaceId: string) => {
  if (!config.spaceSystemRoot) throw new CheckpointFsError(503, "checkpoint_repo_unavailable", "Checkpoint storage is not configured.");
  const root = resolve(config.spaceSystemRoot);
  const target = resolve(root, spaceId, "repo");
  const rel = relative(root, target);
  if (rel.startsWith("..") || isAbsolute(rel)) throw new CheckpointFsError(400, "path_invalid", "Invalid checkpoint path.");
  return target;
};

const truncate = (value: string, max = 2048) => value.length > max ? value.slice(0, max) : value;

export const runGit = async (repoDir: string, args: string[], maxBytes: number): Promise<GitOutput> => {
  await access(repoDir).catch(() => {
    throw new CheckpointFsError(503, "checkpoint_repo_unavailable", "Checkpoint repository is unavailable.");
  });

  return await new Promise<GitOutput>((resolvePromise, reject) => {
    const child = spawn("git", ["-c", `safe.directory=${repoDir}`, ...args], {
      cwd: repoDir,
      stdio: ["ignore", "pipe", "pipe"],
    });
    const chunks: Buffer[] = [];
    let stdoutBytes = 0;
    let stderr = "";
    let settled = false;
    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      child.kill("SIGKILL");
      reject(new CheckpointFsError(504, "checkpoint_fs_timeout", "Checkpoint file operation timed out."));
    }, GIT_TIMEOUT_MS);

    child.stdout.on("data", (chunk: Buffer) => {
      stdoutBytes += chunk.length;
      if (stdoutBytes > maxBytes && !settled) {
        settled = true;
        clearTimeout(timer);
        child.kill("SIGKILL");
        reject(new CheckpointFsError(413, "checkpoint_blob_too_large", "Checkpoint file is too large."));
        return;
      }
      chunks.push(chunk);
    });
    child.stderr.on("data", (chunk: Buffer) => {
      stderr = truncate(stderr + chunk.toString("utf8"));
    });
    child.on("error", (error) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      reject(error);
    });
    child.on("close", (code) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      if (code !== 0) {
        if (stderr) logger.debug("[checkpoint-fs] git command failed", { repoDir, args, stderr });
        reject(new CheckpointFsError(404, "path_not_found", "File or directory not found."));
        return;
      }
      resolvePromise({ stdout: Buffer.concat(chunks), stderr });
    });
  });
};

export async function getCheckpointForSpace(spaceId: string, checkpointId: string, observation?: CheckpointFsObservation) {
  const resolvedCheckpointId = await resolveCheckpointId(spaceId, checkpointId, observation);
  const [checkpoint] = await observeStage(
    observation,
    "checkpoint_row_lookup",
    () => db.select().from(checkpoints).where(and(eq(checkpoints.id, resolvedCheckpointId), eq(checkpoints.spaceId, spaceId))).limit(1),
    (rows) => ({ found: rows.length > 0 }),
  );
  if (!checkpoint) throw new CheckpointFsError(404, "checkpoint_not_found", "Checkpoint not found.");
  if (observation) {
    observation.resolvedCheckpointId = resolvedCheckpointId;
    observation.commitHash = checkpoint.commitHash;
  }
  return checkpoint;
}

async function resolveCheckpointId(spaceId: string, checkpointId: string, observation?: CheckpointFsObservation) {
  if (checkpointId !== "latest") return checkpointId;
  const [space] = await observeStage(
    observation,
    "checkpoint_id_resolve",
    () => db.select({ headCheckpointId: spaces.headCheckpointId }).from(spaces).where(eq(spaces.id, spaceId)).limit(1),
    (rows) => ({ hasHeadCheckpoint: Boolean(rows[0]?.headCheckpointId) }),
  );
  if (!space?.headCheckpointId) throw new CheckpointFsError(404, "checkpoint_not_found", "Checkpoint not found.");
  return space.headCheckpointId;
}

function parseLsTree(output: Buffer): GitEntry[] {
  return output.toString("utf8").split("\0").flatMap((raw) => {
    const tabIndex = raw.indexOf("\t");
    if (tabIndex < 0) return [];
    const [mode = "", type = "", oid = "", size = ""] = raw.slice(0, tabIndex).trim().split(/\s+/);
    if (type === "blob" && !/^\d+$/.test(size)) throw new CheckpointFsError(503, "checkpoint_repo_unavailable", "Checkpoint objects are unavailable.");
    return [{ mode, type, oid, size: Number.parseInt(size, 10) || 0, path: raw.slice(tabIndex + 1) }];
  });
}

const entryKind = (entry: GitEntry): SpaceFsEntry["type"] => entry.type === "tree" ? "dir" : entry.mode === "120000" ? "symlink" : "file";
const KIND_RANK = { dir: 0, symlink: 1, file: 2 };
const entriesBytes = (entries: GitEntry[]) => entries.reduce((total, entry) => total + entry.path.length + OBJECT_OVERHEAD_BYTES, 0);

async function lsTreePath(repoDir: string, commitHash: string, path: string) {
  const output = await runGit(repoDir, ["--literal-pathspecs", "ls-tree", "-z", "-l", commitHash, "--", path], GIT_ENTRY_MAX_BYTES);
  return parseLsTree(output.stdout).find((record) => record.path === path) ?? null;
}

async function readEntry(repoDir: string, checkpoint: CheckpointRecord, path: string, observation?: CheckpointFsObservation) {
  const { value } = await observeStage(
    observation,
    "entry_resolve",
    () => cached(`entry:${checkpoint.commitHash}:${path}`, async () => {
      const entry = await lsTreePath(repoDir, checkpoint.commitHash, path);
      if (!entry) throw new CheckpointFsError(404, "path_not_found", "File or directory not found.");
      return entry;
    }, () => OBJECT_OVERHEAD_BYTES),
    ({ value: entry, cacheHit }) => ({ cacheHit, objectType: entry.type }),
  );
  return value;
}

async function readTree(repoDir: string, treeOid: string, observation?: CheckpointFsObservation) {
  const { value } = await observeStage(
    observation,
    "tree_read",
    () => cached(`tree:${treeOid}`, async () => {
      const entries = parseLsTree((await runGit(repoDir, ["ls-tree", "-z", "-l", treeOid], GIT_TREE_MAX_BYTES)).stdout);
      return entries.sort((a, b) => KIND_RANK[entryKind(a)] - KIND_RANK[entryKind(b)] || a.path.localeCompare(b.path));
    }, entriesBytes),
    ({ value: entries, cacheHit }) => ({ cacheHit, entryCount: entries.length }),
  );
  return value;
}

async function readBlob(repoDir: string, entry: GitEntry, observation?: CheckpointFsObservation) {
  if (entry.size > GIT_BLOB_MAX_BYTES) throw new CheckpointFsError(413, "checkpoint_blob_too_large", "Checkpoint file is too large.");
  const load = async () => unpooled((await runGit(repoDir, ["cat-file", "blob", entry.oid], GIT_BLOB_MAX_BYTES)).stdout);
  const { value } = await observeStage(
    observation,
    "blob_read",
    async () => entry.size <= BLOB_CACHE_MAX_BYTES ? await cached(`blob:${entry.oid}`, load, (blob) => blob.length) : { value: await load(), cacheHit: false },
    ({ value: blob, cacheHit }) => ({ cacheHit, bytes: blob.length }),
  );
  return value;
}

// Only a missing entry means no assets; a git failure must not be cached as one.
async function loadAssetManifest(repoDir: string, checkpoint: CheckpointRecord): Promise<AssetManifest> {
  let raw: Buffer | null;
  try {
    const entry = await lsTreePath(repoDir, checkpoint.commitHash, ASSET_MANIFEST_PATH);
    raw = entry ? (await runGit(repoDir, ["cat-file", "blob", entry.oid], GIT_BLOB_MAX_BYTES)).stdout : null;
  } catch (error) {
    logger.warn("[checkpoint-fs] failed to read asset manifest", { checkpointId: checkpoint.id, error: errorTelemetry(error) });
    throw new CheckpointFsError(503, "checkpoint_repo_unavailable", "Checkpoint storage is temporarily unavailable.");
  }
  if (!raw) return { assets: new Map(), bytes: 0 };
  try {
    const parsed = JSON.parse(raw.toString("utf8")) as { assets?: Array<{ path: string; sha256: string; size: number; mimeType?: string | null; objectKey: string }> };
    const assets = new Map((parsed.assets ?? []).map((asset) => [asset.path, {
      sha256: asset.sha256,
      size: asset.size,
      mimeType: asset.mimeType ?? null,
      objectKey: asset.objectKey,
    }]));
    return { assets, bytes: raw.length + assets.size * OBJECT_OVERHEAD_BYTES };
  } catch (error) {
    logger.warn("[checkpoint-fs] failed to parse asset manifest", { checkpointId: checkpoint.id, error });
    throw new CheckpointFsError(500, "checkpoint_asset_manifest_invalid", "Checkpoint asset manifest is invalid.");
  }
}

export async function readAssetManifestMap(repoDir: string, checkpoint: CheckpointRecord, observation?: CheckpointFsObservation) {
  const { value } = await observeStage(
    observation,
    "asset_manifest_read",
    () => cached(`manifest:${checkpoint.commitHash}`, () => loadAssetManifest(repoDir, checkpoint), (manifest) => manifest.bytes),
    ({ value: manifest, cacheHit }) => ({ cacheHit, assetCount: manifest.assets.size }),
  );
  return value.assets;
}

const checkpointAssetStorage = () => ({
  endpoint: config.checkpointAssetOssEndpoint,
  publicEndpoint: config.checkpointAssetOssPublicEndpoint,
  region: config.checkpointAssetOssRegion,
  bucket: config.checkpointAssetOssBucket,
  accessKeyId: config.checkpointAssetOssAccessKeyId,
  secretAccessKey: config.checkpointAssetOssSecretAccessKey,
});

function presignCheckpointAsset(objectKey: string, name: string) {
  const storage = checkpointAssetStorage();
  return {
    url: createPresignedGetObjectUrl(storage, objectKey).downloadUrl,
    downloadUrl: createPresignedGetObjectUrl(storage, objectKey, { attachmentName: name }).downloadUrl,
  };
}

// Uses the workspace .gitignore read per request, so a rule added later also hides older checkpoints.
export async function createCheckpointVisibilityFilter(spaceId: string, visibility: SpaceFsVisibility): Promise<SpaceGitignoreFilter | null> {
  return visibility === "filtered" ? await createSpaceGitignoreFilter(getSpaceRoot(spaceId)) : null;
}

async function openCheckpoint(input: { spaceId: string; checkpointId: string }, observation: CheckpointFsObservation) {
  const checkpoint = await getCheckpointForSpace(input.spaceId, input.checkpointId, observation);
  const repoDir = await observeStage(observation, "repo_dir_resolve", () => resolveCheckpointRepo(checkpoint.spaceId, [checkpoint.commitHash]));
  return { checkpoint, repoDir };
}

export async function listCheckpointDirectory(input: { spaceId: string; checkpointId: string; path?: string; pagination?: SpaceFsListOptions; visibility: SpaceFsVisibility }) {
  return await observeCheckpointFs("tree", input, async (observation) => {
    const path = normalizeCheckpointPath(input.path, { allowEmpty: true });
    observation.normalizedPath = path;
    const filter = await createCheckpointVisibilityFilter(input.spaceId, input.visibility);
    if (filter?.isIgnored(path, { isDirectory: true })) throw new CheckpointFsError(404, "path_not_found", "File or directory not found.");

    const { checkpoint, repoDir } = await openCheckpoint(input, observation);
    const [treeOid, assets] = await Promise.all([
      path
        ? readEntry(repoDir, checkpoint, path, observation).then((entry) => {
          if (entry.type !== "tree") throw new CheckpointFsError(400, "not_a_directory", "The selected path is not a directory.");
          return entry.oid;
        })
        : checkpoint.commitHash,
      readAssetManifestMap(repoDir, checkpoint, observation),
    ]);
    const mtimeMs = checkpoint.createdAt?.getTime() ?? 0;
    const entries = (await readTree(repoDir, treeOid, observation)).map((record): SpaceFsEntry => {
      const type = entryKind(record);
      const entryPath = path ? `${path}/${record.path}` : record.path;
      const asset = type === "file" ? assets.get(entryPath) : undefined;
      return {
        name: record.path,
        path: entryPath,
        type,
        size: asset?.size ?? (type === "dir" ? 0 : record.size),
        mimeType: type === "file" ? asset?.mimeType ?? mimeTypeForPath(record.path) : null,
        mtimeMs,
      };
    });
    observation.result = { entryCount: entries.length };

    const shown = filter ? entries.filter((entry) => !filter.isIgnored(entry.path, { isDirectory: entry.type === "dir" })) : entries;
    const tree: SpaceFsTreeResponse = { path, entries: shown };
    return input.pagination
      ? pageDirectory(tree, JSON.stringify([input.spaceId, path]), input.pagination, { version: checkpoint.id })
      : tree;
  });
}

export async function readCheckpointFile(input: { spaceId: string; checkpointId: string; path?: string; visibility: SpaceFsVisibility }): Promise<SpaceFsFileResponse> {
  return await observeCheckpointFs("file", input, async (observation) => {
    const path = normalizeCheckpointPath(input.path, { allowEmpty: false });
    observation.normalizedPath = path;
    const filter = await createCheckpointVisibilityFilter(input.spaceId, input.visibility);
    if (filter?.isIgnored(path)) throw new CheckpointFsError(404, "path_not_found", "File or directory not found.");

    const { checkpoint, repoDir } = await openCheckpoint(input, observation);
    const [entry, assets] = await Promise.all([
      readEntry(repoDir, checkpoint, path, observation),
      readAssetManifestMap(repoDir, checkpoint, observation),
    ]);
    if (entry.type !== "blob") throw new CheckpointFsError(400, "not_a_file", "The selected path is not a file.");
    const name = basename(path);
    const mtimeMs = checkpoint.createdAt?.getTime() ?? 0;

    const asset = assets.get(path);
    if (asset) {
      const signed = await observeStage(observation, "asset_presign", () => presignCheckpointAsset(asset.objectKey, name));
      const mimeType = asset.mimeType ?? mimeTypeForPath(path);
      const kind: SpaceFsFileResponse["kind"] = isTextMime(mimeType) ? "text" : "binary";
      observation.result = { delivery: "url", size: asset.size, kind, mimeType };
      return {
        path,
        name,
        size: asset.size,
        mimeType,
        mtimeMs,
        kind,
        encoding: kind === "text" ? "utf-8" as const : "base64" as const,
        content: "",
        delivery: "url",
        url: signed.url,
        downloadUrl: signed.downloadUrl,
      };
    }

    const blob = await readBlob(repoDir, entry, observation);
    const mimeType = mimeTypeForPath(path);
    const kind: SpaceFsFileResponse["kind"] = isTextMime(mimeType) ? "text" : "binary";
    const content = await observeStage(
      observation,
      "encode_response",
      () => kind === "text" ? blob.toString("utf8") : blob.toString("base64"),
      (value) => ({ encodedBytes: value.length }),
    );
    observation.result = { delivery: "inline", size: blob.length, kind, mimeType };
    return {
      path,
      name,
      size: blob.length,
      mimeType,
      mtimeMs,
      kind,
      encoding: kind === "text" ? "utf-8" as const : "base64" as const,
      content,
      delivery: "inline" as const,
    };
  });
}

export function checkpointFsJsonError(error: unknown) {
  if (error instanceof CheckpointFsError || error instanceof FsPaginationError) {
    return { status: error.status, body: { code: error.code, message: error.message } };
  }
  const message = error instanceof Error ? error.message : "Checkpoint file operation failed.";
  return { status: 500, body: { code: "checkpoint_fs_error", message } };
}

// Drops hidden paths and server storage details from a row's meta unless the viewer has the full file view.
// `diffs` is dropped, not filtered: its stats and per-file maps are unfiltered; the filtered /fs/diff routes serve that data.
export async function redactCheckpointForView<T extends { spaceId: string; meta: unknown }>(checkpoint: T, visibility: SpaceFsVisibility | null): Promise<T> {
  if (visibility === "full" || !checkpoint.meta || typeof checkpoint.meta !== "object") return checkpoint;
  const filter = visibility === "filtered" ? await createCheckpointVisibilityFilter(checkpoint.spaceId, visibility) : null;
  const visible = (path: string) => filter !== null && !filter.isIgnored(path);
  const meta: Record<string, unknown> = { ...(checkpoint.meta as Record<string, unknown>) };
  delete meta.diffs;
  delete meta.paths;
  delete meta.storage;
  if (Array.isArray(meta.warnings)) {
    meta.warnings = meta.warnings.filter((warning) => typeof warning?.path !== "string" || visible(warning.path));
  }
  return { ...checkpoint, meta };
}
