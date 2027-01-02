import { uploadEntries, type SpaceUploadOptions } from "../uploads/space.js";
import { delay, retryUpload } from "../uploads/transport.js";
import { listDirectory, type FileListOptions } from "./file-list.js";
import type { SpaceFsTreePage } from "../types.js";
import { readSessionStats, type SessionStats } from "@cohub/protocol/model";
import type { SpacePublicEndpoints } from "@cohub/protocol/ports";
import type { SandboxSetupInfo } from "@cohub/protocol/sandbox";
import type { ContentBlock } from "@cohub/protocol/core";
import { ASK_POLL_MAX_MS, ASK_WAIT_DEFAULT_MS, isAskSettled, SESSION_TURN_SIGNED_URL_LIMIT, SPACE_HOOK_WEBHOOK_SECRET_HEADER, type AnswerAskInput, type Ask, type AskAnswer, type AskQuestionSet, type ConnectionActionFile, type ConnectionActionResponse, type CreateAskInput, type SessionHookSettings } from "@cohub/protocol";
import { connectionActionInit, downloadConnectionAction, type ConnectionActionOptions } from "./connection-action.js";
import type {
  PublicFileCreateUploadInput,
  PublicFileCreateUploadResponse,
  PublicFileListResponse,
  PublicFileUrlResponse,
  SpaceWebhookListItem,
  SpaceWebhookTriggerResponse,
  SpeakTurnResponse,
} from "@cohub/protocol";
import { getRealtimeSpaceRoom } from "@cohub/protocol/realtime/types";
import { requireSessionContext } from "./session-context.js";
import { filesThrough, readBoardId, SpaceBoardsApi } from "../board/client/index.js";
import { isBoardPath } from "../board/model/index.js";
import { ensureRealtimeConnected } from "../realtime.js";
import { SpaceWalletApi } from "./space-wallet.js";
import { SpaceDisplaysApi } from "./displays.js";
import type { WebsocketClient, WebsocketEventPayload } from "../websocket.js";
import { HttpError, type HttpTransport, type Fetch } from "../transport.js";
import {
  SessionPatchReducer,
  type SessionPatchApplyInput,
  type SessionPatchApplyResult,
} from "../session-patch-reducer.js";
import {
  SessionGenerationStreamClient,
  type GenerationStreamSubscribeOptions,
  type GenerationStreamSubscriptionHandlers,
} from "../session-generation-stream.js";
import type {
  BoardCheckpointReadResult,
  CheckpointDiffFileResponse,
  CheckpointDiffSummary,
  CheckpointRecord,
  SessionForkRecord,
  SessionMessageResponse,
  SessionMessagesPaginatedResponse,
  SessionMessagesResponse,
  SessionTurnResponse,
  SessionTurnRecord,
  SessionTurnStreamSnapshotResponse,
  SessionTurnIndexResponse,
  SessionTurnWindowResponse,
  SessionTurnsPaginatedResponse,
  SessionTurnSignedUrlsResponse,
  MessageToolCallsFile,
  StoredIntermediateMessage,
  StoredToolCall,
  TurnIntermediateMessagesFile,
  SessionFilesResponse,
  SessionArchiveFilter,
  SessionRecord,
  SpaceAccessPolicy,
  SpaceCheckpointDetailResponse,
  SpaceCreateResponse,
  SpacePendingDiffFileResponse,
  SpacePendingDiffSummary,
  SpacePresenceSnapshot,
  SpaceDefaultResponse,
  CreateSpacePromptInput,
  CreateSpacePromptResponse,
  CreateSpaceCompletionInput,
  CreateSpaceDecisionInput,
  SpaceCompletionResult,
  SpaceCompletionStreamEvent,
  SpaceDecisionResult,
  SpaceEnvInput,
  SpaceLikeSticker,
  SpaceFsCompleteUploadInput,
  SpaceFsCompleteUploadResponse,
  SpaceFsCopyInput,
  SpaceFsCopyResponse,
  SpaceFsCopyResult,
  SpaceFsCopyStats,
  SpaceFsCreateUploadInput,
  SpaceFsCreateUploadResponse,
  SpaceFsFileResponse,
  SpaceFsReadFilesResponse,
  SpaceFsCreateDirectoryResult,
  SpaceFsDeleteResult,
  SpaceFsMoveInput,
  SpaceFsMoveResult,
  SpaceFsWriteResult,
  SpaceFsTreeResponse,
  SpaceFsUploadResponse,
  SpaceUsageResponse,
  SpaceActivityResponse,
  SpaceOverview,
  SpaceStartupResponse,
  SpaceFsWriteFileInput,
  LabelItemsResponse,
  LabelAssignmentRecord,
  LabelListItem,
  LabelResourceType,
  PatchResourceLabelsInput,
  PatchResourceLabelsResponse,
  SpaceAppAccessItem,
  SpaceModListItem,
  SpaceMember,
  SpaceRecord,
  SpaceListOptions,
  SpaceListPage,
  SpaceRole,
  SpaceSessionsResponse,
  SpaceTurnAuthorFilter,
  SpaceTurnsResponse,
  CreateSpaceSessionInput,
  CreateSpaceInput,
  SpaceConfigInput,
  SpaceConfigResponse,
  SpaceConfigUpdateResponse,
  SpaceChannel,
  SpaceChannelInput,
  PublicSlugRedirect,
  SpaceFsEntry,
} from "../types.js";
import type { ResolvedFile, ResolveFileOptions } from "../media.js";
import { isHttpErrorCode } from "../http-error.js";
import { abortReason, deliveredSpaceFile, pause, preparingRetryMs, spaceFile, untilPrepared, type GetSpaceFileOptions, type SpaceFile } from "./space-file.js";
import { SpaceInvitationsApi } from "./invitations.js";
import { fileReadPath, symlinkReadError, type SpaceFileRead } from "./space-file-reads.js";
import { inlineFileDataUrl, resolvedFileUrl, type ResolveSpaceFileOptions, type SpaceFileServices } from "./space-file-urls.js";
import { LocalWorkspaceUnavailableError, type LocalWorkspace } from "../local-workspace.js";
import { base64ToBytes, isSpaceFsSymlink, SpaceFsError } from "@cohub/protocol/fs";


async function fetchTurnObject<T>(url: string, fetchImpl: Fetch = globalThis.fetch, signal?: AbortSignal): Promise<T> {
  const response = await fetchImpl(url, { signal });
  if (!response.ok) throw new Error(`Failed to fetch turn object: HTTP ${response.status}`);
  return response.json() as Promise<T>;
}

function extractToolCalls(content: ContentBlock[]): StoredToolCall[] {
  const byId = new Map<string, StoredToolCall>();
  for (const block of content) {
    if (block.type === "tool_use") {
      byId.set(block.id, { id: block.id, name: block.name, input: block.input, meta: block._meta ?? null, result: null });
    }
  }
  for (const block of content) {
    if (block.type !== "tool_result") continue;
    const existing = byId.get(block.tool_use_id);
    if (existing) byId.set(block.tool_use_id, {
      ...existing,
      result: { content: block.content, isError: Boolean(block.is_error), meta: block._meta ?? null },
    });
  }
  return [...byId.values()];
}

const getFilenameFromContentDisposition = (value: string | null) => {
  if (!value) return null;

  const encodedMatch = value.match(/filename\*=UTF-8''([^;]+)/i);
  if (encodedMatch?.[1]) {
    try {
      return decodeURIComponent(encodedMatch[1]);
    } catch {
      return encodedMatch[1];
    }
  }

  const plainMatch = value.match(/filename="?([^";]+)"?/i);
  return plainMatch?.[1] ?? null;
};

export type SessionSubscriptionHandlers = {
  patch?: (event: WebsocketEventPayload) => void;
  /** @deprecated Use `session.subscribeGeneration({ state })`. */
  patchState?: (result: SessionPatchApplyResult) => void;
  turnUpdated?: (event: WebsocketEventPayload) => void;
  turnFinalized?: (event: WebsocketEventPayload) => void;
  /** A failed turn, or a rejected subscription (`system.subscribe.error`). */
  error?: (event: WebsocketEventPayload) => void;
  persisted?: (event: WebsocketEventPayload) => void;
  event?: (event: WebsocketEventPayload) => void;
};

export type SessionEventName = "created" | "updated" | "turn.created" | "turn.patch" | "turn.lifecycle" | "turn.updated" | "turn.finalized" | "turn.error" | "message.persisted";
export type SpaceEventName = SessionEventName | "fs.changed" | "ports.changed" | "presence.updated" | "channels.changed" | "app.version.published" | "app.domain.updated" | "app.domain.removed" | "task.created" | "task.updated" | "event";

const toSessionEventName = (type: WebsocketEventPayload["type"]): SessionEventName | null => {
  switch (type) {
    case "session.created":
      return "created";
    case "session.updated":
      return "updated";
    case "session.turn.created":
      return "turn.created";
    case "session.turn.patch":
      return "turn.patch";
    case "session.turn.error":
      return "turn.error";
    case "session.turn.lifecycle":
      return "turn.lifecycle";
    case "session.turn.updated":
      return "turn.updated";
    case "session.turn.finalized":
      return "turn.finalized";
    case "session.message.persisted":
      return "message.persisted";
    default:
      return null;
  }
};

const isAssistantFinalPersistedEvent = (event: WebsocketEventPayload) => {
  if (event.type !== "session.message.persisted") return false;
  const message = event.payload.message;
  if (!message || typeof message !== "object") return false;
  const record = message as {
    role?: unknown;
    meta?: Record<string, unknown> | null;
  };
  return record.role === "assistant" && (record.meta?.messageKind === "assistant_final" || record.meta?.messageKind === "assistant_error");
};

const isAssistantIntermediatePersistedEvent = (event: WebsocketEventPayload) => {
  if (event.type !== "session.message.persisted") return false;
  const message = event.payload.message;
  if (!message || typeof message !== "object") return false;
  const record = message as {
    role?: unknown;
    meta?: Record<string, unknown> | null;
  };
  return record.role === "assistant" && record.meta?.messageKind === "assistant_intermediate";
};

const getPersistedMessageTurnId = (event: WebsocketEventPayload) => {
  if (event.type !== "session.message.persisted") return null;
  const message = event.payload.message;
  if (!message || typeof message !== "object") return null;
  const meta = (message as { meta?: Record<string, unknown> | null }).meta;
  return typeof meta?.turnId === "string" ? meta.turnId : null;
};

export type SpaceListFilter = "recent" | "all" | "mine" | "pinned" | "archived";

export class SpacesApi {
  constructor(private readonly transport: HttpTransport) {}

  list(options: SpaceListOptions = {}, customFetch?: Fetch): Promise<SpaceListPage> {
    const params = new URLSearchParams();
    params.set("filter", options.filter ?? "recent");
    if (options.limit) params.set("limit", String(options.limit));
    if (options.cursor) params.set("cursor", options.cursor);
    if (options.query) params.set("q", options.query);
    if (options.name) params.set("name", options.name);
    for (const recent of options.recentSpaces ?? []) {
      params.append("recentSpaceId", recent.id);
      params.append("recentSpaceAt", new Date(recent.timestamp).toISOString());
    }
    return this.transport.request<SpaceListPage>(`/api/spaces?${params}`, { fetch: customFetch });
  }

  /** Landing Space within the user's own Spaces; use `ensureHome()` for a write target. */
  getDefault(customFetch?: Fetch) {
    return this.transport.request<SpaceDefaultResponse>("/api/spaces/default", {
      method: "GET",
      fetch: customFetch,
    });
  }

  availability(spaceId: string) {
    return this.transport.request<{ available: true }>(`/api/spaces/${spaceId}/availability`);
  }

  get(spaceId: string, customFetch?: Fetch) {
    return this.transport.request<SpaceRecord>(`/api/spaces/${spaceId}`, {
      fetch: customFetch,
    });
  }

  getBySlug(username: string, slug: string, customFetch?: Fetch) {
    return this.transport.request<SpaceRecord & PublicSlugRedirect>(
      `/api/spaces/by-slug/${encodeURIComponent(username)}/${encodeURIComponent(slug)}`,
      { fetch: customFetch },
    );
  }

  getOwnedBySlug(slug: string, customFetch?: Fetch) {
    return this.transport.request<SpaceRecord>(
      `/api/me/spaces/by-slug/${encodeURIComponent(slug)}`,
      { fetch: customFetch },
    );
  }

  /** The account's own Home Space, created on first use. */
  ensureHome(customFetch?: Fetch) {
    return this.transport.request<SpaceRecord>("/api/me/spaces/home", {
      method: "POST",
      fetch: customFetch,
    });
  }

  create(
    input: CreateSpaceInput,
    headers?: Record<string, string>,
  ) {
    return this.transport.request<SpaceCreateResponse>("/api/spaces", {
      method: "POST",
      headers: {
        ...headers,
        "Content-Type": "application/json",
      },
      body: JSON.stringify(input),
    });
  }
}

export type { ResolveSpaceFileOptions } from "./space-file-urls.js";

export type OpenSpaceFileOptions = {
  timeoutMs?: number;
  signal?: AbortSignal;
  fetch?: Fetch;
};

export type SpaceFileStream = {
  response: Response;
  filename: string;
  mimeType: string;
};

export type SpaceFileSaveSource =
  | { kind: "url"; url: string; filename: string; mimeType: string | null }
  | { kind: "blob"; blob: Blob; filename: string; mimeType: string | null };

export function spaceFileSaveSource(file: SpaceFsFileResponse): SpaceFileSaveSource | null {
  const { name: filename, mimeType } = file;
  if (file.downloadUrl) return { kind: "url", url: file.downloadUrl, filename, mimeType };
  if (file.delivery === "url") return null;
  const type = mimeType ?? (file.kind === "text" ? "text/plain;charset=utf-8" : "application/octet-stream");
  const body = file.encoding === "base64" ? base64ToBytes(file.content) : file.content;
  return { kind: "blob", blob: new Blob([body as BlobPart], { type }), filename, mimeType };
}

export type WaitForSpaceFsCopyOptions = {
  pollMs?: number;
  signal?: AbortSignal;
  onProgress?: (progress: SpaceFsCopyStats) => void;
};

function createSpaceFileDeadlineSignal(signal: AbortSignal | undefined, timeoutMs: number) {
  const controller = new AbortController();
  let timedOut = false;
  const onAbort = () => {
    if (signal) controller.abort(abortReason(signal));
  };
  if (signal?.aborted) onAbort();
  else signal?.addEventListener("abort", onAbort, { once: true });
  const timeout = setTimeout(() => {
    if (controller.signal.aborted) return;
    timedOut = true;
    controller.abort(new DOMException("Space file URL resolution timed out", "TimeoutError"));
  }, timeoutMs);
  return {
    signal: controller.signal,
    timedOut: () => timedOut,
    dispose: () => {
      clearTimeout(timeout);
      signal?.removeEventListener("abort", onAbort);
    },
  };
}

function nullWhenMissing(error: unknown): null {
  if (isHttpErrorCode(error, "path_not_found")) return null;
  throw error;
}

export class SpacePublicFilesApi {
  constructor(
    private readonly transport: HttpTransport,
    private readonly spaceId: string,
  ) {}

  createUpload(input: PublicFileCreateUploadInput, options: { signal?: AbortSignal } = {}) {
    return this.transport.request<PublicFileCreateUploadResponse>(
      `/api/spaces/${this.spaceId}/public/uploads`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(input),
        signal: options.signal,
      },
    );
  }

  list(path = "", options: {
    recursive?: boolean;
    limit?: number;
    cursor?: string;
    fetch?: Fetch;
  } = {}) {
    const params = new URLSearchParams();
    if (path) params.set("path", path);
    if (options.recursive) params.set("recursive", "true");
    if (options.limit != null) params.set("limit", String(options.limit));
    if (options.cursor) params.set("cursor", options.cursor);
    const query = params.toString();
    return this.transport.request<PublicFileListResponse>(
      `/api/spaces/${this.spaceId}/public${query ? `?${query}` : ""}`,
      { fetch: options.fetch },
    );
  }

  url(path: string, customFetch?: Fetch) {
    const params = new URLSearchParams({ path });
    return this.transport.request<PublicFileUrlResponse>(
      `/api/spaces/${this.spaceId}/public/url?${params.toString()}`,
      { fetch: customFetch },
    );
  }
}

export class SpaceFilesApi {
  constructor(
    private readonly transport: HttpTransport,
    private readonly spaceId: string,
    private readonly services: SpaceFileServices,
  ) {}

  list(path?: string, customFetch?: Fetch): Promise<SpaceFsTreeResponse>;
  list(path: string, options: FileListOptions): Promise<SpaceFsTreePage>;
  list(path = "", options?: Fetch | FileListOptions) {
    const remote = () => listDirectory(this.transport, `/api/spaces/${this.spaceId}/fs/tree`, path, options);
    if (typeof options === "function" || options?.fetch) return remote();
    return this.serve("read", (workspace) => {
      if (!options) return workspace.fs.list(path);
      const { cursor, limit } = options;
      return workspace.fs.list(path, { pagination: true, ...(cursor ? { cursor } : {}), ...(limit ? { limit } : {}) });
    }, remote);
  }

  workspace(): Promise<LocalWorkspace | null> {
    return this.services.local.get(this.spaceId);
  }

  private serve<T>(mode: "read" | "write", local: (workspace: LocalWorkspace) => Promise<T>, remote: () => Promise<T>): Promise<T> {
    return this.services.local.run(this.spaceId, mode, local, remote);
  }

  /** The file at `path`, or null when nothing is there. Waits while it is prepared for delivery. */
  async get(path: string, options: GetSpaceFileOptions = {}): Promise<SpaceFile | null> {
    const { reads } = this.services;
    const { signal } = options;
    try {
      const file = await untilPrepared(
        await reads.read(this.spaceId, path, { signal }),
        (waitMs) => reads.wait(this.spaceId, path, waitMs, { signal }),
        options,
      );
      if (isSpaceFsSymlink(file)) throw symlinkReadError(file);
      return deliveredSpaceFile(file, (url) => this.transport.fetchExternal(url, { signal }));
    } catch (error) {
      if (isHttpErrorCode(error, "path_not_found")) return null;
      if (isHttpErrorCode(error, "file_too_large")) return this.streamed(path, signal);
      throw error;
    }
  }

  /** The entry at `path` without reading it, or null when nothing is there. */
  stat(path: string, options: { signal?: AbortSignal } = {}): Promise<SpaceFsEntry | null> {
    const params = new URLSearchParams({ path });
    return this.serve("read", (workspace) => workspace.fs.stat(path), () => this.transport.request<SpaceFsEntry>(
      `/api/spaces/${this.spaceId}/fs/stat?${params.toString()}`,
      { signal: options.signal },
    )).catch(nullWhenMissing);
  }

  private async streamed(path: string, signal?: AbortSignal): Promise<SpaceFile | null> {
    const entry = await this.stat(path, { signal });
    if (!entry) return null;
    return spaceFile(entry, async () => {
      const { response } = await this.open(path, { signal });
      return new Uint8Array(await response.arrayBuffer());
    });
  }

  /** @deprecated Use `get()`, `stat()` or `resolve()`. */
  read(path: string, customFetch?: Fetch, signal?: AbortSignal): Promise<SpaceFileRead> {
    if (customFetch)
      return this.transport.requestRevalidated(fileReadPath(this.spaceId, path), { fetch: customFetch, signal });
    return this.services.reads.read(this.spaceId, path, { signal });
  }

  /** Resolve a browser-ready file URL, waiting for CDN delivery when necessary. */
  resolve(path: string, options: ResolveSpaceFileOptions = {}): Promise<ResolvedFile | null> {
    const { fetch: customFetch, ...request } = options;
    if (customFetch) return this.resolveThrough(path, customFetch, options);
    const remote = () => this.services.urls.resolve(this.spaceId, path, request);
    return this.serve("read", async (workspace) => {
      const { transport } = workspace;
      if (!transport.url) throw new LocalWorkspaceUnavailableError("This host serves no file URLs");
      const version = await workspace.fs.statVersion(path);
      if (!version.exists) throw new SpaceFsError(404, "path_not_found", "File or directory not found.");
      return { url: transport.url(path, `${version.mtimeMs}-${version.size}`) };
    }, remote);
  }

  /** Invalidate displayed content on file changes, not on same-version ticket rotation. */
  onUrlChange(listener: (path: string) => void): () => void {
    return this.services.urls.subscribe((spaceId, path) => {
      if (spaceId === this.spaceId) listener(path);
    });
  }

  private async resolveThrough(path: string, customFetch: Fetch, options: ResolveSpaceFileOptions): Promise<ResolvedFile | null> {
    const purpose = options.purpose ?? "preview";
    const requestedTimeoutMs = options.timeoutMs ?? 15_000;
    const timeoutMs = Number.isFinite(requestedTimeoutMs)
      ? Math.max(0, requestedTimeoutMs)
      : 15_000;
    const deadlineAt = Date.now() + timeoutMs;
    const deadline = createSpaceFileDeadlineSignal(options.signal, timeoutMs);
    try {
      while (true) {
        const file = await this.read(path, customFetch, deadline.signal);
        if (deadline.timedOut()) return null;
        if ("content" in file) {
          if (file.delivery === "url" && file.url) return resolvedFileUrl(file.url, file);
          return purpose === "preview" ? { url: inlineFileDataUrl(file) } : null;
        }
        if (isSpaceFsSymlink(file)) throw symlinkReadError(file);
        const remainingMs = deadlineAt - Date.now();
        if (remainingMs <= 0) return null;
        await pause(Math.min(preparingRetryMs(file.retryAfterMs), remainingMs), deadline.signal);
      }
    } catch (error) {
      if (deadline.timedOut()) return null;
      throw error;
    } finally {
      deadline.dispose();
    }
  }

  /** Pending workspace changes vs the space head checkpoint. */
  diff(customFetch?: Fetch) {
    return this.transport.request<SpacePendingDiffSummary>(
      `/api/spaces/${this.spaceId}/fs/diff`,
      { fetch: customFetch },
    );
  }

  /** Per-file pending workspace diff vs the space head checkpoint. */
  diffFile(path: string, customFetch?: Fetch) {
    const params = new URLSearchParams({ path });
    return this.transport.request<SpacePendingDiffFileResponse>(
      `/api/spaces/${this.spaceId}/fs/diff/file?${params.toString()}`,
      { fetch: customFetch },
    );
  }

  /** @deprecated Use `get()`. */
  readMany(paths: string[], customFetch?: Fetch) {
    const remote = () => this.transport.request<SpaceFsReadFilesResponse>(
      `/api/spaces/${this.spaceId}/fs/files`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ paths }),
        fetch: customFetch,
      },
    );
    return customFetch ? remote() : this.serve("read", (workspace) => workspace.fs.readMany(paths), remote);
  }

  /**
   * Build a direct download URL. For private files, prefer `download()` so the
   * SDK can attach authorization headers.
   */
  getDownloadUrl(path: string) {
    const params = new URLSearchParams({ path });
    return `/api/spaces/${this.spaceId}/fs/download?${params.toString()}`;
  }

  createPreviewSession(customFetch?: Fetch) {
    return this.transport.request<{ token: string; expiresIn: number }>(
      `/api/spaces/${this.spaceId}/preview-session`,
      { method: "POST", fetch: customFetch },
    );
  }

  async open(path: string, options: OpenSpaceFileOptions = {}): Promise<SpaceFileStream> {
    if (options.fetch) return this.openRemote(path, options);
    return this.serve("read", async (workspace) => {
      const name = path.split("/").pop() || "download";
      if (!workspace.open) {
        const file = await workspace.fs.read(path);
        const body = file.encoding === "base64" ? base64ToBytes(file.content) : file.content;
        const mimeType = file.mimeType ?? "application/octet-stream";
        return { response: new Response(body, { headers: { "content-type": mimeType } }), filename: name, mimeType };
      }
      const response = await workspace.open(path, { signal: options.signal });
      const mimeType = response.headers.get("content-type") ?? "application/octet-stream";
      return { response, filename: name, mimeType };
    }, () => this.openRemote(path, options));
  }

  private async openRemote(path: string, options: OpenSpaceFileOptions): Promise<SpaceFileStream> {
    const params = new URLSearchParams({ path });
    const deadlineAt = Date.now() + Math.max(0, options.timeoutMs ?? 60_000);
    while (true) {
      const raw = await this.transport.raw(
        `/api/spaces/${this.spaceId}/fs/download?${params.toString()}`,
        { fetch: options.fetch, signal: options.signal },
      );
      const { response } = raw;
      if (response.status !== 202) {
        return {
          response,
          filename: getFilenameFromContentDisposition(response.headers.get("content-disposition")) ?? path.split("/").pop() ?? "download",
          mimeType: response.headers.get("content-type") ?? "application/octet-stream",
        };
      }
      const body = await raw.json().catch(() => null) as { retryAfterMs?: unknown } | null;
      const remainingMs = deadlineAt - Date.now();
      if (remainingMs <= 0) throw new HttpError("File is being prepared. Please retry shortly.", 202, body);
      const retryAfterMs = typeof body?.retryAfterMs === "number" ? body.retryAfterMs : 2_000;
      await pause(Math.min(preparingRetryMs(retryAfterMs), remainingMs), options.signal);
    }
  }

  async download(path: string, customFetch?: Fetch) {
    const { response, filename, mimeType } = await this.open(path, { fetch: customFetch });
    return { blob: await response.blob(), filename, mimeType };
  }

  /** Resolve how to save `path`, waiting while the CDN prepares it. Only falls back to buffering bytes when no attachment URL exists. */
  async saveSource(path: string, options: OpenSpaceFileOptions = {}): Promise<SpaceFileSaveSource> {
    const timeoutMs = Math.max(0, options.timeoutMs ?? 60_000);
    const deadlineAt = Date.now() + timeoutMs;
    const deadline = createSpaceFileDeadlineSignal(options.signal, timeoutMs);
    const read = () => this.read(path, options.fetch, deadline.signal).catch((error: unknown) => {
      // Too large to read inline (local runtimes): stream the bytes instead.
      if (isHttpErrorCode(error, "file_too_large")) return null;
      throw error;
    });
    let file: SpaceFileRead | null;
    try {
      file = await read();
      while (file && !("content" in file) && !isSpaceFsSymlink(file)) {
        const remainingMs = deadlineAt - Date.now();
        if (remainingMs <= 0) throw new HttpError("File is being prepared. Please retry shortly.", 202, file);
        await pause(Math.min(preparingRetryMs(file.retryAfterMs), remainingMs), deadline.signal);
        file = await read();
      }
    } catch (error) {
      if (deadline.timedOut()) throw new HttpError("File is being prepared. Please retry shortly.", 202, null);
      throw error;
    } finally {
      deadline.dispose();
    }
    const direct = file && "content" in file ? spaceFileSaveSource(file) : null;
    if (direct) return direct;
    const { response, filename, mimeType } = await this.open(path, options);
    if (!response.ok) throw new HttpError(`Failed to download ${path} (${response.status})`, response.status, null);
    return { kind: "blob", blob: await response.blob(), filename, mimeType };
  }

  async write({ exclusive = false, ...input }: SpaceFsWriteFileInput): Promise<SpaceFsWriteResult> {
    if (typeof exclusive !== "boolean" || (exclusive && input.expected !== undefined)) {
      throw new TypeError("exclusive must be a boolean and cannot be true with expected");
    }
    return this.serve("write", (workspace) => exclusive ? workspace.fs.create(input) : workspace.fs.write(input),
      () => this.transport.request<SpaceFsWriteResult>(`/api/spaces/${this.spaceId}/fs/file`, {
        method: exclusive ? "POST" : "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(input),
      }),
    );
  }

  copy(input: SpaceFsCopyInput) {
    return this.transport.request<SpaceFsCopyResponse>(
      `/api/spaces/${this.spaceId}/fs/copy`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(input),
      },
    );
  }

  getCopy(copyId: string, options: { waitMs?: number; signal?: AbortSignal } = {}) {
    const params = new URLSearchParams();
    if (options.waitMs) params.set("waitMs", String(options.waitMs));
    const query = params.toString();
    return this.transport.request<SpaceFsCopyResponse>(
      `/api/spaces/${this.spaceId}/fs/copies/${encodeURIComponent(copyId)}${query ? `?${query}` : ""}`,
      { signal: options.signal },
    );
  }

  async waitForCopy(copy: SpaceFsCopyResponse, options: WaitForSpaceFsCopyOptions = {}): Promise<SpaceFsCopyResult> {
    let current = copy;
    while (current.status !== "completed" || !current.result) {
      if (current.progress) options.onProgress?.(current.progress);
      options.signal?.throwIfAborted();
      current = await this.getCopy(current.copyId, { waitMs: options.pollMs ?? 5_000, signal: options.signal });
    }
    return current.result;
  }

  createDir(path: string, mutationId?: string): Promise<SpaceFsCreateDirectoryResult> {
    return this.serve("write", (workspace) => workspace.fs.mkdir(path), () => this.transport.request<SpaceFsCreateDirectoryResult>(
      `/api/spaces/${this.spaceId}/fs/dir`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ path, ...(mutationId ? { mutationId } : {}) }),
      },
    ));
  }

  delete(path: string, recursive = false, mutationId?: string): Promise<SpaceFsDeleteResult> {
    const params = new URLSearchParams({ path });
    if (recursive) params.set("recursive", "true");
    if (mutationId) params.set("mutationId", mutationId);
    return this.serve("write", (workspace) => workspace.fs.remove(path, recursive), () => this.transport.request<SpaceFsDeleteResult>(
      `/api/spaces/${this.spaceId}/fs/node?${params.toString()}`,
      { method: "DELETE" },
    ));
  }

  move(input: SpaceFsMoveInput): Promise<SpaceFsMoveResult> {
    return this.serve("write", (workspace) => workspace.fs.move(input), () => this.transport.request<SpaceFsMoveResult>(
      `/api/spaces/${this.spaceId}/fs/move`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(input),
      },
    ));
  }

  upload(files: File[], dir = "") {
    const params = new URLSearchParams();
    if (dir) params.set("dir", dir);
    const query = params.toString();
    const formData = new FormData();
    for (const file of files) formData.append("files", file);
    return this.transport.request<SpaceFsUploadResponse>(
      `/api/spaces/${this.spaceId}/fs/upload${query ? `?${query}` : ""}`,
      {
        method: "POST",
        body: formData,
      },
    );
  }

  createUpload(input: SpaceFsCreateUploadInput, options: { signal?: AbortSignal } = {}) {
    return this.transport.request<SpaceFsCreateUploadResponse>(
      `/api/spaces/${this.spaceId}/fs/uploads`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(input),
        signal: options.signal,
      },
    );
  }

  uploadEntries(input: SpaceUploadOptions) {
    return uploadEntries(this.transport, this.spaceId, this, input);
  }

  getUploadStatus(uploadId: string, options: { signal?: AbortSignal } = {}) {
    return this.transport.request<SpaceFsCompleteUploadResponse | { phase: "queued" | "importing" }>(
      `/api/spaces/${this.spaceId}/fs/uploads/${encodeURIComponent(uploadId)}/status`,
      { signal: options.signal, cache: "no-store" },
    );
  }

  async finishUpload(uploadId: string, input: SpaceFsCompleteUploadInput, options: {
    signal?: AbortSignal; resume?: boolean; onPhase?: (phase: "queued" | "importing") => void;
  } = {}) {
    const deadline = AbortSignal.timeout(60 * 60_000);
    const signal = options.signal ? AbortSignal.any([deadline, options.signal]) : deadline;
    const poll = () => retryUpload(signal, () => this.getUploadStatus(uploadId, { signal: AbortSignal.any([signal, AbortSignal.timeout(15_000)]) }));
    const previous = options.resume ? await poll().catch(error => {
      if (error instanceof HttpError && error.status === 404) return null;
      throw error;
    }) : null;
    let state = previous ?? await retryUpload(signal, () => this.transport.request<SpaceFsCompleteUploadResponse | { phase: "queued" | "importing" }>(
      `/api/spaces/${this.spaceId}/fs/uploads/${encodeURIComponent(uploadId)}/complete?async=1`,
      { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(input),
        signal: AbortSignal.any([signal, AbortSignal.timeout(60_000)]) },
    ));
    while ("phase" in state) {
      options.onPhase?.(state.phase);
      const before = Date.now();
      state = await poll();
      if ("phase" in state && Date.now() - before < 500) await delay(500, signal);
    }
    return state;
  }

  completeUpload(uploadId: string, input: SpaceFsCompleteUploadInput) {
    return this.transport.request<SpaceFsCompleteUploadResponse>(
      `/api/spaces/${this.spaceId}/fs/uploads/${uploadId}/complete`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(input),
      },
    );
  }
}

class SessionMessagesClient {
  constructor(
    private readonly transport: HttpTransport,
    private readonly sessionId: string,
  ) {}

  list(customFetch?: Fetch) {
    return this.transport.request<SessionMessagesResponse>(
      `/api/sessions/${this.sessionId}/messages`,
      {
        fetch: customFetch,
      },
    );
  }

  get(
    messageId: string,
    optionsOrFetch?: { detail?: "summary" | "full" } | Fetch,
    customFetch?: Fetch,
  ) {
    const options = typeof optionsOrFetch === "function" ? undefined : optionsOrFetch;
    const fetch = typeof optionsOrFetch === "function" ? optionsOrFetch : customFetch;
    const params = new URLSearchParams();
    if (options?.detail) params.set("detail", options.detail);
    const query = params.toString();
    return this.transport.request<SessionMessageResponse>(
      `/api/sessions/${this.sessionId}/messages/${messageId}${query ? `?${query}` : ""}`,
      {
        fetch,
      },
    );
  }

  listPaginated(
    options?: {
      cursor?: number;
      limit?: number;
      direction?: "older" | "newer";
    },
    customFetch?: Fetch,
  ) {
    const params = new URLSearchParams();
    if (options?.cursor !== undefined) params.set("cursor", String(options.cursor));
    if (options?.limit !== undefined) params.set("limit", String(options.limit));
    if (options?.direction) params.set("direction", options.direction);
    const query = params.toString();
    return this.transport.request<SessionMessagesPaginatedResponse>(
      `/api/sessions/${this.sessionId}/messages${query ? `?${query}` : ""}`,
      {
        fetch: customFetch,
      },
    );
  }

}

class SessionTurnsClient {
  readonly intermediate: {
    get: (turnId: string, messagesObjectKey?: string | null, options?: { fetch?: Fetch; signal?: AbortSignal }) => Promise<TurnIntermediateMessagesFile | null>;
    getToolCalls: (turnId: string, message: StoredIntermediateMessage, options?: { fetch?: Fetch; signal?: AbortSignal }) => Promise<MessageToolCallsFile | null>;
    listToolCalls: (turnId: string, messages: readonly StoredIntermediateMessage[], options?: { fetch?: Fetch; signal?: AbortSignal }) => Promise<Map<string, MessageToolCallsFile>>;
  };

  constructor(
    private readonly transport: HttpTransport,
    private readonly sessionId: string,
    private readonly spaceId: string,
  ) {
    this.intermediate = {
      get: (turnId, messagesObjectKey, options) => this.getIntermediate(turnId, messagesObjectKey, options),
      getToolCalls: async (turnId, message, options) => (await this.listToolCalls(turnId, [message], options)).get(message.id) ?? null,
      listToolCalls: (turnId, messages, options) => this.listToolCalls(turnId, messages, options),
    };
  }

  private async getIntermediate(turnId: string, messagesObjectKey?: string | null, options?: { fetch?: Fetch; signal?: AbortSignal }) {
    const objectKey = messagesObjectKey === undefined
      ? (await this.get(turnId, options)).turn.intermediateIndex?.messagesObjectKey
      : messagesObjectKey;
    if (!objectKey) return null;
    const { urls } = await this.signedUrls(turnId, [objectKey], options);
    const url = urls[objectKey];
    if (!url) throw new Error("Missing signed URL for intermediate messages");
    return fetchTurnObject<TurnIntermediateMessagesFile>(url, options?.fetch, options?.signal);
  }

  private async listToolCalls(turnId: string, messages: readonly StoredIntermediateMessage[], options?: { fetch?: Fetch; signal?: AbortSignal }) {
    const files = new Map<string, MessageToolCallsFile>();
    const archived: Array<{ id: string; key: string }> = [];
    for (const message of messages) {
      if (message.toolCallsObjectKey) {
        archived.push({ id: message.id, key: message.toolCallsObjectKey });
        continue;
      }
      const toolCalls = extractToolCalls(message.content);
      if (toolCalls.length) files.set(message.id, { version: 1, spaceId: this.spaceId, sessionId: this.sessionId, turnId, messageId: message.id, toolCalls });
    }
    for (let start = 0; start < archived.length; start += SESSION_TURN_SIGNED_URL_LIMIT) {
      const batch = archived.slice(start, start + SESSION_TURN_SIGNED_URL_LIMIT);
      const { urls } = await this.signedUrls(turnId, batch.map(({ key }) => key), options);
      await Promise.all(batch.map(async ({ id, key }) => {
        const url = urls[key];
        if (!url) throw new Error("Missing signed URL for tool calls");
        files.set(id, await fetchTurnObject<MessageToolCallsFile>(url, options?.fetch, options?.signal));
      }));
    }
    return files;
  }

  listPaginated(
    options?: {
      cursor?: number;
      limit?: number;
      direction?: "older" | "newer";
    },
    request?: Fetch | { fetch?: Fetch; signal?: AbortSignal },
  ) {
    const customFetch = typeof request === "function" ? request : request?.fetch;
    const signal = typeof request === "function" ? undefined : request?.signal;
    const params = new URLSearchParams();
    if (options?.cursor !== undefined) params.set("cursor", String(options.cursor));
    if (options?.limit !== undefined) params.set("limit", String(options.limit));
    if (options?.direction) params.set("direction", options.direction);
    const query = params.toString();
    return this.transport.request<SessionTurnsPaginatedResponse>(
      `/api/sessions/${this.sessionId}/turns${query ? `?${query}` : ""}`,
      { fetch: customFetch, signal },
    ).then((response) => requireSessionContext(response, this.spaceId, this.sessionId));
  }

  index(
    options?: {
      cursor?: number;
      limit?: number;
    },
    customFetch?: Fetch,
  ) {
    const params = new URLSearchParams();
    if (options?.cursor !== undefined) params.set("cursor", String(options.cursor));
    if (options?.limit !== undefined) params.set("limit", String(options.limit));
    const query = params.toString();
    return this.transport.request<SessionTurnIndexResponse>(
      `/api/sessions/${this.sessionId}/turns/index${query ? `?${query}` : ""}`,
      { fetch: customFetch },
    ).then((response) => requireSessionContext(response, this.spaceId, this.sessionId));
  }

  window(
    options: {
      sequence?: number;
      turnId?: string;
      before?: number;
      after?: number;
    },
    customFetch?: Fetch,
  ) {
    const params = new URLSearchParams();
    if (options.sequence !== undefined) params.set("sequence", String(options.sequence));
    if (options.turnId) params.set("turnId", options.turnId);
    if (options.before !== undefined) params.set("before", String(options.before));
    if (options.after !== undefined) params.set("after", String(options.after));
    const query = params.toString();
    return this.transport.request<SessionTurnWindowResponse>(
      `/api/sessions/${this.sessionId}/turns/window${query ? `?${query}` : ""}`,
      { fetch: customFetch },
    ).then((response) => requireSessionContext(response, this.spaceId, this.sessionId));
  }

  streamSnapshot(customFetch?: Fetch) {
    return this.transport.request<SessionTurnStreamSnapshotResponse>(
      `/api/sessions/${this.sessionId}/turns/stream-snapshot`,
      { fetch: customFetch },
    );
  }

  get(turnId: string, request?: Fetch | { fetch?: Fetch; signal?: AbortSignal }) {
    const customFetch = typeof request === "function" ? request : request?.fetch;
    const signal = typeof request === "function" ? undefined : request?.signal;
    return this.transport.request<SessionTurnResponse>(
      `/api/sessions/${this.sessionId}/turns/${turnId}`,
      { fetch: customFetch, signal },
    );
  }

  signedUrls(turnId: string, objectKeys: string[], request?: Fetch | { fetch?: Fetch; signal?: AbortSignal }) {
    const customFetch = typeof request === "function" ? request : request?.fetch;
    const signal = typeof request === "function" ? undefined : request?.signal;
    return this.transport.request<SessionTurnSignedUrlsResponse>(
      `/api/sessions/${this.sessionId}/turns/${turnId}/signed-urls`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ objectKeys }),
        fetch: customFetch,
        signal,
      },
    );
  }
}

const onRoomRejected = (
  websocketClient: WebsocketClient,
  room: string,
  onRejected: (event: WebsocketEventPayload) => void,
) =>
  websocketClient.on("event", (event) => {
    if (event.type !== "system.subscribe.error") return;
    const rejected = (event.payload as { rejected?: Array<{ room?: string; code?: string }> }).rejected;
    if (rejected?.some((entry) => entry.room === room && entry.code !== "UNAVAILABLE")) onRejected(event);
  });

class SessionRealtimeClient {
  private readonly patchReducer = new SessionPatchReducer();

  constructor(
    private readonly websocketClient: WebsocketClient | null,
    private readonly spaceId: string,
    private readonly sessionId: string,
  ) {}

  subscribe(handlers: SessionSubscriptionHandlers) {
    if (!this.websocketClient) {
      throw new Error("realtime transport is not configured for this client");
    }
    ensureRealtimeConnected(this.websocketClient);
    const room = getRealtimeSpaceRoom(this.spaceId);
    const releaseRoom = this.websocketClient.retainRooms([room]);
    const offRejected = onRoomRejected(this.websocketClient, room, (event) => {
      handlers.event?.(event);
      handlers.error?.(event);
    });
    const unsubscribe = this.websocketClient.on("event", (event) => {
      if (event.spaceId !== this.spaceId || event.sessionId !== this.sessionId) return;
      handlers.event?.(event);
      const eventName = toSessionEventName(event.type);
      if (eventName === "turn.patch") {
        handlers.patch?.(event);
        if (event.type === "session.turn.patch") {
          const payload = event.payload;
          if (
            typeof payload.seq === "number" &&
            typeof payload.baseSeq === "number" &&
            Array.isArray(payload.ops)
          ) {
            handlers.patchState?.(
              this.patchReducer.applyPatch({
                spaceId: this.spaceId,
                sessionId: this.sessionId,
                turnId: typeof payload.turnId === "string" ? payload.turnId : null,
                seq: payload.seq,
                baseSeq: payload.baseSeq,
                ops: payload.ops as SessionPatchApplyInput["ops"],
                anchorUserMessageId:
                  typeof payload.anchorUserMessageId === "string"
                    ? payload.anchorUserMessageId
                    : null,
              }),
            );
          }
        }
      }
      if (eventName === "turn.error") {
        this.patchReducer.fail({
          spaceId: this.spaceId,
          sessionId: this.sessionId,
        });
        handlers.error?.(event);
      }
      if (eventName === "message.persisted") {
        handlers.persisted?.(event);
        if (isAssistantIntermediatePersistedEvent(event)) {
          this.patchReducer.reset({
            spaceId: this.spaceId,
            sessionId: this.sessionId,
          });
        }
      }
      if (eventName === "turn.updated") handlers.turnUpdated?.(event);
      if (eventName === "turn.finalized") {
        this.patchReducer.complete({
          spaceId: this.spaceId,
          sessionId: this.sessionId,
          turnId: typeof event.payload.turn === "object" && event.payload.turn && "id" in event.payload.turn ? String(event.payload.turn.id) : null,
        });
        handlers.turnFinalized?.(event);
      }
      if (isAssistantFinalPersistedEvent(event)) {
        this.patchReducer.complete({
          spaceId: this.spaceId,
          sessionId: this.sessionId,
          turnId: getPersistedMessageTurnId(event),
        });
      }
    });
    return () => {
      unsubscribe();
      offRejected();
      releaseRoom();
    };
  }

  on(type: SessionEventName, handler: (event: WebsocketEventPayload) => void) {
    return this.subscribe({
      event: (event) => {
        if (toSessionEventName(event.type) === type) handler(event);
      },
    });
  }
}

export class SessionClient {
  readonly messages: SessionMessagesClient;
  readonly turns: SessionTurnsClient;
  readonly realtime: SessionRealtimeClient;
  readonly generation: SessionGenerationStreamClient;

  constructor(
    readonly spaceId: string,
    readonly id: string,
    private readonly transport: HttpTransport,
    websocketClient: WebsocketClient | null,
  ) {
    this.messages = new SessionMessagesClient(transport, id);
    this.turns = new SessionTurnsClient(transport, id, spaceId);
    this.realtime = new SessionRealtimeClient(websocketClient, spaceId, id);
    this.generation = new SessionGenerationStreamClient(
      websocketClient,
      spaceId,
      id,
      () => this.turns.streamSnapshot(),
    );
  }

  async hookSettings(options: { signal?: AbortSignal } = {}): Promise<SessionHookSettings[]> {
    const path = `/api/spaces/${this.spaceId}/sessions/${this.id}/hook-settings`;
    return (await this.transport.request<{ items: SessionHookSettings[] }>(path, options)).items;
  }

  clearHookState(revision: string) {
    return this.transport.request<{ ok: true }>(`/api/spaces/${this.spaceId}/sessions/${this.id}/hook-settings/${encodeURIComponent(revision)}`, { method: "DELETE" });
  }

  private asksPath(askId?: string) {
    return `/api/spaces/${this.spaceId}/sessions/${this.id}/asks${askId ? `/${askId}` : ""}`;
  }

  async ask(input: CreateAskInput, options: { wait?: boolean; timeoutMs?: number; signal?: AbortSignal } = {}): Promise<Ask> {
    const { ask } = await this.transport.request<{ ask: Ask }>(this.asksPath(), {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(input),
      signal: options.signal,
    });
    return options.wait ? this.getAsk(ask.id, { wait: true, timeoutMs: options.timeoutMs, signal: options.signal }) : ask;
  }

  async asks(options: { status?: "pending" | "all"; signal?: AbortSignal } = {}): Promise<Ask[]> {
    const query = options.status === "all" ? "?status=all" : "";
    return (await this.transport.request<{ asks: Ask[] }>(`${this.asksPath()}${query}`, { signal: options.signal })).asks;
  }

  async getAsk(askId: string, options: { wait?: boolean; timeoutMs?: number; signal?: AbortSignal } = {}): Promise<Ask> {
    const deadline = Date.now() + (options.timeoutMs ?? ASK_WAIT_DEFAULT_MS);
    for (;;) {
      const waitMs = options.wait ? Math.max(0, Math.min(ASK_POLL_MAX_MS, deadline - Date.now())) : 0;
      const { ask } = await this.transport.request<{ ask: Ask }>(`${this.asksPath(askId)}${waitMs ? `?waitMs=${waitMs}` : ""}`, { signal: options.signal });
      if (!options.wait || isAskSettled(ask) || Date.now() >= deadline) return ask;
    }
  }

  async changeAsk(askId: string, answers: Record<string, AskAnswer>, options: { signal?: AbortSignal } = {}): Promise<AskQuestionSet> {
    return this.transport.request<AskQuestionSet>(`${this.asksPath(askId)}/change`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ answers }),
      signal: options.signal,
    });
  }

  async answerAsk(askId: string, answers: Record<string, AskAnswer>): Promise<Ask> {
    return (await this.transport.request<{ ask: Ask }>(`${this.asksPath(askId)}/answer`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ answers } satisfies AnswerAskInput),
    })).ask;
  }

  async cancelAsk(askId: string): Promise<Ask> {
    return (await this.transport.request<{ ask: Ask }>(`${this.asksPath(askId)}/cancel`, { method: "POST" })).ask;
  }

  get(customFetch?: Fetch) {
    return this.transport.request<{ space: SpaceRecord; session: SessionRecord }>(
      `/api/sessions/${this.id}`,
      {
        fetch: customFetch,
      },
    ).then((response) => requireSessionContext(response, this.spaceId, this.id));
  }

  async stats(options: { signal?: AbortSignal } = {}): Promise<{ stats: SessionStats }> {
    const response = await this.transport.request<{ stats: unknown }>(`/api/sessions/${this.id}/stats`, options);
    const stats = readSessionStats({ stats: response.stats });
    if (!stats) throw new Error("Invalid session statistics");
    return { stats };
  }

  /** Space files changed by this session's agent write/edit tool calls. */
  files(options: { limit?: number; signal?: AbortSignal } = {}) {
    const query = options.limit ? `?limit=${options.limit}` : "";
    return this.transport.request<SessionFilesResponse>(
      `/api/sessions/${this.id}/files${query}`,
      { signal: options.signal },
    );
  }

  rename(title: string | null, customFetch?: Fetch) {
    return this.transport.request<{ session: SessionRecord }>(
      `/api/sessions/${this.id}`,
      {
        method: "PATCH",
        body: JSON.stringify({ title }),
        fetch: customFetch,
      },
    );
  }

  /** Archives the Session for every member; its runtime files are evicted after a grace period. */
  archive(customFetch?: Fetch) {
    return this.transport.request<{ session: SessionRecord }>(`/api/sessions/${this.id}/archive`, { method: "PUT", fetch: customFetch });
  }

  unarchive(customFetch?: Fetch) {
    return this.transport.request<{ session: SessionRecord }>(`/api/sessions/${this.id}/archive`, { method: "DELETE", fetch: customFetch });
  }

  steerTurn(turnId: string, customFetch?: Fetch) {
    return this.transport.request<{ ok: true; turn: SessionTurnRecord; affectedTurns: SessionTurnRecord[] }>(
      `/api/spaces/${this.spaceId}/sessions/${this.id}/turns/${turnId}/steer`,
      { method: "POST", fetch: customFetch },
    );
  }

  cancelTurn(turnId: string, customFetch?: Fetch) {
    return this.transport.request<{ ok: true; turn: SessionTurnRecord }>(
      `/api/spaces/${this.spaceId}/sessions/${this.id}/turns/${turnId}/cancel`,
      { method: "POST", fetch: customFetch },
    );
  }

  abort(optionsOrFetch?: { turnId?: string | null } | Fetch, customFetch?: Fetch) {
    const options = typeof optionsOrFetch === "function" ? undefined : optionsOrFetch;
    const fetch = typeof optionsOrFetch === "function" ? optionsOrFetch : customFetch;
    return this.transport.request<{ ok: true }>(
      `/api/sessions/${this.id}/abort`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ turnId: options?.turnId ?? null }),
        fetch,
      },
    );
  }

  turn(turnId: string) {
    return {
      fork: (input: { title?: string | null } = {}) => this.transport.request<{ session: SessionRecord; fork: SessionForkRecord }>(
        `/api/sessions/${this.id}/turns/${turnId}/fork`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(input),
        },
      ),
      speak: () => this.transport.request<SpeakTurnResponse>(
        `/api/sessions/${this.id}/turns/${turnId}/speech`,
        { method: "POST" },
      ),
    };
  }

  subscribe(handlers: SessionSubscriptionHandlers) {
    return this.realtime.subscribe(handlers);
  }

  subscribeGeneration(
    handlers: GenerationStreamSubscriptionHandlers,
    options?: GenerationStreamSubscribeOptions,
  ) {
    return this.generation.subscribe(handlers, options);
  }

  on(type: SessionEventName, handler: (event: WebsocketEventPayload) => void) {
    return this.realtime.on(type, handler);
  }
}

export type SpaceTurnListOptions = {
  author?: SpaceTurnAuthorFilter;
  after?: string | null;
  before?: string | null;
  cursor?: string | null;
  limit?: number;
  sessionId?: string | null;
};

export class SpaceTurnsApi {
  constructor(
    private readonly transport: HttpTransport,
    private readonly spaceId: string,
  ) {}

  list(options: SpaceTurnListOptions = {}, customFetch?: Fetch) {
    const params = new URLSearchParams();
    if (options.author) params.set("author", options.author);
    if (options.after) params.set("after", options.after);
    if (options.before) params.set("before", options.before);
    if (options.cursor) params.set("cursor", options.cursor);
    if (options.limit !== undefined) params.set("limit", String(options.limit));
    if (options.sessionId) params.set("sessionId", options.sessionId);
    const query = params.toString();
    return this.transport.request<SpaceTurnsResponse>(
      `/api/spaces/${this.spaceId}/turns${query ? `?${query}` : ""}`,
      { fetch: customFetch },
    );
  }
}

export class SpaceSessionsApi {
  constructor(
    private readonly transport: HttpTransport,
    private readonly spaceId: string,
    private readonly websocketClient: WebsocketClient | null,
  ) {}

  create(input?: CreateSpaceSessionInput) {
    return this.transport.request<{ ok: true; session: SessionRecord }>(
      `/api/spaces/${this.spaceId}/sessions`,
      {
        method: input?.creationKey === undefined ? "POST" : "PUT",
        headers: {
          "Content-Type": "application/json",
        },
        body: JSON.stringify(input ?? {}),
      },
    );
  }

  list(
    optionsOrFetch?: {
      limit?: number;
      cursor?: string | null;
      includeForks?: boolean;
      archived?: SessionArchiveFilter;
      /** Only these Sessions, at most 100, instead of a page. */
      ids?: string[];
    } | Fetch,
    customFetch?: Fetch,
  ) {
    const options = typeof optionsOrFetch === "function" ? undefined : optionsOrFetch;
    const fetch = typeof optionsOrFetch === "function" ? optionsOrFetch : customFetch;
    const params = new URLSearchParams();
    if (options?.ids) params.set("ids", options.ids.join(","));
    if (options?.limit !== undefined) params.set("limit", String(options.limit));
    if (options?.cursor) params.set("cursor", options.cursor);
    if (options?.includeForks) params.set("includeForks", "1");
    if (options?.archived && options.archived !== "exclude") params.set("archived", options.archived);
    const query = params.toString();
    return this.transport.request<SpaceSessionsResponse>(
      `/api/spaces/${this.spaceId}/sessions${query ? `?${query}` : ""}`,
      {
        fetch,
      },
    );
  }

  byId(sessionId: string) {
    return new SessionClient(this.spaceId, sessionId, this.transport, this.websocketClient);
  }
}

export type WebSocketConnectionState = {
  state: "connecting" | "reconnecting" | "open" | "closed" | "error";
  willReconnect: boolean;
  connectionId?: string | null;
  attempt?: number;
  delayMs?: number;
  recoverable?: boolean;
};

export class SpacePresenceApi {
  constructor(
    private readonly transport: HttpTransport,
    private readonly spaceId: string,
  ) {}

  get(customFetch?: Fetch) {
    return this.transport.request<SpacePresenceSnapshot>(
      `/api/spaces/${this.spaceId}/presence`,
      { fetch: customFetch },
    );
  }
}

export class SpaceEventsApi {
  constructor(
    private readonly websocketClient: WebsocketClient | null,
    private readonly spaceId: string,
  ) {}

  subscribe(handler: (event: WebsocketEventPayload) => void) {
    if (!this.websocketClient) {
      throw new Error("realtime transport is not configured for this client");
    }
    ensureRealtimeConnected(this.websocketClient);
    const room = getRealtimeSpaceRoom(this.spaceId);
    const releaseRoom = this.websocketClient.retainRooms([room]);
    const offRejected = onRoomRejected(this.websocketClient, room, handler);
    const offEvent = this.websocketClient.on("event", (event) => {
      if (event.spaceId !== this.spaceId) return;
      handler(event);
    });
    return () => {
      offEvent();
      offRejected();
      releaseRoom();
    };
  }

  on(type: SpaceEventName, handler: (event: WebsocketEventPayload) => void) {
    return this.subscribe((event) => {
      if (type === "event") {
        handler(event);
        return;
      }
      if (type === "fs.changed" && event.type === "space.fs.changed") {
        handler(event);
        return;
      }
      if (type === "ports.changed" && event.type === "space.ports.changed") {
        handler(event);
        return;
      }
      if (type === "presence.updated" && event.type === "space.presence.updated") {
        handler(event);
        return;
      }
      if (type === "channels.changed" && event.type === "space.channels.changed") {
        handler(event);
        return;
      }
      if (type === "app.version.published" && event.type === "app.version.published") {
        handler(event);
        return;
      }
      if ((type === "app.domain.updated" || type === "app.domain.removed") && event.type === type) {
        handler(event);
        return;
      }
      if (type === "task.created" && event.type === "task.created") {
        handler(event);
        return;
      }
      if (type === "task.updated" && event.type === "task.updated") {
        handler(event);
        return;
      }
      if (toSessionEventName(event.type) === type) handler(event);
    });
  }
}

export class SpaceMembersApi {
  constructor(
    private readonly transport: HttpTransport,
    private readonly spaceId: string,
  ) {}

  list() {
    return this.transport.request<{ items: SpaceMember[] }>(
      `/api/spaces/${this.spaceId}/members`,
    );
  }

  update(userId: string, role: SpaceRole) {
    return this.transport.request<SpaceMember>(
      `/api/spaces/${this.spaceId}/members`,
      {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ userId, role }),
      },
    );
  }

  remove(userId: string) {
    return this.transport.request<{ ok: true }>(
      `/api/spaces/${this.spaceId}/members`,
      {
        method: "DELETE",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ userId }),
      },
    );
  }
}

export class SpaceAccessApi {
  constructor(
    private readonly transport: HttpTransport,
    private readonly spaceId: string,
  ) {}

  get() {
    return this.transport.request<SpaceAccessPolicy>(
      `/api/spaces/${this.spaceId}/access`,
    );
  }

  set(body: { signed_in_user?: SpaceRole | null; anonymous_user?: SpaceRole | null }) {
    return this.transport.request<SpaceAccessPolicy>(
      `/api/spaces/${this.spaceId}/access`,
      {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      },
    );
  }
}

/** Offline access Apps hold on this Space. Ending it keeps each member's interactive grant. */
export class SpaceAppAccessApi {
  constructor(
    private readonly transport: HttpTransport,
    private readonly spaceId: string,
  ) {}

  list() {
    return this.transport.request<{ items: SpaceAppAccessItem[] }>(`/api/spaces/${this.spaceId}/app-access`);
  }

  /** Allowed for the member who granted it and for Space hosts. */
  revoke(grantId: string) {
    return this.transport.request<void>(`/api/spaces/${this.spaceId}/app-access/${encodeURIComponent(grantId)}`, { method: "DELETE" });
  }
}

export class SpaceUsageApi {
  constructor(
    private readonly transport: HttpTransport,
    private readonly spaceId: string,
  ) {}

  get(days = 30, customFetch?: Fetch) {
    const params = new URLSearchParams({ days: String(days) });
    return this.transport.request<SpaceUsageResponse>(
      `/api/spaces/${this.spaceId}/usage?${params.toString()}`,
      { fetch: customFetch },
    );
  }
}

export class SpaceOverviewApi {
  constructor(
    private readonly transport: HttpTransport,
    private readonly spaceId: string,
  ) {}

  get(customFetch?: Fetch) {
    return this.transport.request<SpaceOverview>(`/api/spaces/${this.spaceId}/overview`, { fetch: customFetch });
  }
}

export class SpaceActivityApi {
  constructor(
    private readonly transport: HttpTransport,
    private readonly spaceId: string,
  ) {}

  get(days = 30, customFetch?: Fetch) {
    const params = new URLSearchParams({ days: String(days) });
    return this.transport.request<SpaceActivityResponse>(
      `/api/spaces/${this.spaceId}/activity?${params.toString()}`,
      { fetch: customFetch },
    );
  }
}

/** Connections bound to a Space. Messaging channels can open Chats; GitHub delivers repository events to hooks only. */
export class SpaceChannelsApi {

  constructor(
    private readonly transport: HttpTransport,
    private readonly spaceId: string,
  ) {}

  list() {
    return this.transport.request<SpaceChannel[]>(
      `/api/spaces/${this.spaceId}/channels`,
    );
  }

  /** Bind a connection. Scope contains chat ids or GitHub owner/repo names; null covers the remaining ones. */
  bind(connectionId: string, input: SpaceChannelInput = {}) {
    return this.transport.request<SpaceChannel>(
      `/api/spaces/${this.spaceId}/channels/${connectionId}`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(input),
      },
    );
  }

  /** Changes what is given: `config` keys merge into the current config, and `config: null` clears it. */
  update(connectionId: string, input: SpaceChannelInput) {
    return this.transport.request<SpaceChannel>(
      `/api/spaces/${this.spaceId}/channels/${connectionId}`,
      {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(input),
      },
    );
  }

  /** Runs a connector action the channel allows (`actions`), as the connection's owner. Pass `file` for an `upload` action. */
  run<T = unknown>(connectionId: string, action: string, input: Record<string, unknown> = {}, options?: ConnectionActionOptions) {
    return this.transport.request<ConnectionActionResponse<T>>(this.actionPath(connectionId, action), connectionActionInit(input, options));
  }

  /** Runs a `download` action the channel allows and returns the file it answered with. */
  download(connectionId: string, action: string, input: Record<string, unknown> = {}): Promise<ConnectionActionFile> {
    return downloadConnectionAction(this.transport, this.actionPath(connectionId, action), input);
  }

  private actionPath(connectionId: string, action: string) {
    return `/api/spaces/${this.spaceId}/channels/${connectionId}/actions/${encodeURIComponent(action)}`;
  }

  unbind(connectionId: string) {
    return this.transport.request<{ ok: true }>(
      `/api/spaces/${this.spaceId}/channels/${connectionId}`,
      { method: "DELETE" },
    );
  }
}

export class SpaceModsApi {
  constructor(
    private readonly transport: HttpTransport,
    private readonly spaceId: string,
  ) {}

  list() {
    return this.transport.request<{ items: SpaceModListItem[] }>(
      `/api/spaces/${this.spaceId}/mods`,
    );
  }

  create(input: { modSpaceId: string; name?: string | null; mountSlug?: string | null }) {
    return this.transport.request<{ item: SpaceModListItem; sandboxRestarting: boolean }>(
      `/api/spaces/${this.spaceId}/mods`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(input),
      },
    );
  }

  update(modId: string, input: { name?: string | null; mountSlug?: string; enabled?: boolean; sortOrder?: number }) {
    return this.transport.request<{ item: SpaceModListItem; sandboxRestarting: boolean }>(
      `/api/spaces/${this.spaceId}/mods/${modId}`,
      {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(input),
      },
    );
  }

  remove(modId: string) {
    return this.transport.request<{ ok: true; sandboxRestarting: boolean }>(
      `/api/spaces/${this.spaceId}/mods/${modId}`,
      { method: "DELETE" },
    );
  }

  reorder(ids: string[]) {
    return this.transport.request<{ items: SpaceModListItem[]; sandboxRestarting: boolean }>(
      `/api/spaces/${this.spaceId}/mods/reorder`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ids }),
      },
    );
  }
}

/**
 * Inbound webhooks declared by `.cohub/hooks/<name>.yml` with `on.event: webhook`.
 * The trigger endpoint is unauthenticated; the hook's optional `on.secret` is the credential.
 */
export class SpaceWebhooksApi {
  constructor(
    private readonly transport: HttpTransport,
    private readonly spaceId: string,
  ) {}

  list(customFetch?: Fetch) {
    return this.transport.request<{ items: SpaceWebhookListItem[] }>(
      `/api/spaces/${this.spaceId}/webhooks`,
      { fetch: customFetch },
    );
  }

  /** Path a caller POSTs to; prefix with the API origin. */
  path(name: string) {
    return `/api/spaces/${this.spaceId}/webhooks/${encodeURIComponent(name)}`;
  }

  trigger(name: string, body: unknown = null, options: { secret?: string | null } = {}) {
    return this.transport.request<SpaceWebhookTriggerResponse>(this.path(name), {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        ...(options.secret ? { [SPACE_HOOK_WEBHOOK_SECRET_HEADER]: options.secret } : {}),
      },
      body: JSON.stringify(body ?? null),
      skipUnauthorizedHandler: true,
    });
  }
}

export class SpaceEnvApi {
  constructor(
    private readonly transport: HttpTransport,
    private readonly spaceId: string,
  ) {}

  list() {
    return this.transport.request<{ env: SpaceEnvInput[] }>(
      `/api/spaces/${this.spaceId}/env`,
    );
  }

  create(input: SpaceEnvInput) {
    return this.transport.request<{ env: SpaceEnvInput[] }>(
      `/api/spaces/${this.spaceId}/env`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(input),
      },
    );
  }

  update(name: string, input: string | Partial<Omit<SpaceEnvInput, "name">>) {
    return this.transport.request<{ env: SpaceEnvInput[] }>(
      `/api/spaces/${this.spaceId}/env/${encodeURIComponent(name)}`,
      {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(typeof input === "string" ? { value: input } : input),
      },
    );
  }

  remove(name: string) {
    return this.transport.request<{ env: SpaceEnvInput[] }>(
      `/api/spaces/${this.spaceId}/env/${encodeURIComponent(name)}`,
      { method: "DELETE" },
    );
  }
}

export type SpaceSandboxRecord = {
  provider?: "cloud" | "local";
  status: string | null;
  runtimeStatus?: string | null;
  podName?: string | null;
  desiredImage?: string | null;
  reportedImageVersion?: string | null;
  lastHeartbeatAt?: string | null;
  lastActivityAt?: string | null;
  reportedAt?: string | null;
  stoppedAt?: string | null;
  stopReason?: string | null;
  meta?: (Record<string, unknown> & { setup?: SandboxSetupInfo | null }) | null;
};

export class SpaceSandboxApi {
  constructor(
    private readonly transport: HttpTransport,
    private readonly spaceId: string,
  ) {}

  get() {
    return this.transport.request<{ sandbox: SpaceSandboxRecord | null }>(
      `/api/spaces/${this.spaceId}/sandbox`,
    );
  }

  ports() {
    return this.transport.request<{ endpoints: SpacePublicEndpoints }>(
      `/api/spaces/${this.spaceId}/sandbox/ports`,
    );
  }

  recreate() {
    return this.transport.request<{
      ok: boolean;
      status?: string;
      verified?: boolean;
      checks?: Record<string, boolean> | null;
      message?: string;
    }>(`/api/spaces/${this.spaceId}/sandbox/recreate`, {
      method: "POST",
    });
  }
}

export type SpaceRunCommandResponse = { taskRunId: string };

export class SpaceLabelsApi {
  constructor(
    private readonly transport: HttpTransport,
    private readonly spaceId: string,
  ) {}

  list() {
    return this.transport.request<{ labels: LabelListItem[] }>(
      `/api/spaces/${this.spaceId}/labels`,
    );
  }

  create(labelRef: string) {
    return this.transport.request<{ labels: LabelListItem[] }>(
      `/api/spaces/${this.spaceId}/labels`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ labelRef }),
      },
    );
  }

  update(labelRef: string, input: { name?: string; parentRef?: string | null; rank?: number }) {
    return this.transport.request<{ label: LabelListItem }>(
      `/api/spaces/${this.spaceId}/labels/by-ref`,
      {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ labelRef, ...input }),
      },
    );
  }

  delete(labelRef: string) {
    const params = new URLSearchParams({ ref: labelRef });
    return this.transport.request<{ ok: true }>(
      `/api/spaces/${this.spaceId}/labels/by-ref?${params.toString()}`,
      { method: "DELETE" },
    );
  }

  reorder(labelRefs: string[]) {
    return this.transport.request<{ labels: LabelListItem[] }>(
      `/api/spaces/${this.spaceId}/labels/reorder`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ labelRefs }),
      },
    );
  }

  listItems(labelRef: string, input?: { limit?: number; cursor?: string | null }) {
    const params = new URLSearchParams({ ref: labelRef });
    if (input?.limit) params.set("limit", String(input.limit));
    if (input?.cursor) params.set("cursor", input.cursor);
    return this.transport.request<LabelItemsResponse>(
      `/api/spaces/${this.spaceId}/labels/items?${params.toString()}`,
    );
  }

  attach(labelRef: string, input: { resourceType: LabelResourceType; resourceRef: string }) {
    return this.transport.request<{ assignment: LabelAssignmentRecord }>(
      `/api/spaces/${this.spaceId}/labels/attach`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ labelRef, ...input }),
      },
    );
  }

  detach(labelRef: string, input: { resourceType: LabelResourceType; resourceRef: string }) {
    return this.transport.request<{ ok: true }>(
      `/api/spaces/${this.spaceId}/labels/detach`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ labelRef, ...input }),
      },
    );
  }

  getResourceLabels(resourceType: LabelResourceType, resourceRef: string) {
    const params = new URLSearchParams({ resourceRef });
    return this.transport.request<{ labels: LabelListItem[]; assignments: LabelAssignmentRecord[] }>(
      `/api/spaces/${this.spaceId}/resources/${resourceType}/labels?${params.toString()}`,
    );
  }

  patchResourceLabels(resourceType: LabelResourceType, resourceRef: string, input: PatchResourceLabelsInput) {
    const params = new URLSearchParams({ resourceRef });
    return this.transport.request<PatchResourceLabelsResponse>(
      `/api/spaces/${this.spaceId}/resources/${resourceType}/labels?${params.toString()}`,
      {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(input),
      },
    );
  }

  setResourceLabels(resourceType: LabelResourceType, resourceRef: string, labelRefs: string[]) {
    const params = new URLSearchParams({ resourceRef });
    return this.transport.request<{ labels: LabelListItem[]; assignments: LabelAssignmentRecord[] }>(
      `/api/spaces/${this.spaceId}/resources/${resourceType}/labels?${params.toString()}`,
      {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ labelRefs }),
      },
    );
  }
}

export class SpaceCommerceApi {
  constructor(
    private readonly transport: HttpTransport,
    private readonly spaceId: string,
  ) {}

  setup() {
    return this.transport.request<{ businessKey: string }>(
      `/api/spaces/${this.spaceId}/commerce/setup`,
      { method: "POST" },
    );
  }

  listProducts() {
    return this.transport.request<{ products: import("../types.js").SpaceCommerceProduct[]; businessKey: string }>(
      `/api/spaces/${this.spaceId}/commerce/products`,
    );
  }

  createProduct(input: {
    key?: string;
    name: string;
    description?: string;
    amountUsd: number;
    cohubBalanceUsd?: number;
    status?: "draft" | "active";
    visibility?: "public" | "private";
  }) {
    return this.transport.request<{ product: import("../types.js").SpaceCommerceProduct; businessKey: string }>(
      `/api/spaces/${this.spaceId}/commerce/products`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(input),
      },
    );
  }

  updateProduct(productKey: string, input: {
    name?: string;
    description?: string | null;
    status?: "draft" | "active" | "archived";
    visibility?: "public" | "private";
  }) {
    return this.transport.request<{ product: import("../types.js").SpaceCommerceProduct; businessKey: string }>(
      `/api/spaces/${this.spaceId}/commerce/products/${encodeURIComponent(productKey)}`,
      {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(input),
      },
    );
  }

  listBenefits() {
    return this.transport.request<{ benefits: import("../types.js").SpaceCommerceBenefit[]; businessKey: string }>(
      `/api/spaces/${this.spaceId}/commerce/benefits`,
    );
  }

  createBenefit(input: {
    key?: string;
    name: string;
    description?: string;
    type?: "feature" | "credits";
    metadata?: Record<string, string | number | boolean>;
    amount?: number;
    expiresInDays?: number;
  }) {
    return this.transport.request<{ benefit: import("../types.js").SpaceCommerceBenefit; businessKey: string }>(
      `/api/spaces/${this.spaceId}/commerce/benefits`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(input),
      },
    );
  }

  updateBenefit(benefitKey: string, input: {
    name?: string;
    description?: string | null;
    status?: "active" | "archived";
    metadata?: Record<string, string | number | boolean>;
  }) {
    return this.transport.request<{ benefit: import("../types.js").SpaceCommerceBenefit; businessKey: string }>(
      `/api/spaces/${this.spaceId}/commerce/benefits/${encodeURIComponent(benefitKey)}`,
      {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(input),
      },
    );
  }

  listProductBenefits() {
    return this.transport.request<{ productBenefits: import("../types.js").SpaceCommerceProductBenefitBinding[]; businessKey: string }>(
      `/api/spaces/${this.spaceId}/commerce/product-benefits`,
    );
  }

  bindProductBenefit(input: { productKey: string; benefitKey: string }) {
    return this.transport.request<{ productBenefit: import("../types.js").SpaceCommerceProductBenefitBinding; businessKey: string }>(
      `/api/spaces/${this.spaceId}/commerce/product-benefits`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(input),
      },
    );
  }

  unbindProductBenefit(input: { productKey: string; benefitKey: string }) {
    const params = new URLSearchParams({ productKey: input.productKey, benefitKey: input.benefitKey });
    return this.transport.request<{ ok: true; businessKey: string }>(
      `/api/spaces/${this.spaceId}/commerce/product-benefits?${params.toString()}`,
      { method: "DELETE" },
    );
  }

  listOrders(input?: { page?: number; limit?: number }) {
    const params = new URLSearchParams();
    if (input?.page) params.set("page", String(input.page));
    if (input?.limit) params.set("limit", String(input.limit));
    return this.transport.request<{ orders: import("../types.js").SpaceCommerceOrder[]; pagination: { hasMore: boolean; nextPage: number | null }; businessKey: string }>(
      `/api/spaces/${this.spaceId}/commerce/orders${params.toString() ? `?${params.toString()}` : ""}`,
    );
  }
}

export class SpaceCheckpointFilesApi {
  constructor(
    private readonly transport: HttpTransport,
    private readonly spaceId: string,
    private readonly checkpointId: string,
  ) {}

  list(path?: string, customFetch?: Fetch): Promise<SpaceFsTreeResponse>;
  list(path: string, options: FileListOptions): Promise<SpaceFsTreePage>;
  list(path = "", options?: Fetch | FileListOptions) {
    return listDirectory(this.transport, `/api/spaces/${this.spaceId}/checkpoints/${this.checkpointId}/fs/tree`, path, options);
  }

  /** @deprecated Use `get()` or `resolve()`. */
  read(path: string, customFetch?: Fetch, signal?: AbortSignal) {
    const params = new URLSearchParams({ path });
    return this.transport.request<SpaceFsFileResponse>(
      `/api/spaces/${this.spaceId}/checkpoints/${this.checkpointId}/fs/file?${params.toString()}`,
      { fetch: customFetch, signal },
    );
  }

  async get(path: string, options: { signal?: AbortSignal } = {}): Promise<SpaceFile | null> {
    const { signal } = options;
    try {
      const file = await this.read(path, undefined, signal);
      return deliveredSpaceFile(file, (url) => this.transport.fetchExternal(url, { signal }));
    } catch (error) {
      return nullWhenMissing(error);
    }
  }

  async saveSource(path: string, customFetch?: Fetch): Promise<SpaceFileSaveSource> {
    const source = spaceFileSaveSource(await this.read(path, customFetch));
    if (!source) throw new HttpError(`Checkpoint file cannot be saved: ${path}`, 404, null);
    return source;
  }

  /** A browser-ready URL for a saved file; null when it was not saved. */
  async resolve(path: string, options: ResolveFileOptions = {}): Promise<ResolvedFile | null> {
    let file: SpaceFsFileResponse;
    try {
      file = await this.read(path);
    } catch (error) {
      if (error instanceof HttpError && (error.status === 404 || error.status === 410)) return null;
      throw error;
    }
    if (file.delivery === "url" && file.url) return resolvedFileUrl(file.url, file);
    return (options.purpose ?? "preview") === "preview" ? { url: inlineFileDataUrl(file) } : null;
  }
}

async function hydrateCheckpointDiffSummary(
  summary: CheckpointDiffSummary,
  customFetch?: Fetch,
): Promise<CheckpointDiffSummary> {
  if (summary.delivery !== "url" || !summary.url) {
    return { ...summary, delivery: summary.delivery ?? "inline" };
  }
  const fetchImpl = customFetch ?? fetch;
  const response = await fetchImpl(summary.url);
  if (!response.ok) {
    throw new HttpError(`Failed to load checkpoint diff (${response.status})`, response.status, null);
  }
  const body = (await response.json()) as CheckpointDiffSummary;
  return {
    ...body,
    // Preserve envelope metadata from the API response.
    delivery: "inline",
    url: summary.url,
    precomputed: summary.precomputed ?? body.precomputed ?? true,
    headCheckpointId: body.headCheckpointId || summary.headCheckpointId,
    headCommitHash: body.headCommitHash || summary.headCommitHash,
    baseCheckpointId: body.baseCheckpointId ?? summary.baseCheckpointId,
    baseCommitHash: body.baseCommitHash ?? summary.baseCommitHash,
  };
}

async function hydrateCheckpointDiffFile(
  file: CheckpointDiffFileResponse,
  customFetch?: Fetch,
): Promise<CheckpointDiffFileResponse> {
  if (file.delivery !== "url" || !file.url) {
    return { ...file, delivery: file.delivery ?? "inline" };
  }
  // Precomputed non-text markers never put lines on OSS — keep the envelope as-is.
  if (file.kind !== "text") {
    return { ...file, delivery: file.delivery ?? "url" };
  }
  const fetchImpl = customFetch ?? fetch;
  const response = await fetchImpl(file.url);
  if (!response.ok) {
    throw new HttpError(`Failed to load file diff (${response.status})`, response.status, null);
  }
  const body = (await response.json()) as CheckpointDiffFileResponse;
  return {
    ...body,
    // Prefer hydrated patch body; keep envelope metadata as fallback.
    path: body.path || file.path,
    oldPath: body.oldPath ?? file.oldPath ?? null,
    status: body.status ?? file.status,
    kind: body.kind ?? file.kind,
    delivery: "inline",
    url: file.url,
  };
}

export class SpaceCheckpointDiffApi {
  constructor(
    private readonly transport: HttpTransport,
    private readonly spaceId: string,
    private readonly checkpointId: string,
  ) {}

  async summary(options?: { base?: string | null }, customFetch?: Fetch) {
    const params = new URLSearchParams();
    if (options?.base) params.set("base", options.base);
    const query = params.toString();
    const summary = await this.transport.request<CheckpointDiffSummary>(
      `/api/spaces/${this.spaceId}/checkpoints/${this.checkpointId}/fs/diff${query ? `?${query}` : ""}`,
      { fetch: customFetch },
    );
    return hydrateCheckpointDiffSummary(summary, customFetch);
  }

  async file(path: string, options?: { base?: string | null }, customFetch?: Fetch) {
    const params = new URLSearchParams({ path });
    if (options?.base) params.set("base", options.base);
    const file = await this.transport.request<CheckpointDiffFileResponse>(
      `/api/spaces/${this.spaceId}/checkpoints/${this.checkpointId}/fs/diff/file?${params.toString()}`,
      { fetch: customFetch },
    );
    return hydrateCheckpointDiffFile(file, customFetch);
  }
}

export class SpaceCheckpointApi {
  readonly files: SpaceCheckpointFilesApi;
  readonly diff: SpaceCheckpointDiffApi;

  constructor(
    private readonly transport: HttpTransport,
    private readonly spaceId: string,
    readonly id: string,
  ) {
    this.files = new SpaceCheckpointFilesApi(transport, spaceId, id);
    this.diff = new SpaceCheckpointDiffApi(transport, spaceId, id);
  }

  get(customFetch?: Fetch) {
    return this.transport.request<SpaceCheckpointDetailResponse>(
      `/api/spaces/${this.spaceId}/checkpoints/${this.id}`,
      { fetch: customFetch },
    );
  }

  /** The Board as this checkpoint captured it, by id or by `.board` path. */
  async board(target: string, customFetch?: Fetch) {
    const boardId = isBoardPath(target)
      ? await readBoardId(customFetch ? filesThrough(this.files, customFetch) : this.files, target)
      : target;
    return this.transport.request<BoardCheckpointReadResult>(
      `/api/spaces/${this.spaceId}/checkpoints/${this.id}/boards/${encodeURIComponent(boardId)}`,
      { fetch: customFetch },
    );
  }
}

export type CheckpointListPageInfo = { hasMore: boolean; nextCursor: string | null };
export type CheckpointListOptions = { limit?: number; cursor?: string | null };
export type CheckpointListResponse = { checkpoints: CheckpointRecord[]; pageInfo?: CheckpointListPageInfo };

export type SpaceCheckpointsApi = ((checkpointId: string) => SpaceCheckpointApi) & {
  checkpoint: (checkpointId: string) => SpaceCheckpointApi;
  latest: () => SpaceCheckpointApi;
  create: (description?: string | null) => Promise<{ ok: true; taskRunId: string; existing?: boolean }>;
  list: (options?: CheckpointListOptions) => Promise<CheckpointListResponse>;
  get: (checkpointId: string, customFetch?: Fetch) => Promise<SpaceCheckpointDetailResponse>;
};

function createSpaceCheckpointsApi(transport: HttpTransport, spaceId: string): SpaceCheckpointsApi {
  const checkpoint = (checkpointId: string) => new SpaceCheckpointApi(transport, spaceId, checkpointId);
  return Object.assign(checkpoint, {
    checkpoint,
    latest: () => checkpoint("latest"),
    create: (description?: string | null) => transport.request<{ ok: true; taskRunId: string; existing?: boolean }>(
      `/api/spaces/${spaceId}/checkpoints`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ description: description ?? null }),
      },
    ),
    list: (options?: CheckpointListOptions) => {
      const params = new URLSearchParams();
      if (options?.limit !== undefined) params.set("limit", String(options.limit));
      if (options?.cursor) params.set("cursor", options.cursor);
      const query = params.toString();
      return transport.request<CheckpointListResponse>(
        `/api/spaces/${spaceId}/checkpoints${query ? `?${query}` : ""}`,
      );
    },
    get: (checkpointId: string, customFetch?: Fetch) => checkpoint(checkpointId).get(customFetch),
  });
}

export class SpaceClient {
  readonly files: SpaceFilesApi;
  readonly publicFiles: SpacePublicFilesApi;
  readonly sessions: SpaceSessionsApi;
  readonly turns: SpaceTurnsApi;
  readonly members: SpaceMembersApi;
  readonly presence: SpacePresenceApi;
  readonly access: SpaceAccessApi;
  readonly appAccess: SpaceAppAccessApi;
  readonly checkpoints: SpaceCheckpointsApi;
  readonly usage: SpaceUsageApi;
  readonly activity: SpaceActivityApi;
  readonly overview: SpaceOverviewApi;
  readonly channels: SpaceChannelsApi;
  readonly mods: SpaceModsApi;
  readonly webhooks: SpaceWebhooksApi;
  readonly env: SpaceEnvApi;
  readonly sandbox: SpaceSandboxApi;
  readonly displays: SpaceDisplaysApi;
  readonly invitations: SpaceInvitationsApi;
  readonly labels: SpaceLabelsApi;
  readonly boards: SpaceBoardsApi;
  readonly wallet: SpaceWalletApi;
  readonly commerce: SpaceCommerceApi;

  constructor(
    readonly id: string,
    private readonly transport: HttpTransport,
    private readonly websocketClient: WebsocketClient | null,
    fileServices: SpaceFileServices,
  ) {
    this.files = new SpaceFilesApi(transport, id, fileServices);
    this.publicFiles = new SpacePublicFilesApi(transport, id);
    this.sessions = new SpaceSessionsApi(transport, id, websocketClient);
    this.turns = new SpaceTurnsApi(transport, id);
    this.members = new SpaceMembersApi(transport, id);
    this.presence = new SpacePresenceApi(transport, id);
    this.access = new SpaceAccessApi(transport, id);
    this.appAccess = new SpaceAppAccessApi(transport, id);
    this.checkpoints = createSpaceCheckpointsApi(transport, id);
    this.usage = new SpaceUsageApi(transport, id);
    this.activity = new SpaceActivityApi(transport, id);
    this.overview = new SpaceOverviewApi(transport, id);
    this.channels = new SpaceChannelsApi(transport, id);
    this.mods = new SpaceModsApi(transport, id);
    this.webhooks = new SpaceWebhooksApi(transport, id);
    this.env = new SpaceEnvApi(transport, id);
    this.sandbox = new SpaceSandboxApi(transport, id);
    this.displays = new SpaceDisplaysApi(transport, id, fileServices?.local, this.files);
    this.invitations = new SpaceInvitationsApi(transport, id);
    this.labels = new SpaceLabelsApi(transport, id);
    this.boards = new SpaceBoardsApi(transport, id, websocketClient, this.files);
    this.wallet = new SpaceWalletApi(transport, id);
    this.commerce = new SpaceCommerceApi(transport, id);
  }

  get(customFetch?: Fetch) {
    return this.transport.request<SpaceRecord>(`/api/spaces/${this.id}`, {
      fetch: customFetch,
    });
  }

  prepareRuntimeArchive(index: import("@cohub/protocol").HarnessArchiveIndex, options: { signal?: AbortSignal } = {}) {
    return this.transport.request<{ uploads: import("@cohub/protocol").RuntimeArchiveUpload[] }>(`/api/spaces/${this.id}/runtime/archives/prepare`, {
      method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(index), signal: options.signal,
    });
  }

  commitRuntimeArchive(index: import("@cohub/protocol").HarnessArchiveIndex, options: { signal?: AbortSignal } = {}) {
    return this.transport.request<{ ready: true }>(`/api/spaces/${this.id}/runtime/archives/commit`, {
      method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(index), signal: options.signal,
    });
  }

  getRuntimeArchive(sessionId: string, turnId: string, options: { signal?: AbortSignal } = {}) {
    return this.transport.request<import("@cohub/protocol").RuntimeArchivePage>(
      `/api/spaces/${this.id}/runtime/archives/${sessionId}/${turnId}`, { signal: options.signal },
    );
  }

  importMachineChats(filter: import("@cohub/protocol").ChatImportFilter = {}) {
    return this.transport.request<{ accepted: boolean }>(`/api/spaces/${this.id}/runtime/chats/import`, {
      method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(filter),
    });
  }

  requestRuntimeCatalogRefresh(harness: import("@cohub/protocol").LocalHarness) {
    return this.transport.request<{ accepted: boolean }>(`/api/spaces/${this.id}/runtime/models/${harness}/refresh`, { method: "POST" });
  }

  getRuntime(customFetch?: Fetch, options: { signal?: AbortSignal } = {}) {
    return this.transport.request<import("@cohub/protocol").RuntimeStatus>(
      `/api/spaces/${this.id}/runtime`, { fetch: customFetch, signal: options.signal },
    );
  }

  getSessionRuntime(sessionId: string, customFetch?: Fetch) {
    return this.transport.request<import("@cohub/protocol").RuntimeSessionRecoveryStatus>(
      `/api/spaces/${this.id}/sessions/${sessionId}/runtime`, { fetch: customFetch },
    );
  }

  confirmRuntimeStopped(sessionId: string, confirmation: import("@cohub/protocol").RuntimeStopConfirmation) {
    return this.transport.request<{ accepted: true }>(`/api/spaces/${this.id}/sessions/${sessionId}/runtime/confirm-stopped`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(confirmation) });
  }

  /** Pending local Harness approvals of a Session, and whether the caller may answer them. */
  getSessionApprovals(sessionId: string, customFetch?: Fetch) {
    return this.transport.request<{ approvals: import("@cohub/protocol").SessionApproval[]; canDecide: boolean }>(
      `/api/spaces/${this.id}/sessions/${sessionId}/approvals`, { fetch: customFetch },
    );
  }

  decideApproval(sessionId: string, approvalId: string, decision: import("@cohub/protocol").ApprovalDecision) {
    return this.transport.request<{ accepted: true }>(`/api/spaces/${this.id}/sessions/${sessionId}/approvals/${approvalId}`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ decision }) });
  }

  getStartup(customFetch?: Fetch) {
    return this.transport.request<SpaceStartupResponse>(
      `/api/spaces/${this.id}/startup`,
      { fetch: customFetch },
    );
  }

  prompt(input: CreateSpacePromptInput) {
    // JSON turns NaN/Infinity into null, which the API reads as "not set".
    if (input.contextWindow != null && !(Number.isSafeInteger(input.contextWindow) && input.contextWindow > 0)) {
      return Promise.reject(new Error("contextWindow must be a positive integer"));
    }
    if (input.temperature != null && !Number.isFinite(input.temperature)) {
      return Promise.reject(new Error("temperature must be a finite number"));
    }
    if (input.maxTokens != null && !(Number.isSafeInteger(input.maxTokens) && input.maxTokens > 0)) {
      return Promise.reject(new Error("maxTokens must be a positive integer"));
    }
    return this.transport.request<CreateSpacePromptResponse>(
      `/api/spaces/${this.id}/prompt`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(input),
      },
    );
  }

  /**
   * Raw LLM completion. Caller fully controls messages and optional system prompt file.
   * Non-streaming JSON response. Use `streamCompletion` for SSE.
   */
  completion(input: Omit<CreateSpaceCompletionInput, "stream"> & { stream?: false | null }) {
    return this.transport.request<SpaceCompletionResult>(
      `/api/spaces/${this.id}/completions`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ...input, stream: false }),
      },
    );
  }

  /** Raw LLM completion with SSE events. Yields deltas; returns the final aggregated result. */
  async *streamCompletion(
    input: Omit<CreateSpaceCompletionInput, "stream">,
    options?: { signal?: AbortSignal },
  ): AsyncGenerator<SpaceCompletionStreamEvent, SpaceCompletionResult> {
    const signal = options?.signal;
    if (signal?.aborted) {
      throw signal.reason instanceof Error ? signal.reason : new Error("aborted");
    }

    const raw = await this.transport.raw(`/api/spaces/${this.id}/completions`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Accept: "text/event-stream",
      },
      body: JSON.stringify({ ...input, stream: true }),
      signal,
    });

    const contentType = raw.response.headers.get("content-type") ?? "";
    if (!contentType.includes("text/event-stream")) {
      const body = await raw.json().catch(() => null);
      if (body && typeof body === "object" && "completionId" in (body as object)) {
        const result = body as SpaceCompletionResult;
        yield {
          type: "done",
          completionId: result.completionId,
          message: result.message,
          usage: result.usage,
          ...(result.contextFallbacks ? { contextFallbacks: result.contextFallbacks } : {}),
        };
        return result;
      }
      const message = body && typeof body === "object" && typeof (body as { message?: unknown }).message === "string"
        ? (body as { message: string }).message
        : "Unexpected completion response";
      throw new HttpError(message, raw.response.status, body);
    }

    if (!raw.response.body) {
      throw new HttpError("Empty completion stream", 502, null);
    }

    const reader = raw.response.body.getReader();
    const decoder = new TextDecoder();
    let buffer = "";
    let result: SpaceCompletionResult | null = null;
    let meta: Extract<SpaceCompletionStreamEvent, { type: "meta" }> | null = null;
    let lastUsage: SpaceCompletionResult["usage"] = null;
    let readerReleased = false;

    const releaseReader = async () => {
      if (readerReleased) return;
      readerReleased = true;
      try {
        await reader.cancel();
      } catch {
        // ignore cancel races after normal completion/abort
      }
    };

    const onAbort = () => {
      void releaseReader();
    };
    signal?.addEventListener("abort", onAbort, { once: true });

    const consume = (event: SpaceCompletionStreamEvent) => {
      if (event.type === "meta") meta = event;
      if (event.type === "usage") lastUsage = event.usage;
      if (event.type === "done") {
        result = {
          completionId: event.completionId,
          provider: meta?.provider ?? "",
          model: meta?.model ?? "",
          systemPromptPath: meta?.systemPromptPath ?? null,
          message: event.message,
          usage: event.usage ?? lastUsage,
          ...(event.contextFallbacks ? { contextFallbacks: event.contextFallbacks } : {}),
        };
      }
      if (event.type === "error") {
        throw new HttpError(event.message, 502, event);
      }
    };

    const parseDataLine = (chunk: string): SpaceCompletionStreamEvent | null => {
      const dataLine = chunk
        .split("\n")
        .map((line) => line.trimEnd())
        .find((line) => line.startsWith("data:"));
      if (!dataLine) return null;
      const payload = dataLine.slice(5).trim();
      if (!payload || payload === "[DONE]") return null;
      try {
        return JSON.parse(payload) as SpaceCompletionStreamEvent;
      } catch {
        return null;
      }
    };

    try {
      while (true) {
        if (signal?.aborted) {
          throw signal.reason instanceof Error ? signal.reason : new Error("aborted");
        }
        const { done, value } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        const chunks = buffer.split("\n\n");
        buffer = chunks.pop() ?? "";
        for (const chunk of chunks) {
          const event = parseDataLine(chunk);
          if (!event) continue;
          consume(event);
          yield event;
        }
      }

      if (buffer.trim()) {
        const event = parseDataLine(buffer);
        if (event) {
          consume(event);
          yield event;
        }
      }

      if (!result) {
        throw new HttpError("Completion stream ended without a result", 502, null);
      }
      return result;
    } finally {
      signal?.removeEventListener("abort", onAbort);
      await releaseReader();
    }
  }

  decision(input: CreateSpaceDecisionInput, options: { signal?: AbortSignal } = {}) {
    return this.transport.request<SpaceDecisionResult>(`/api/spaces/${this.id}/decisions`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(input),
      signal: options.signal,
    });
  }

  update(input: { name?: string; slug?: string | null }) {
    return this.transport.request<{ space: SpaceRecord }>(`/api/spaces/${this.id}`, {
      method: "PATCH",
      headers: {
        "Content-Type": "application/json",
      },
      body: JSON.stringify(input),
    });
  }

  rename(name: string) {
    return this.update({ name });
  }

  profile(body: { description?: string | null; avatarUrl?: string | null; likeSticker?: SpaceLikeSticker | null; fundingEnabled?: boolean }) {
    return this.transport.request<{ space: SpaceRecord }>(
      `/api/spaces/${this.id}/profile`,
      {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      },
    );
  }

  runCommand(input: { command: string }) {
    return this.transport.request<SpaceRunCommandResponse>(
      `/api/spaces/${this.id}/commands`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(input),
      },
    );
  }

  getConfig() {
    return this.transport.request<SpaceConfigResponse>(
      `/api/spaces/${this.id}/config`,
    );
  }

  updateConfig(input: SpaceConfigInput) {
    return this.transport.request<SpaceConfigUpdateResponse>(
      `/api/spaces/${this.id}/config`,
      {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(input),
      },
    );
  }

  session(sessionId: string) {
    return new SessionClient(this.id, sessionId, this.transport, this.websocketClient);
  }

  /** @deprecated A Board needs no Space: use `boards.byId`. */
  board(boardId: string) {
    return this.boards.byId(boardId);
  }

  updatePresence(meta?: Record<string, unknown> | null) {
    if (!this.websocketClient) return Promise.resolve();
    return this.websocketClient.updatePresence({ spaceId: this.id, meta: meta ?? null });
  }

  subscribe(handler: (event: WebsocketEventPayload) => void) {
    return new SpaceEventsApi(this.websocketClient, this.id).subscribe(handler);
  }

  on(type: SpaceEventName, handler: (event: WebsocketEventPayload) => void) {
    return new SpaceEventsApi(this.websocketClient, this.id).on(type, handler);
  }
}
