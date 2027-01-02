// In production, /api/spaces/:id/fs/* is routed by the gateway to the
// fs-api deployment. See deploy/fs-api/manifests/httproute.tmpl.yaml.
import { randomUUID } from "node:crypto";
import { createLogger } from "@cohub/infra/logging";
import { buildSpaceFsCopyId, isValidSpaceFsCopyId, type SpaceFsCopyJobSource, type SpaceFsVisibility } from "@cohub/core/space-fs";
import { isUuid } from "@cohub/protocol/identifiers";
import { Hono, type Context } from "hono";
import { parseFsPagination } from "../../fs-pagination.js";
import { bodyLimit } from "hono/body-limit";
import { readFile } from "node:fs/promises";
import { ensureFsCdnManifest, shouldUseFsCdnForMeta } from "../../space-fs-cdn-cache.js";
import { FS_CDN_DOWNLOAD_WAIT_TIMEOUT_MS } from "../../space-fs-cdn-constants.js";
import { cdnDownloadUrl } from "../../space-fs-cdn-policy.js";
import { getOptionalAuth, useAuth, requireValidId, authzDenied, type RequestPrincipal } from "../../lib/middleware.js";
import { jsonWithEtag } from "../../lib/json-etag.js";
import { fileRangeResponse } from "../../lib/file-range.js";
import { readLocalFileTicket } from "../../local-file-urls.js";
import { hasPermission, resolveFileViewVisibility } from "../../permissions.js";
import { getSpacePendingDiffFile, getSpacePendingDiffSummary } from "../../checkpoint-pending-diff.js";
import { checkpointFsJsonError } from "../../checkpoint-fs.js";
import {
  assertSafeRelativePath,
  createSpaceDirectory,
  createSpaceFileExclusive,
  deleteSpaceNode,
  isLocalSpace,
  listSpaceDirectory,
  moveSpaceNode,
  readSpaceFile,
  readSpaceFiles,
  resolveRelayDownload,
  resolveSpaceFileDownload,
  SpaceFsError,
  statSpaceEntry,
  statSpaceFileVersion,
  spaceFsJsonError,
  streamSpaceFile,
  uploadSpaceFiles,
  writeSpaceFile,
} from "../../space-fs-backend.js";
import { buildCreatedDirectoryChanges, buildFileMutationChanges } from "../../space-fs-change.js";
import { dispatchSpaceFsChanged } from "../../space-events.js";
import {
  beginSpaceUploadComplete,
  readSpaceImport,
  saveSpaceImport,
  buildSpaceUploadObjectKey,
  cancelSpaceUploadComplete,
  createPresignedGetUrl,
  createPresignedPutUrl,
  createSpaceUploadId,
  deleteSpaceUploadManifest,
  getSpaceUploadManifest,
  saveSpaceUploadManifest,
  type SpaceUploadDestination,
  type SpaceUploadManifestEntry,
} from "../../space-upload-storage.js";
import { consumeUploadQuota, UploadRateLimitError, uploadRateLimitedResponse } from "../../upload-quota.js";
import { getSpaceFsCopy, startSpaceFsCopy, type SpaceFsCopyState } from "../../space-fs-copy-queue.js";
import { redisCommandClient } from "../../redis.js";
import {
  enqueueSandboxUploadFilesJob,
  startSandboxUploadFilesJob,
  pollSandboxUpload,
  type SandboxBashUploadJobData,
  SandboxUploadConflictError,
  SandboxUploadSizeMismatchError,
  SandboxUploadUnsupportedError,
} from "../../sandbox-bash-queue.js";
import { getTransfer } from "../../transfer-session.js";
import { TransferError } from "../../transfer-storage.js";
import { isAllowedPublicAssetDownloadUrl } from "../../public-asset-storage.js";
import {
  TRANSFER_MULTIPART_THRESHOLD,
  INLINE_WRITE_MAX_BYTES,
  UPLOAD_ERROR_BATCH_TOO_LARGE,
  UPLOAD_ERROR_FILE_TOO_LARGE,
  UPLOAD_ERROR_TOO_MANY_FILES,
  UPLOAD_MAX_BATCH_BYTES,
  UPLOAD_MAX_BATCH_FILES,
  UPLOAD_MAX_FILE_BYTES,
} from "@cohub/protocol";
import {
  isSpaceFsSymlink,
  type SpaceFsCopyOptions,
  type SpaceFsCopySource,
  type SpaceFsCreateUploadInput,
  type SpaceFsCompleteUploadInput,
  type SpaceFsWriteFileInput,
} from "@cohub/protocol/fs";


const logger = createLogger({ serviceName: "cohub-api" });
const router = new Hono<{ Variables: { principal: RequestPrincipal | null } }>();

const MAX_INLINE_WRITE_REQUEST_BYTES = Math.ceil(INLINE_WRITE_MAX_BYTES * 4 / 3) + 256 * 1024;
const UPLOAD_TARGET_STAT_CONCURRENCY = 8;

async function mapWithConcurrency<T, R>(items: T[], concurrency: number, mapper: (item: T, index: number) => Promise<R>) {
  const results = new Array<R>(items.length);
  let nextIndex = 0;
  const workers = Array.from({ length: Math.min(concurrency, items.length) }, async () => {
    while (nextIndex < items.length) {
      const index = nextIndex;
      nextIndex += 1;
      results[index] = await mapper(items[index] as T, index);
    }
  });
  await Promise.all(workers);
  return results;
}

/** Client mutation ids are bounded before they are used in queue job ids. */
const isValidMutationId = (value: unknown) =>
  value === undefined || (typeof value === "string" && value.length <= 128);

/** Strip the internal event-ownership marker before returning a mutation result. */
function withoutExecutedBy<T extends { executedBy?: string }>(value: T) {
  const { executedBy: _executedBy, ...rest } = value;
  return rest;
}

const assertSafeUploadPathPart = (part: string) => {
  if (
    !part ||
    part === "." ||
    part === ".." ||
    part.length > 255 ||
    part.trim() !== part ||
    /[<>:"/\\|?*]/.test(part) ||
    part.split("").some((char) => char.charCodeAt(0) <= 0x1f)
  ) {
    throw new Error("Invalid upload path.");
  }
  return part;
};

const normalizeUploadRelativePath = (input: string) => {
  const raw = assertSafeRelativePath(input, { allowEmpty: false });
  const parts = raw.split("/").map(assertSafeUploadPathPart);
  const normalized = parts.join("/");
  if (normalized.length > 4096) throw new Error("Upload path is too long.");
  return normalized;
};

const normalizeUploadDestination = (input: SpaceFsCreateUploadInput["destination"]): SpaceUploadDestination => {
  if (!input || typeof input !== "object") throw new Error("Upload destination is required.");
  if (input.kind === "workspace") {
    return {
      kind: "workspace",
      targetDir: input.targetDir ? assertSafeRelativePath(input.targetDir, { allowEmpty: true }) : "",
    };
  }
  if (input.kind === "sandbox_tmp") {
    if (input.sessionId != null && input.sessionId !== "" && !requireValidId(input.sessionId)) {
      throw new Error("Invalid upload session.");
    }
    return { kind: "sandbox_tmp", sessionId: input.sessionId || undefined };
  }
  throw new Error("Invalid upload destination.");
};

const buildUploadDestinationRoot = (destination: SpaceUploadDestination, uploadId: string) => {
  if (destination.kind === "sandbox_tmp") return `/tmp/uploads/${uploadId}`;
  return destination.targetDir ? `/workspace/${destination.targetDir}` : "/workspace";
};

const MAX_COPY_SOURCES = 1000;

type CopyRequest = {
  sources: SpaceFsCopySource[];
  destination: string;
  options: SpaceFsCopyOptions;
  mutationId?: string;
};

function normalizeCopyPath(value: string) {
  const path = assertSafeRelativePath(value, { allowEmpty: true }).replace(/\/+$/, "");
  return path === "." ? "" : path;
}

function parseCopyRequest(body: unknown): CopyRequest {
  const invalid = (message: string) => new SpaceFsError(400, "copy_invalid", message);
  if (!body || typeof body !== "object" || Array.isArray(body)) throw invalid("sources and destination are required");
  const input = body as Record<string, unknown>;
  if (!Array.isArray(input.sources) || input.sources.length === 0) throw invalid("sources are required");
  if (input.sources.length > MAX_COPY_SOURCES) throw invalid(`at most ${MAX_COPY_SOURCES} sources per copy`);
  if (typeof input.destination !== "string") throw invalid("destination is required");
  if (!isValidMutationId(input.mutationId)) throw invalid("mutationId is invalid");
  for (const flag of ["recursive", "noClobber", "preserveTimestamps"] as const) {
    if (input[flag] !== undefined && typeof input[flag] !== "boolean") throw invalid(`${flag} must be a boolean`);
  }
  const sources = input.sources.map((source) => {
    const item = source as Partial<SpaceFsCopySource> | null;
    if (!item || typeof item.spaceId !== "string" || !isUuid(item.spaceId) || typeof item.path !== "string") {
      throw invalid("each source needs a space id and a path");
    }
    return { spaceId: item.spaceId, path: normalizeCopyPath(item.path) };
  });
  return {
    sources,
    destination: normalizeCopyPath(input.destination),
    options: {
      recursive: input.recursive === true,
      noClobber: input.noClobber === true,
      preserveTimestamps: input.preserveTimestamps === true,
    },
    mutationId: input.mutationId as string | undefined,
  };
}

function copyStateResponse(c: Context, copyId: string, state: SpaceFsCopyState) {
  if (state.status !== "finished") {
    return c.json({ copyId, status: state.status, ...(state.progress ? { progress: state.progress } : {}) }, 202);
  }
  if (!state.outcome.ok) {
    return c.json({ copyId, code: state.outcome.code, message: state.outcome.message }, state.outcome.status as never);
  }
  return c.json({ copyId, status: "completed", result: state.outcome.result });
}

router.get("/tree", async (c) => {
  const user = getOptionalAuth(c);
  const spaceId = c.req.param("id");
  if (!spaceId || !requireValidId(spaceId)) return c.json({ message: "space not found" }, 404);
  const visibility = await resolveFileViewVisibility(user, spaceId);
  if (!visibility) return authzDenied(c);

  const path = c.req.query("path") ?? "";
  try {
    return c.json(await listSpaceDirectory(spaceId, path, { visibility, ...parseFsPagination(c.req.query()) }));
  } catch (error) {
    const { status, body } = spaceFsJsonError(error);
    return c.json(body, status as never);
  }
});

router.get("/file", async (c) => {
  const user = getOptionalAuth(c);
  const spaceId = c.req.param("id");
  if (!spaceId || !requireValidId(spaceId)) return c.json({ message: "space not found" }, 404);
  const visibility = await resolveFileViewVisibility(user, spaceId);
  if (!visibility) return authzDenied(c);

  const path = c.req.query("path") ?? "";
  const waitMs = Number(c.req.query("waitMs"));
  try {
    const result = await readSpaceFile(spaceId, path, {
      visibility,
      describeSymlink: true,
      stream: c.get("principal")?.type === "user",
      ...(Number.isFinite(waitMs) ? { waitMs: Math.min(Math.max(waitMs, 0), FS_CDN_DOWNLOAD_WAIT_TIMEOUT_MS) } : {}),
    });
    if (isSpaceFsSymlink(result)) return c.json(result);
    if (!("content" in result)) return c.json(result, 202);
    return result.delivery === "url" ? c.json(result) : jsonWithEtag(c, result);
  } catch (error) {
    const { status, body } = spaceFsJsonError(error);
    return c.json(body, status as never);
  }
});

router.get("/stat", async (c) => {
  const user = getOptionalAuth(c);
  const spaceId = c.req.param("id");
  if (!spaceId || !requireValidId(spaceId)) return c.json({ message: "space not found" }, 404);
  const visibility = await resolveFileViewVisibility(user, spaceId);
  if (!visibility) return authzDenied(c);

  try {
    const entry = await statSpaceEntry(spaceId, c.req.query("path") ?? "", { visibility });
    if (!entry) return c.json({ code: "path_not_found", message: "File or directory not found." }, 404);
    return c.json(entry);
  } catch (error) {
    const { status, body } = spaceFsJsonError(error);
    return c.json(body, status as never);
  }
});

// Pending workspace changes vs head checkpoint (create-save preview).
router.get("/diff", async (c) => {
  const user = getOptionalAuth(c);
  const spaceId = c.req.param("id");
  if (!spaceId || !requireValidId(spaceId)) return c.json({ message: "space not found" }, 404);
  // Full file.view only — filtered guests must not enumerate ignored paths via pending diff.
  if (!(await hasPermission(user, "file.view", { spaceId }))) return authzDenied(c);

  try {
    return c.json(await getSpacePendingDiffSummary(spaceId));
  } catch (error) {
    const { status, body } = checkpointFsJsonError(error);
    return c.json(body, status as never);
  }
});

router.get("/diff/file", async (c) => {
  const user = getOptionalAuth(c);
  const spaceId = c.req.param("id");
  if (!spaceId || !requireValidId(spaceId)) return c.json({ message: "space not found" }, 404);
  if (!(await hasPermission(user, "file.view", { spaceId }))) return authzDenied(c);

  const path = c.req.query("path") ?? "";
  if (!path) return c.json({ code: "path_invalid", message: "path is required" }, 400);

  try {
    return c.json(await getSpacePendingDiffFile(spaceId, path));
  } catch (error) {
    const { status, body } = checkpointFsJsonError(error);
    return c.json(body, status as never);
  }
});

router.post("/files", async (c) => {
  const user = getOptionalAuth(c);
  const spaceId = c.req.param("id");
  if (!spaceId || !requireValidId(spaceId)) return c.json({ message: "space not found" }, 404);
  const visibility = await resolveFileViewVisibility(user, spaceId);
  if (!visibility) return authzDenied(c);

  const body = await c.req.json<{ paths: string[] }>().catch(() => null);
  if (!Array.isArray(body?.paths)) return c.json({ message: "paths are required" }, 400);
  try {
    return c.json(await readSpaceFiles(spaceId, body.paths, { visibility, stream: c.get("principal")?.type === "user" }));
  } catch (error) {
    const { status, body: errBody } = spaceFsJsonError(error);
    return c.json(errBody, status as never);
  }
});

router.on(["PUT", "POST"], "/file", bodyLimit({
  maxSize: MAX_INLINE_WRITE_REQUEST_BYTES,
  onError: (c) => c.json({ message: "file exceeds 10MB limit" }, 413),
}), async (c) => {
  const user = useAuth(c);
  if (user instanceof Response) return user;
  const spaceId = c.req.param("id");
  if (!spaceId || !requireValidId(spaceId)) return c.json({ message: "space not found" }, 404);
  if (!(await hasPermission(user, "file.edit", { spaceId }))) return authzDenied(c);

  const body = await c.req.json<SpaceFsWriteFileInput & { exclusive?: boolean }>().catch(() => null);
  if (
    !body || typeof body.path !== "string" || !body.path || typeof body.content !== "string" ||
    (body.encoding !== "utf-8" && body.encoding !== "base64")
  ) {
    return c.json({ message: "path, content and encoding are required" }, 400);
  }
  const { path, content, encoding, expected, mutationId, exclusive = c.req.method === "POST" } = body;
  if (typeof exclusive !== "boolean" || (c.req.method === "POST" && !exclusive)) {
    return c.json({ message: "invalid exclusive flag" }, 400);
  }
  if (
    expected !== undefined &&
    (exclusive || !expected || !Number.isFinite(expected.mtimeMs) || !Number.isFinite(expected.size) || expected.size < 0)
  ) {
    return c.json({ message: "expected file version is invalid" }, 400);
  }
  if (!isValidMutationId(mutationId)) {
    return c.json({ message: "mutationId is invalid" }, 400);
  }
  // Cap both the encoded string and the decoded payload: base64 decoding
  // ignores whitespace, so a huge whitespace-only string would otherwise
  // bypass the decoded-size check and reach Redis in full.
  const rawBytes = Buffer.byteLength(content, "utf8");
  if (rawBytes > INLINE_WRITE_MAX_BYTES * 2) {
    return c.json({ message: "file exceeds 10MB limit" }, 413);
  }
  const writeBytes = encoding === "base64" ? Buffer.from(content, "base64").length : rawBytes;
  if (writeBytes > INLINE_WRITE_MAX_BYTES) {
    return c.json({ message: "file exceeds 10MB limit" }, 413);
  }
  try {
    const input = { path, content, encoding, mutationId };
    const result = exclusive
      ? await createSpaceFileExclusive(spaceId, input)
      : await writeSpaceFile(spaceId, { ...input, expected });
    // The sandbox watcher owns realtime and hooks; the API only performs CDN invalidation here.
    const changes = buildFileMutationChanges(result);
    await dispatchSpaceFsChanged(spaceId, {
      source: "api-fs",
      mutationId,
      changes,
    }, result.executedBy === "sandbox" ? { skipHooks: true, skipRealtime: true } : undefined)
      .catch((error) => logger.error("[SpaceFS] failed to publish file-system change", error));
    return c.json(withoutExecutedBy(result));
  } catch (error) {
    const { status, body: errBody } = spaceFsJsonError(error);
    return c.json(errBody, status as never);
  }
});

router.post("/dir", async (c) => {
  const user = useAuth(c);
  if (user instanceof Response) return user;
  const spaceId = c.req.param("id");
  if (!spaceId || !requireValidId(spaceId)) return c.json({ message: "space not found" }, 404);
  if (!(await hasPermission(user, "file.edit", { spaceId }))) return authzDenied(c);

  const body = await c.req.json<{ path: string; mutationId?: string }>().catch(() => null);
  if (!body?.path) return c.json({ message: "path is required" }, 400);
  if (!isValidMutationId(body.mutationId)) return c.json({ message: "mutationId is invalid" }, 400);
  try {
    const result = await createSpaceDirectory(spaceId, body.path, body.mutationId);
    if (result.createdDirs.length > 0) {
      await dispatchSpaceFsChanged(spaceId, {
        source: "api-fs",
        mutationId: body.mutationId,
        changes: buildCreatedDirectoryChanges(result.createdDirs).map((change) =>
          change.path === result.path ? { ...change, mtimeMs: result.mtimeMs } : change),
      }, result.executedBy === "sandbox" ? { skipHooks: true, skipRealtime: true } : undefined)
        .catch((error) => logger.error("[SpaceFS] failed to publish file-system change", error));
    }
    return c.json(withoutExecutedBy(result));
  } catch (error) {
    const { status, body: errBody } = spaceFsJsonError(error);
    return c.json(errBody, status as never);
  }
});

router.delete("/node", async (c) => {
  const user = useAuth(c);
  if (user instanceof Response) return user;
  const spaceId = c.req.param("id");
  if (!spaceId || !requireValidId(spaceId)) return c.json({ message: "space not found" }, 404);
  if (!(await hasPermission(user, "file.edit", { spaceId }))) return authzDenied(c);

  const rawPath = c.req.query("path") ?? "";
  const recursive = c.req.query("recursive") === "true";
  const mutationId = c.req.query("mutationId");
  if (!isValidMutationId(mutationId)) return c.json({ message: "mutationId is invalid" }, 400);
  try {
    const path = assertSafeRelativePath(rawPath);
    const result = await deleteSpaceNode(spaceId, path, recursive, mutationId);
    await dispatchSpaceFsChanged(spaceId, {
      source: "api-fs",
      mutationId,
      changes: [{ path: result.path, kind: "delete", nodeType: result.nodeType === "symlink" ? "unknown" : result.nodeType }],
    }, result.executedBy === "sandbox" ? { skipHooks: true, skipRealtime: true } : undefined)
      .catch((error) => logger.error("[SpaceFS] failed to publish file-system change", error));
    return c.json(withoutExecutedBy(result));
  } catch (error) {
    const { status, body: errBody } = spaceFsJsonError(error);
    return c.json(errBody, status as never);
  }
});

router.post("/move", async (c) => {
  const user = useAuth(c);
  if (user instanceof Response) return user;
  const spaceId = c.req.param("id");
  if (!spaceId || !requireValidId(spaceId)) return c.json({ message: "space not found" }, 404);
  if (!(await hasPermission(user, "file.edit", { spaceId }))) return authzDenied(c);

  const body = await c.req.json<unknown>().catch(() => null);
  if (!body || typeof body !== "object" || Array.isArray(body)) return c.json({ message: "fromPath and toPath are required" }, 400);
  const input = body as Record<string, unknown>;
  if (typeof input.fromPath !== "string" || typeof input.toPath !== "string") return c.json({ message: "fromPath and toPath are required" }, 400);
  if (!isValidMutationId(input.mutationId)) return c.json({ message: "mutationId is invalid" }, 400);
  try {
    const move = {
      fromPath: assertSafeRelativePath(input.fromPath),
      toPath: assertSafeRelativePath(input.toPath),
      mutationId: input.mutationId as string | undefined,
    };
    const result = await moveSpaceNode(spaceId, move);
    await dispatchSpaceFsChanged(spaceId, {
      source: "api-fs",
      mutationId: move.mutationId,
      changes: [
        ...buildCreatedDirectoryChanges(result.createdDirs),
        { path: result.toPath, oldPath: result.fromPath, kind: "rename", nodeType: result.nodeType === "symlink" ? "unknown" : result.nodeType },
      ],
    }, result.executedBy === "sandbox" ? { skipHooks: true, skipRealtime: true } : undefined)
      .catch((error) => logger.error("[SpaceFS] failed to publish file-system change", error));
    return c.json(withoutExecutedBy(result));
  } catch (error) {
    const { status, body: errBody } = spaceFsJsonError(error);
    return c.json(errBody, status as never);
  }
});

// Staged on the shared volume by the system worker, installed by the target sandbox.
router.post("/copy", async (c) => {
  const user = useAuth(c);
  if (user instanceof Response) return user;
  const spaceId = c.req.param("id");
  if (!spaceId || !requireValidId(spaceId)) return c.json({ message: "space not found" }, 404);
  if (!(await hasPermission(user, "file.edit", { spaceId }))) return authzDenied(c);

  let request: CopyRequest;
  try {
    request = parseCopyRequest(await c.req.json<unknown>().catch(() => null));
  } catch (error) {
    const { status, body } = spaceFsJsonError(error);
    return c.json(body, status as never);
  }

  const visibilities = new Map<string, SpaceFsVisibility>();
  for (const sourceSpaceId of new Set(request.sources.map((source) => source.spaceId))) {
    const visibility = await resolveFileViewVisibility(user, sourceSpaceId);
    if (!visibility) return authzDenied(c);
    visibilities.set(sourceSpaceId, visibility);
  }
  const providers = await Promise.all([spaceId, ...visibilities.keys()].map(isLocalSpace));
  if (providers.some(Boolean)) {
    return c.json({ code: "copy_unsupported", message: "copying files with local spaces is not supported yet" }, 400);
  }

  const sources: SpaceFsCopyJobSource[] = request.sources.map((source) => ({
    ...source,
    visibility: visibilities.get(source.spaceId) as SpaceFsVisibility,
  }));
  const job = { actorUserId: user.uuid, targetSpaceId: spaceId, sources, destination: request.destination, options: request.options };
  const copyId = buildSpaceFsCopyId({ ...job, mutationId: request.mutationId ?? randomUUID() });
  try {
    return copyStateResponse(c, copyId, await startSpaceFsCopy({ ...job, copyId }));
  } catch (error) {
    logger.error("[space-fs] failed to start copy", error, { spaceId, copyId, sources: sources.length });
    return c.json({ code: "copy_failed", message: "failed to copy files" }, 500);
  }
});

router.get("/copies/:copyId", async (c) => {
  const user = useAuth(c);
  if (user instanceof Response) return user;
  const spaceId = c.req.param("id");
  const copyId = c.req.param("copyId");
  if (!spaceId || !requireValidId(spaceId)) return c.json({ message: "space not found" }, 404);
  if (!copyId || !isValidSpaceFsCopyId(copyId)) return c.json({ code: "copy_not_found", message: "copy not found" }, 404);
  if (!(await hasPermission(user, "file.edit", { spaceId }))) return authzDenied(c);

  const waitMs = Number(c.req.query("waitMs") ?? 0);
  const state = await getSpaceFsCopy({ targetSpaceId: spaceId, copyId, actorUserId: user.uuid }, Number.isFinite(waitMs) ? waitMs : 0);
  if (!state) return c.json({ code: "copy_not_found", message: "copy not found" }, 404);
  return copyStateResponse(c, copyId, state);
});

const attachment = (name: string) => `attachment; filename*=UTF-8''${encodeURIComponent(name)}`;

router.get("/stream", async (c) => {
  const spaceId = c.req.param("id");
  if (!spaceId || !requireValidId(spaceId)) return c.json({ message: "space not found" }, 404);
  const ticket = readLocalFileTicket(spaceId, c.req.query("ticket") ?? "");
  if (!ticket) return c.json({ message: "invalid or expired file link" }, 403);
  try {
    const file = await resolveSpaceFileDownload(spaceId, ticket.path, { visibility: "full", version: ticket.version });
    if (file.kind !== "local") return c.json({ message: "file not found" }, 404);
    const inline = c.req.query("download") !== "1" && /^(audio|video)\//.test(file.mimeType ?? "");
    return fileRangeResponse(c, file, {
      "cache-control": "private, no-store",
      "content-security-policy": "sandbox",
      "x-content-type-options": "nosniff",
      "content-disposition": inline ? "inline" : attachment(file.name),
    });
  } catch (error) {
    const { status, body } = spaceFsJsonError(error);
    return c.json(body, status as never);
  }
});

router.get("/download", async (c) => {
  const user = getOptionalAuth(c);
  const spaceId = c.req.param("id");
  if (!spaceId || !requireValidId(spaceId)) return c.json({ message: "space not found" }, 404);
  const visibility = await resolveFileViewVisibility(user, spaceId);
  if (!visibility) return authzDenied(c);

  const path = c.req.query("path") ?? "";
  try {
    const relayed = await resolveRelayDownload(spaceId, path, { visibility });
    if (relayed) return c.redirect(relayed, 302);
    const download = await resolveSpaceFileDownload(spaceId, path, { visibility });
    if (download.kind === "local") {
      return fileRangeResponse(c, download, {
        "cache-control": "private, no-store",
        "content-disposition": attachment(download.name),
      });
    }
    const info = await streamSpaceFile(spaceId, path, { visibility });
    const meta = {
      spaceId,
      path: info.path,
      name: info.name,
      size: info.size,
      mimeType: info.mimeType,
      mtimeMs: info.mtimeMs,
    };
    if (shouldUseFsCdnForMeta(meta)) {
      const manifest = await ensureFsCdnManifest(meta, "download_miss", FS_CDN_DOWNLOAD_WAIT_TIMEOUT_MS);
      if (!manifest) return c.json({ message: "file is preparing", retryAfterMs: 2000 }, 202);
      return c.redirect(cdnDownloadUrl(manifest.url), 302);
    }
    const buffer = await readFile(info.target);
    return c.body(new Uint8Array(buffer), 200, {
      "content-type": info.mimeType ?? "application/octet-stream",
      "content-disposition": attachment(info.name),
    });
  } catch (error) {
    const { status, body: errBody } = spaceFsJsonError(error);
    return c.json(errBody, status as never);
  }
});


router.post("/uploads", async (c) => {
  const user = useAuth(c);
  if (user instanceof Response) return user;
  const spaceId = c.req.param("id");
  if (!spaceId || !requireValidId(spaceId)) return c.json({ message: "space not found" }, 404);
  if (!(await hasPermission(user, "file.edit", { spaceId }))) return authzDenied(c);

  const body = await c.req.json<SpaceFsCreateUploadInput>().catch(() => null);
  if (!body?.entries?.length) return c.json({ message: "entries are required" }, 400);
  if (body.entries.length > UPLOAD_MAX_BATCH_FILES) return c.json({ code: UPLOAD_ERROR_TOO_MANY_FILES, message: "too many files" }, 413);

  const uploadId = createSpaceUploadId();
  const seenIds = new Set<string>();
  const seenPaths = new Set<string>();
  const entries: SpaceUploadManifestEntry[] = [];
  let totalBytes = 0;

  try {
    const destination = normalizeUploadDestination(body.destination);
    for (const entry of body.entries) {
      if (typeof entry.id !== "string" || !/^[a-zA-Z0-9_-]{1,80}$/.test(entry.id) || seenIds.has(entry.id)) {
        return c.json({ message: "entry ids must be unique safe strings" }, 400);
      }
      seenIds.add(entry.id);
      if (typeof entry.name !== "string" || entry.name.length === 0 || entry.name.length > 255) {
        return c.json({ message: "invalid file name" }, 400);
      }
      if (typeof entry.relativePath !== "string" || entry.relativePath.length === 0 || entry.relativePath.length > 4096) {
        return c.json({ message: "invalid upload path" }, 400);
      }
      if (!Number.isSafeInteger(entry.size) || entry.size < 0 || entry.size > UPLOAD_MAX_FILE_BYTES) {
        return c.json({ code: UPLOAD_ERROR_FILE_TOO_LARGE, message: "file too large" }, 413);
      }
      if (entry.mimeType != null && (typeof entry.mimeType !== "string" || entry.mimeType.length > 255)) {
        return c.json({ message: "invalid mime type" }, 400);
      }
      const downloadUrl =
        typeof entry.downloadUrl === "string" && entry.downloadUrl.trim()
          ? entry.downloadUrl.trim()
          : null;
      if (downloadUrl && !isAllowedPublicAssetDownloadUrl(downloadUrl)) {
        return c.json({ message: "invalid download url" }, 400);
      }
      totalBytes += entry.size;
      if (totalBytes > UPLOAD_MAX_BATCH_BYTES) return c.json({ code: UPLOAD_ERROR_BATCH_TOO_LARGE, message: "upload too large" }, 413);
      const relativePath = normalizeUploadRelativePath(entry.relativePath || entry.name);
      if (seenPaths.has(relativePath)) return c.json({ message: "duplicate upload path" }, 400);
      seenPaths.add(relativePath);
      const name = relativePath.split("/").at(-1) ?? entry.name;
      entries.push({
        id: entry.id,
        name,
        relativePath,
        size: entry.size,
        mimeType: entry.mimeType ?? null,
        ...(downloadUrl
          ? { downloadUrl }
          : { objectKey: buildSpaceUploadObjectKey({ spaceId, uploadId, entryId: entry.id }),
              ...(body.resumable === true && entry.size > TRANSFER_MULTIPART_THRESHOLD ? { transferId: randomUUID() } : {}) }),
      });
    }

    // Capture the destination baseline before the client uploads the object;
    // the async materializer uses it to reject a late overwrite.
    if (destination.kind === "workspace") {
      const targetDir = destination.targetDir ?? "";
      const targetVersions = await mapWithConcurrency(entries, UPLOAD_TARGET_STAT_CONCURRENCY, (entry) => {
        const targetPath = targetDir ? `${targetDir}/${entry.relativePath}` : entry.relativePath;
        return statSpaceFileVersion(spaceId, targetPath);
      });
      for (const [index, entry] of entries.entries()) {
        entry.targetVersion = targetVersions[index];
      }
    }

    const credits = new Map<string, number>();
    if (destination.kind === "sandbox_tmp") {
      const candidates = body.entries.filter(e => e.downloadUrl && isUuid(e.transferId));
      await mapWithConcurrency(candidates, UPLOAD_TARGET_STAT_CONCURRENCY, async entry => {
        if (!entry.transferId) return;
        const t = await getTransfer(user.uuid, entry.transferId).catch(error => {
          if (error instanceof TransferError && error.code === "upload_cancelled") return null;
          throw error;
        });
        if (t?.result?.purpose === "chat_attachment" && t.result.publicUrl === entry.downloadUrl && t.size === entry.size) {
          credits.set(t.id, t.size);
        }
      });
    }
    await consumeUploadQuota(redisCommandClient, user.uuid, { entryCount: entries.length, totalBytes, credits });

    const planned = entries.map((entry) => {
      if (entry.transferId) return { id: entry.id, transferId: entry.transferId };
      if (entry.downloadUrl) {
        return { id: entry.id, downloadUrl: entry.downloadUrl };
      }
      const signed = createPresignedPutUrl(entry.objectKey as string, entry.mimeType, entry.size);
      return { id: entry.id, objectKey: entry.objectKey, uploadUrl: signed.uploadUrl, headers: signed.headers };
    });
    const expiresAt = new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString();
    await saveSpaceUploadManifest({
      uploadId,
      spaceId,
      userId: user.uuid,
      destination,
      entries,
      createdAt: new Date().toISOString(),
      expiresAt,
    });
    return c.json({ uploadId, expiresAt, entries: planned });
  } catch (error) {
    if (error instanceof UploadRateLimitError) return uploadRateLimitedResponse(c, error);
    if (error instanceof SpaceFsError || (error instanceof Error && (error.name === "SandboxOfflineError" || "errno" in error))) {
      const mapped = spaceFsJsonError(error);
      return c.json(mapped.body, mapped.status as never);
    }
    const message = error instanceof Error ? error.message.toLowerCase().replace(/\.$/, "") : "failed to create upload";
    return c.json({ message }, 400);
  }
});

router.get("/uploads/:uploadId/status", async c => {
  const user = useAuth(c);
  if (user instanceof Response) return user;
  const spaceId = c.req.param("id");
  const uploadId = c.req.param("uploadId");
  if (!spaceId || !requireValidId(spaceId) || !isUuid(uploadId)) return c.json({ message: "upload not found" }, 404);
  if (!(await hasPermission(user, "file.edit", { spaceId }))) return authzDenied(c);
  const record = await readSpaceImport(spaceId, uploadId, user.uuid);
  c.header("Cache-Control", "no-store");
  if (!record) return c.json({ message: "upload not found" }, 404);
  if ("result" in record) return c.json(record.result);
  try {
    const result = await pollSandboxUpload(record.jobId, 5_000);
    if (!result) {
      const latest = await readSpaceImport(spaceId, uploadId, user.uuid);
      if (latest && "result" in latest) return c.json(latest.result);
      return c.json({ code: "upload_expired", message: "upload expired" }, 410);
    }
    if ("phase" in result) return c.json(result, 202);
    if ("failure" in result) {
      const message = result.failure;
      if (message.startsWith("upload_size_mismatch:")) return c.json({ code: "upload_size_mismatch", message: "uploaded file size does not match" }, 422);
      if (message.startsWith("upload_conflict:")) return c.json({ code: "upload_conflict", message: "upload target changed while uploading" }, 409);
      if (message.startsWith("sandbox_unsupported:")) return c.json({ code: "sandbox_unsupported", message: "sandbox upgrade required" }, 503);
      return c.json({ code: "upload_import_failed", message: "failed to import files" }, 500);
    }
    const response = { ok: true as const, uploaded: result.uploaded };
    await saveSpaceImport(spaceId, uploadId, { userId: user.uuid, result: response }).catch(error => {
      logger.warn("[space-fs] failed to cache upload receipt", { spaceId, uploadId, error });
    });
    return c.json(response);
  } catch (error) {
    logger.warn("[space-fs] upload status unavailable", { spaceId, uploadId, error });
    return c.json({ code: "upload_status_unavailable", message: "upload status unavailable" }, 503);
  }
});

router.post("/uploads/:uploadId/complete", async (c) => {
  const user = useAuth(c);
  if (user instanceof Response) return user;
  const spaceId = c.req.param("id");
  const uploadId = c.req.param("uploadId");
  if (!spaceId || !requireValidId(spaceId)) return c.json({ message: "space not found" }, 404);
  if (!uploadId || !requireValidId(uploadId)) return c.json({ message: "upload not found" }, 404);
  if (!(await hasPermission(user, "file.edit", { spaceId }))) return authzDenied(c);

  const body = await c.req.json<SpaceFsCompleteUploadInput>().catch(() => null);
  if (!body?.entries?.length || !Array.isArray(body.entries)) return c.json({ message: "entries are required" }, 400);
  if (body.entries.some((entry) => typeof entry.id !== "string")) return c.json({ message: "invalid entries" }, 400);
  const asyncImport = c.req.query("async") === "1";
  const manifest = await getSpaceUploadManifest(spaceId, uploadId);
  if (!manifest || manifest.userId !== user.uuid) return c.json({ message: "upload not found" }, 404);
  if (asyncImport) {
    const ids = new Set(body.entries.map(entry => entry.id));
    if (ids.size !== manifest.entries.length || manifest.entries.some(entry => !ids.has(entry.id))) {
      return c.json({ code: "upload_incomplete", message: "async import requires the full batch" }, 409);
    }
  }
  const completeState = await beginSpaceUploadComplete(spaceId, uploadId);
  if (!completeState.acquired) {
    if (asyncImport && completeState.started) return c.json({ phase: "queued" }, 202);
    return c.json({ code: "upload_busy", message: "upload is already being completed" }, 409);
  }

  try {
    const completedIds = new Set(body.entries.map((entry) => entry.id));
    const entries = manifest.entries.filter((entry) => completedIds.has(entry.id));
    if (entries.length === 0) {
      await cancelSpaceUploadComplete(spaceId, uploadId);
      return c.json({ message: "no completed entries" }, 400);
    }
    if (manifest.destination.kind === "workspace" && entries.some((entry) => !entry.targetVersion)) {
      await cancelSpaceUploadComplete(spaceId, uploadId);
      return c.json({ code: "upload_conflict", message: "upload target version is unavailable; upload the file again" }, 409);
    }

    const destinationRoot = buildUploadDestinationRoot(manifest.destination, manifest.uploadId);
    const sessionId =
      manifest.destination.kind === "sandbox_tmp"
        ? (manifest.destination.sessionId || `upload:${uploadId}`)
        : `upload:${uploadId}`;
    for (const entry of entries) {
      if (!entry.transferId) continue;
      const transfer = await getTransfer(user.uuid, entry.transferId);
      if (!transfer?.result || transfer.key !== entry.objectKey) {
        await cancelSpaceUploadComplete(spaceId, uploadId);
        return c.json({ code: "upload_incomplete", message: "upload incomplete" }, 409);
      }
    }
    const job: SandboxBashUploadJobData = {
      spaceId,
      sessionId,
      uploadId,
      destinationRoot,
      ...(manifest.destination.kind === "workspace" ? { materialize: "atomic" as const } : {}),
      files: entries.map((entry) => {
        const rawUrl = entry.downloadUrl
          ? entry.downloadUrl
          : createPresignedGetUrl(entry.objectKey as string).downloadUrl;
        return {
          relativePath: entry.relativePath,
          name: entry.name,
          size: entry.size,
          mimeType: entry.mimeType,
          downloadUrl: rawUrl,
          targetVersion: entry.targetVersion,
        };
      }),
    };
    if (asyncImport) {
      const started = await startSandboxUploadFilesJob({ ...job, importUserId: user.uuid });
      if (!started.id) throw new Error("Missing upload job id");
      await saveSpaceImport(spaceId, uploadId, { userId: user.uuid, jobId: started.id });
      return c.json({ phase: "queued" }, 202);
    }
    const result = await enqueueSandboxUploadFilesJob(job);
    await deleteSpaceUploadManifest(spaceId, uploadId);
    return c.json({
      ok: true,
      uploaded: result.uploaded,
    });
  } catch (error) {
    await cancelSpaceUploadComplete(spaceId, uploadId);
    if (error instanceof TransferError) return c.json({ code: error.code, message: error.message }, error.status as never);
    if (error instanceof SandboxUploadSizeMismatchError) {
      return c.json({ code: "upload_size_mismatch", message: "uploaded file size does not match" }, 422);
    }
    if (error instanceof SandboxUploadConflictError) {
      return c.json({ code: "upload_conflict", message: "upload target changed while uploading" }, 409);
    }
    if (error instanceof SandboxUploadUnsupportedError) {
      return c.json({ code: "sandbox_unsupported", message: "sandbox must be upgraded before this upload can be completed" }, 503);
    }
    logger.error("[space-fs] failed to complete upload", error, {
      spaceId,
      uploadId,
      requestedEntries: body.entries.length,
    });
    return c.json({ message: "failed to complete upload" }, 500);
  }
});

router.post("/upload", async (c) => {
  const user = useAuth(c);
  if (user instanceof Response) return user;
  const spaceId = c.req.param("id");
  if (!spaceId || !requireValidId(spaceId)) return c.json({ message: "space not found" }, 404);
  if (!(await hasPermission(user, "file.edit", { spaceId }))) return authzDenied(c);

  const dir = c.req.query("dir") ?? "";
  const formData = await c.req.formData().catch(() => null);
  if (!formData) return c.json({ message: "multipart/form-data required" }, 400);

  const fileEntries = formData.getAll("files");
  const files = fileEntries.filter((e): e is File => e instanceof File);
  if (files.length === 0) return c.json({ message: "at least one file is required" }, 400);

  try {
    const result = await uploadSpaceFiles(spaceId, files, dir);
    if (result.uploaded.length > 0 || (result.createdDirs?.length ?? 0) > 0) {
      const changes = [
        ...buildCreatedDirectoryChanges(result.createdDirs),
        ...result.uploaded.flatMap((file) => buildFileMutationChanges({
          ...file,
          created: file.created !== false,
        })),
      ];
      await dispatchSpaceFsChanged(spaceId, {
        source: "api-fs",
        changes,
      }).catch((error) => logger.error("[SpaceFS] failed to publish file-system change", error));
    }
    return c.json(result);
  } catch (error) {
    const { status, body } = spaceFsJsonError(error);
    return c.json(body, status as never);
  }
});

export default router;
