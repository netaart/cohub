import { base64ToBytes, isSpaceFsSymlink } from "@cohub/protocol/fs";
import type { MediaFacts } from "../media.js";
import { HttpError } from "../transport.js";
import type { SpaceFsFileResponse, SpaceFsPreparingFile, SpaceFsSymlink } from "../types.js";

export type SpaceFile = {
  readonly path: string;
  readonly name: string;
  readonly size: number;
  readonly mimeType: string | null;
  readonly mtimeMs: number;
  readonly url: string | null;
  readonly readVersion?: string;
  readonly urlExpiresAt?: number;
  readonly media?: MediaFacts;
  bytes(): Promise<Uint8Array<ArrayBuffer>>;
  text(): Promise<string>;
  json<T = unknown>(): Promise<T>;
};

export type GetSpaceFileOptions = {
  /** How long to wait while the file is prepared for delivery. Default 15 s. */
  timeoutMs?: number;
  signal?: AbortSignal;
};

type FileMeta = Pick<SpaceFile, "path" | "name" | "size" | "mimeType" | "mtimeMs" | "readVersion" | "urlExpiresAt" | "media"> & { url?: string | null };
type Body = string | Uint8Array<ArrayBuffer>;

const SPACE_FILE_TIMEOUT_MS = 15_000;
const MAX_SERVER_WAIT_MS = 20_000;

export function spaceFile(meta: FileMeta, load: () => Promise<Body>): SpaceFile {
  let body: Promise<Body> | null = null;
  const read = () => {
    body ??= load().catch((error: unknown) => {
      body = null;
      throw error;
    });
    return body;
  };
  const text = async () => {
    const content = await read();
    return typeof content === "string" ? content : new TextDecoder().decode(content);
  };
  return {
    path: meta.path,
    name: meta.name,
    size: meta.size,
    mimeType: meta.mimeType,
    mtimeMs: meta.mtimeMs,
    url: meta.url ?? null,
    readVersion: meta.readVersion,
    urlExpiresAt: meta.urlExpiresAt,
    ...(meta.media ? { media: meta.media } : {}),
    bytes: async () => {
      const content = await read();
      return typeof content === "string" ? new TextEncoder().encode(content) : content;
    },
    text,
    json: async <T>() => JSON.parse(await text()) as T,
  };
}

export function deliveredSpaceFile(file: SpaceFsFileResponse, fetchUrl: (url: string) => Promise<Response>): SpaceFile {
  return spaceFile(file, async () => {
    if (file.delivery !== "url" || !file.url) return file.encoding === "base64" ? base64ToBytes(file.content) : file.content;
    const response = await fetchUrl(file.url);
    if (!response.ok) throw new HttpError(`Failed to read ${file.path} (${response.status})`, response.status, null);
    return new Uint8Array(await response.arrayBuffer());
  });
}

export function preparingTimeoutError(file: SpaceFsPreparingFile) {
  const message = `${file.path} is still being prepared. Retry shortly.`;
  return new HttpError(message, 503, { code: "file_preparing", message, retryAfterMs: file.retryAfterMs });
}

export const preparingRetryMs = (retryAfterMs: number) => Math.max(250, Math.min(retryAfterMs, 2_000));

export const abortReason = (signal: AbortSignal) => signal.reason ?? new DOMException("The operation was aborted", "AbortError");

export function pause(ms: number, signal?: AbortSignal) {
  if (signal?.aborted) return Promise.reject(abortReason(signal));
  return new Promise<void>((resolve, reject) => {
    const abort = () => {
      clearTimeout(timer);
      if (signal) reject(abortReason(signal));
    };
    const timer = setTimeout(() => {
      signal?.removeEventListener("abort", abort);
      resolve();
    }, ms);
    signal?.addEventListener("abort", abort, { once: true });
  });
}

export async function untilPrepared(
  file: SpaceFsFileResponse | SpaceFsPreparingFile | SpaceFsSymlink,
  next: (waitMs: number) => Promise<SpaceFsFileResponse | SpaceFsPreparingFile | SpaceFsSymlink>,
  { timeoutMs = SPACE_FILE_TIMEOUT_MS, signal }: GetSpaceFileOptions,
): Promise<SpaceFsFileResponse | SpaceFsSymlink> {
  const deadline = Date.now() + (Number.isFinite(timeoutMs) ? Math.max(0, timeoutMs) : SPACE_FILE_TIMEOUT_MS);
  while (!("content" in file) && !isSpaceFsSymlink(file)) {
    const remaining = deadline - Date.now();
    if (remaining <= 0) throw preparingTimeoutError(file);
    const askedAt = Date.now();
    const preparing: SpaceFsPreparingFile = file;
    file = await next(Math.min(remaining, MAX_SERVER_WAIT_MS));
    const answeredEarly = Date.now() - askedAt < preparing.retryAfterMs;
    if (answeredEarly && !("content" in file) && !isSpaceFsSymlink(file)) {
      await pause(Math.min(preparingRetryMs(file.retryAfterMs), Math.max(0, deadline - Date.now())), signal);
    }
  }
  return file;
}
