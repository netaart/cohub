import {
  assertSafeRelativePath,
  createSandboxSpaceFs,
  mimeTypeForPath,
  SpaceFsError,
  toSpaceFsError,
  type SpaceFsListOptions,
  type SpaceFsMoveInput,
  type SpaceFsTreePage,
  type SpaceFsTreeResponse,
  type SpaceFsWriteFileInput,
} from "@cohub/protocol/fs";
import { INLINE_UPLOAD_MAX_FILES, LOCAL_SANDBOX_UPLOAD_MAX_FILE_BYTES } from "@cohub/protocol";
import type { SpaceFsVisibility } from "@cohub/core/space-fs";
import { FsPaginationError, pageDirectory } from "./fs-pagination.js";
import type { RangeFile } from "./lib/file-range.js";
import { localFileUrls } from "./local-file-urls.js";
import { callSandboxRpc, getSandboxCapabilities, SandboxOfflineError } from "./space-sandbox-rpc.js";
import { getSpaceSandboxBySpaceId } from "./space-sandboxes.js";

// Local-sandbox filesystem backend. Mirrors the direct (PVC) backend's public
// surface so routes stay provider-agnostic, but every operation is served over
// the sandbox RPC relay against the user's machine, through the same mapping
// the machine's own clients use over its loopback API.

// Local spaces are owner-only (M1), so the owner always gets full visibility.
// Filtered visibility has no meaningful server-side enforcement here yet.
function assertFullVisibility(visibility: SpaceFsVisibility = "full") {
  if (visibility === "filtered") {
    throw new SpaceFsError(403, "forbidden", "Filtered file access is not available for local sandboxes.");
  }
}

function sandboxFs(spaceId: string, { scope, stream, machineId }: { scope?: string; stream?: boolean; machineId?: string | null } = {}) {
  return createSandboxSpaceFs({
    streamUrls: stream ? (path, version) => localFileUrls(spaceId, path, version, machineId) : undefined,
    call: (method, params, options) => callSandboxRpc(spaceId, method, params, options),
    features: () => getSandboxCapabilities(spaceId),
    pageLegacy: (tree, options, truncated) => pageDirectory(tree, scope ?? spaceId, options, { truncated }),
  });
}

async function guard<T>(operation: Promise<T>): Promise<T> {
  try {
    return await operation;
  } catch (error) {
    if (error instanceof SpaceFsError || error instanceof FsPaginationError || error instanceof SandboxOfflineError) throw error;
    throw new SpaceFsError(500, "space_fs_error", "space file operation failed");
  }
}

export function listSpaceDirectory(
  spaceId: string,
  path = "",
  options?: { visibility?: SpaceFsVisibility } & Partial<SpaceFsListOptions>,
): Promise<SpaceFsTreeResponse | SpaceFsTreePage> {
  const visibility = options?.visibility ?? "full";
  assertFullVisibility(visibility);
  const pagination = options?.pagination ? { ...options, pagination: true as const } : undefined;
  const scope = JSON.stringify([spaceId, path, visibility]);
  return guard(sandboxFs(spaceId, { scope }).list(path, pagination));
}

type ReadOptions = { visibility?: SpaceFsVisibility; stream?: boolean };

/** Stream links need to know whether a machine serves the Space. */
async function streamingFs(spaceId: string, options?: ReadOptions) {
  const machineId = options?.stream ? (await getSpaceSandboxBySpaceId(spaceId))?.machineId : null;
  return sandboxFs(spaceId, { ...options, machineId });
}

export async function readSpaceFile(spaceId: string, path: string, options?: ReadOptions) {
  assertFullVisibility(options?.visibility);
  return guard((await streamingFs(spaceId, options)).read(path));
}

export function statSpaceEntry(spaceId: string, path: string, options?: { visibility?: SpaceFsVisibility }) {
  assertFullVisibility(options?.visibility);
  return guard(sandboxFs(spaceId).stat(path));
}

export async function readSpaceFiles(spaceId: string, paths: string[], options?: ReadOptions) {
  assertFullVisibility(options?.visibility);
  return guard((await streamingFs(spaceId, options)).readMany(paths));
}

export function statSpaceFileVersion(spaceId: string, path: string) {
  return guard(sandboxFs(spaceId).statVersion(path));
}

export function writeSpaceFile(spaceId: string, input: SpaceFsWriteFileInput) {
  return guard(sandboxFs(spaceId).write(input));
}

export function createSpaceFileExclusive(spaceId: string, input: SpaceFsWriteFileInput) {
  return guard(sandboxFs(spaceId).create(input));
}

export function createSpaceDirectory(spaceId: string, path: string) {
  return guard(sandboxFs(spaceId).mkdir(path));
}

export function deleteSpaceNode(spaceId: string, path: string, recursive = false) {
  return guard(sandboxFs(spaceId).remove(path, recursive));
}

export function moveSpaceNode(spaceId: string, input: SpaceFsMoveInput) {
  return guard(sandboxFs(spaceId).move(input));
}

export function uploadSpaceFiles(spaceId: string, files: File[], targetDir: string) {
  return guard(sandboxFs(spaceId).upload(files, targetDir, { maxFiles: INLINE_UPLOAD_MAX_FILES, maxFileBytes: LOCAL_SANDBOX_UPLOAD_MAX_FILE_BYTES }));
}

const CHUNK_BYTES = 1024 * 1024;

function streamChunks(spaceId: string, path: string, version: string, offset: number, remaining: number) {
  return new ReadableStream<Uint8Array>({
    async pull(controller) {
      const length = Math.min(remaining, CHUNK_BYTES);
      const result = await callSandboxRpc(spaceId, "fs.readChunk", { path, version, offset, length });
      const bytes = Buffer.from(result.contentBase64, "base64");
      if (bytes.length !== length) throw new Error("Incomplete file chunk");
      controller.enqueue(bytes);
      offset += length;
      remaining -= length;
      if (!remaining) controller.close();
    },
  }, { highWaterMark: 0 });
}

/** A machine serves downloads itself, through the relay: a link pinned to the file's current version. */
export async function relayDownloadUrl(spaceId: string, path: string, options?: { visibility?: SpaceFsVisibility }): Promise<string | null> {
  const machineId = (await getSpaceSandboxBySpaceId(spaceId))?.machineId;
  if (!machineId) return null;
  assertFullVisibility(options?.visibility);
  const safePath = assertSafeRelativePath(path);
  const stat = await callSandboxRpc(spaceId, "fs.stat", { path: safePath }).catch((error) => {
    throw toSpaceFsError(error);
  });
  if (!stat.exists) throw new SpaceFsError(404, "path_not_found", "File not found.");
  if (stat.isDirectory || stat.isFile === false) throw new SpaceFsError(400, "not_a_file", "Expected a regular file.");
  return stat.readVersion ? localFileUrls(spaceId, safePath, stat.readVersion, machineId).downloadUrl : null;
}

export async function downloadSpaceFile(
  spaceId: string, path: string, options?: { visibility?: SpaceFsVisibility; version?: string },
): Promise<RangeFile & { name: string }> {
  assertFullVisibility(options?.visibility);
  const safePath = assertSafeRelativePath(path);
  const stat = await callSandboxRpc(spaceId, "fs.stat", { path: safePath }).catch((error) => {
    throw toSpaceFsError(error);
  });
  if (!stat.exists) throw new SpaceFsError(404, "path_not_found", "File not found.");
  if (stat.isDirectory || stat.isFile === false) throw new SpaceFsError(400, "not_a_file", "Expected a regular file.");
  const version = stat.readVersion;
  if (options?.version && options.version !== version) throw new SpaceFsError(409, "file_conflict", "File changed. Reopen it.");
  if (version) {
    if (stat.size === undefined || !Number.isSafeInteger(stat.size) || stat.size < 0) {
      throw new SpaceFsError(502, "space_fs_error", "Runtime returned an invalid file size.");
    }
    return {
      name: safePath.slice(safePath.lastIndexOf("/") + 1),
      size: stat.size,
      mimeType: mimeTypeForPath(safePath),
      open: (start, length) => streamChunks(spaceId, safePath, version, start, length),
    };
  }
  // Older Runtimes only support bounded inline reads.
  const file = await guard(sandboxFs(spaceId).read(safePath)).catch((error) => {
    if (error instanceof SpaceFsError && error.code === "file_too_large") {
      throw new SpaceFsError(409, "runtime_update_required", "Update and restart the local Runtime to download large files.");
    }
    throw error;
  });
  const buffer = Buffer.from(file.content, file.encoding === "base64" ? "base64" : "utf8");
  return {
    name: file.name, mimeType: file.mimeType, size: buffer.length,
    open: (start, length) => new Blob([buffer.subarray(start, start + length)]).stream(),
  };
}
