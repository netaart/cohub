import { context, trace, SpanStatusCode } from "@opentelemetry/api";
import { apps, boards, spaces } from "@cohub/db";
import { AppRoomStore } from "@cohub/infra/app-room";
import { createLogger } from "@cohub/infra/logging";
import { getTracer, extractTrace } from "@cohub/infra/tracing/propagator";
import { gatewayInboundEventSchema, type GatewayInboundEvent } from "@cohub/protocol/gateway";
import { UPLOAD_ERROR_BATCH_TOO_LARGE, UPLOAD_ERROR_FILE_TOO_LARGE, UPLOAD_MAX_BATCH_BYTES, UPLOAD_MAX_FILE_BYTES } from "@cohub/protocol";
import { parseRealtimeRoom, type RealtimeRoomRejection } from "@cohub/protocol/realtime";
import { dispatchSpacePresenceUpdated } from "../../realtime-events.js";
import { getSpacePresenceSnapshot } from "../../space-presence.js";
import { Hono } from "hono";
import { handleInboundEvent, resolveChannelInboundForEventWithLock } from "../../channels.js";
import { syncListeners } from "../../channel-listeners.js";
import { connections } from "../../connections.js";
import { notSuspended, type Permission } from "@cohub/core/permissions";
import { hasPermission } from "../../permissions.js";
import { type BoardAccess, canAccessBoard, readBoardSpace } from "../../board-access.js";
import { ensureInternalRequest, getOptionalAuth, getAppSessionPrincipal, requireValidId, useAccountPrincipal } from "../../lib/middleware.js";
import { getSpaceById } from "../../space-sessions.js";
import { canViewPublishedApp } from "../../app-access.js";
import { getSpaceSandboxBySpaceId } from "../../space-sandboxes.js";
import { reportLocalRuntimeStatus, type LocalRuntimeStatusReport } from "../../lib/sandbox/local-runtime-status.js";
import { runtimeWorkspaceKey } from "@cohub/protocol";
import { redisCommandClient } from "../../redis.js";
import {
  PublicAssetConfigError,
  PublicAssetValidationError,
  createInternalPublicAssetUploadPlan,
  isAllowedPublicAssetDownloadUrl,
} from "../../public-asset-storage.js";
import { UserUploadConfigError } from "../../user-upload-storage.js";
import { nativeRuntimeEventSchema } from "@cohub/protocol";
import { NativeTurnError, ingestNativeTurns, knownNativeTurns, observeNativeTurn, stageNativeMessages } from "../../native-turns.js";
import { reconcileNativeTasks, recordNativeTask } from "../../native-tasks.js";
import { publishNativeIngest } from "../../native-ingest-events.js";
import { publishNativeProgress } from "../../native-turn-progress.js";
import { ApprovalError, closeRuntimeApproval, openRuntimeApproval } from "../../runtime-approvals.js";
import { openRuntimeAsk } from "../../runtime-asks.js";
import { AskError } from "@cohub/core/asks";

const nativeLogger = createLogger({ serviceName: "cohub-api" });
const nativeErrorFields = ["code", "detail", "hint", "constraint", "table", "column", "schema", "position"] as const;
const serializeNativeError = (error: unknown): unknown => {
  if (!(error instanceof Error)) return error;
  const source = error as Error & Record<string, unknown>;
  return {
    name: error.name,
    message: error.message,
    stack: error.stack,
    ...Object.fromEntries(nativeErrorFields.flatMap((key) => source[key] === undefined ? [] : [[key, source[key]]])),
    cause: source.cause instanceof Error ? serializeNativeError(source.cause) : source.cause,
  };
};
import {
  beginSpaceUploadComplete,
  buildSpaceUploadObjectKey,
  cancelSpaceUploadComplete,
  createPresignedGetUrl,
  createPresignedPutUrl,
  createSpaceUploadId,
  deleteSpaceUploadManifest,
  getSpaceUploadManifest,
  saveSpaceUploadManifest,
  type SpaceUploadManifestEntry,
} from "../../space-upload-storage.js";
import { consumeUploadQuota, UploadRateLimitError, uploadRateLimitedResponse } from "../../upload-quota.js";
import { enqueueSandboxUploadFilesJob } from "../../sandbox-bash-queue.js";
import { db } from "../../db/index.js";
import { and, eq, isNotNull } from "drizzle-orm";
import { isSpaceSuspended, spaceSuspended } from "../../space-suspension.js";
import { getAppRoomById, serializeAppRoom, verifyAppRoomTicket, verifyHostedRoomTicket } from "../../app-rooms.js";

const logger = createLogger({ serviceName: "cohub-api" });
const tracer = getTracer("cohub-api");
const router = new Hono();

router.post("/suspensions", async (c) => {
  const forbidden = ensureInternalRequest(c);
  if (forbidden) return forbidden;
  const rows = await db.select({ spaceId: spaces.id, boardId: boards.id }).from(spaces)
    .leftJoin(boards, eq(boards.spaceId, spaces.id)).where(isNotNull(spaces.suspendedAt));
  return c.json({ spaceIds: [...new Set(rows.map((row) => row.spaceId))], boardIds: rows.flatMap((row) => row.boardId ?? []) });
});

const MAX_GATEWAY_ATTACHMENT_IMAGES = 8;
const MAX_GATEWAY_ATTACHMENT_FILES = 20;
const invalidUploadPathChars = new Set(["<", ">", ":", "\"", "/", "\\", "|", "?", "*"]);

const isSafeUploadPathPart = (part: string) =>
  part.length > 0 &&
  part.length <= 255 &&
  part !== "." &&
  part !== ".." &&
  Array.from(part).every((char) => !invalidUploadPathChars.has(char) && char.charCodeAt(0) > 0x1f);

const safeUploadPath = (value: string) => {
  const parts = value.split("/").map((part) => part.trim()).filter(Boolean);
  if (parts.length === 0 || parts.some((part) => !isSafeUploadPathPart(part))) return null;
  return parts.join("/");
};

const attachmentPlanErrorResponse = (error: unknown) => {
  if (error instanceof PublicAssetValidationError) {
    return { status: error.code ? 413 : 400, body: { ...(error.code ? { code: error.code } : {}), message: error.message } };
  }
  if (error instanceof PublicAssetConfigError || error instanceof UserUploadConfigError) {
    return { status: 503, body: { message: "public asset storage is not configured" } };
  }
  return null;
};

const recordSpanError = (span: ReturnType<typeof tracer.startSpan>, error: unknown) => {
  span.recordException(error instanceof Error ? error : new Error(String(error)));
  span.setStatus({ code: SpanStatusCode.ERROR, message: String(error) });
};

router.post("/reconcile-channels", async (c) => {
  const forbidden = ensureInternalRequest(c);
  if (forbidden) return forbidden;

  const span = tracer.startSpan("api.gateway_channels.reconcile");
  try {
    return c.json({ ok: true, stats: await syncListeners() });
  } catch (error) {
    recordSpanError(span, error);
    logger.error("[Listeners] reconcile failed", error);
    return c.json({ ok: false, message: "gateway channel reconcile failed" }, 500);
  } finally {
    span.end();
  }
});

router.post("/repository-access", async (c) => {
  const forbidden = ensureInternalRequest(c);
  if (forbidden) return forbidden;
  const { connectionId, repo, repositoryId } = await c.req.json<{ connectionId: string; repo: string; repositoryId: number }>();
  if (!requireValidId(connectionId) || !Number.isSafeInteger(repositoryId)) return c.json({ allowed: false }, 400);
  return c.json({ allowed: await connections.mayHearRepository(connectionId, repo, repositoryId) });
});

router.post("/listener-sign-in", async (c) => {
  const forbidden = ensureInternalRequest(c);
  if (forbidden) return forbidden;
  const body = await c.req.json<{ connectionId?: string }>().catch(() => null);
  const signIn = body?.connectionId && requireValidId(body.connectionId) ? await connections.listenerSignIn(body.connectionId) : null;
  if (!signIn) return c.json({ message: "connection is not available to listen on" }, 404);
  c.header("Cache-Control", "no-store");
  return c.json({ connector: signIn.connector, accountId: signIn.accountId, credentials: signIn.credentials });
});

router.post("/listener-refused", async (c) => {
  const forbidden = ensureInternalRequest(c);
  if (forbidden) return forbidden;
  const body = await c.req.json<{ connectionId?: string; reason?: string; rev?: number }>().catch(() => null);
  if (!body?.connectionId || !requireValidId(body.connectionId)) return c.json({ message: "connectionId is required" }, 400);
  if (typeof body.rev !== "number") return c.json({ message: "rev is required" }, 400);
  await connections.refuse(body.connectionId, typeof body.reason === "string" && body.reason ? body.reason : "The service refused the sign-in", body.rev);
  return c.json({ ok: true });
});

router.post("/space-presence-updated", async (c) => {
  const forbidden = ensureInternalRequest(c);
  if (forbidden) return forbidden;

  const body = await c.req.json<{ spaceId?: string }>().catch(() => null);
  const spaceId = typeof body?.spaceId === "string" ? body.spaceId.trim() : "";
  if (!spaceId || !requireValidId(spaceId)) return c.json({ ok: false, message: "spaceId is required" }, 400);

  const snapshot = await getSpacePresenceSnapshot(spaceId);
  await dispatchSpacePresenceUpdated(snapshot);
  return c.json({ ok: true, snapshot });
});

router.post("/authorize-realtime-rooms", async (c) => {
  const forbidden = ensureInternalRequest(c);
  if (forbidden) return forbidden;

  const user = getOptionalAuth(c);

  const body = await c.req.json<{ rooms?: string[] }>().catch(() => null);
  const requestedRooms = Array.isArray(body?.rooms) ? Array.from(new Set(body.rooms.filter((room): room is string => typeof room === "string").map((room) => room.trim()).filter(Boolean))) : [];
  if (requestedRooms.length === 0) return c.json({ ok: true, rooms: [], rejected: [] });

  const accepted: string[] = [];
  const rejected: RealtimeRoomRejection[] = [];
  const permitted = (room: string, permission: Permission, spaceId: string) =>
    hasPermission(user, permission, { spaceId }).catch((error) => {
      logger.warn("[RealtimeRooms] failed to authorize room", { room, userId: user?.uuid, error });
      return null;
    });
  const reject = (room: string, allowed: boolean | null, message: string) =>
    rejected.push(
      allowed === null
        ? { room, code: "UNAVAILABLE", message: "Room authorization is unavailable" }
        : { room, code: "FORBIDDEN", message },
    );

  for (const room of requestedRooms) {
    const parsed = parseRealtimeRoom(room);
    if (!parsed) {
      rejected.push({ room, code: "BAD_ROOM", message: "Invalid room" });
      continue;
    }
    const normalizedRoom = `${parsed.kind}:${parsed.id}`;

    if (parsed.kind === "board") {
      const spaceId = requireValidId(parsed.id) ? await readBoardSpace(parsed.id) : null;
      const allowed = spaceId ? await permitted(room, "file.view.filtered", spaceId) : false;
      if (allowed) accepted.push(normalizedRoom);
      else reject(room, allowed, "Missing Board view permission");
      continue;
    }

    if (!user) {
      rejected.push({ room, code: "FORBIDDEN", message: "Sign in to follow this room" });
      continue;
    }

    if (parsed.kind === "user") {
      if (parsed.id === user.uuid) {
        accepted.push(normalizedRoom);
      } else {
        rejected.push({ room, code: "FORBIDDEN", message: "Cannot subscribe to another user" });
      }
      continue;
    }

    if (parsed.kind === "room") {
      rejected.push({ room, code: "FORBIDDEN", message: "App rooms require room admission" });
      continue;
    }

    const allowed = await permitted(room, "space.view", parsed.id);
    if (allowed) accepted.push(normalizedRoom);
    else reject(room, allowed, "Missing space.view permission");
  }

  return c.json({ ok: true, rooms: accepted, rejected });
});

router.post("/authorize-app-room", async (c) => {
  const forbidden = ensureInternalRequest(c);
  if (forbidden) return forbidden;

  // Accounts join rooms the host opens on an App's behalf, such as a Board App's.
  const principal = getAppSessionPrincipal(c);
  const account = principal ? null : getOptionalAuth(c);
  const userUuid = principal?.userUuid ?? account?.uuid;
  if (!userUuid) return c.json({ ok: false, message: "an App session or account is required" }, 403);
  const body = await c.req.json<{ roomId?: string; ticket?: string }>().catch(() => null);
  const roomId = typeof body?.roomId === "string" ? body.roomId.trim() : "";
  const ticket = typeof body?.ticket === "string" ? body.ticket.trim() : "";
  const ticketPayload = ticket ? verifyAppRoomTicket(ticket) : null;
  if (!requireValidId(roomId) || !ticketPayload || ticketPayload.roomId !== roomId) {
    return c.json({ ok: false, message: "invalid room admission" }, 403);
  }
  if (
    ticketPayload.userUuid !== userUuid ||
    (principal && (ticketPayload.appId !== principal.appId || principal.spaceId.length === 0))
  ) return c.json({ ok: false, message: "invalid room admission" }, 403);

  const room = await getAppRoomById(roomId);
  if (!room || room.appId !== ticketPayload.appId) {
    return c.json({ ok: false, message: "room not found" }, 404);
  }
  const [app] = await db.select({ status: apps.status, spaceId: apps.spaceId })
    .from(apps)
    .where(and(eq(apps.id, ticketPayload.appId), notSuspended(apps.spaceId)))
    .limit(1);
  const available = principal ? app?.spaceId === principal.spaceId : await canViewPublishedApp(account, ticketPayload.appId);
  if (app?.status !== "published" || !available) {
    return c.json({ ok: false, message: "app is unavailable" }, 403);
  }

  return c.json({
    ok: true,
    room: serializeAppRoom(room),
    spaceId: app.spaceId,
    participantId: ticketPayload.participantId,
    userKey: ticketPayload.userKey,
  });
});

router.post("/authorize-hosted-room", async (c) => {
  const forbidden = ensureInternalRequest(c);
  if (forbidden) return forbidden;
  const user = useAccountPrincipal(c);
  if (user instanceof Response) return user;
  const body = await c.req.json<{ roomId?: string; ticket?: string }>().catch(() => null);
  const roomId = body?.roomId;
  const ticket = typeof body?.ticket === "string" ? verifyHostedRoomTicket(body.ticket) : null;
  if (!roomId || !requireValidId(roomId) || ticket?.roomId !== roomId || ticket.userUuid !== user.uuid) {
    return c.json({ ok: false, message: "invalid room admission" }, 403);
  }
  const seat = { roomId, participantId: ticket.participantId, owner: `seat:${ticket.participantId}` };
  const store = new AppRoomStore(redisCommandClient);
  if (await store.renew(seat) !== "active") return c.json({ ok: false, message: "room seat is no longer active" }, 403);
  const room = await getAppRoomById(roomId);
  if (!room || room.appId !== ticket.appId) return c.json({ ok: false, message: "room not found" }, 404);
  const [app] = await db.select({ status: apps.status, spaceId: apps.spaceId }).from(apps).where(and(eq(apps.id, room.appId), notSuspended(apps.spaceId))).limit(1);
  if (app?.status !== "published") return c.json({ ok: false, message: "app is unavailable" }, 403);
  return c.json({
    ok: true,
    room: serializeAppRoom(room),
    spaceId: app.spaceId,
    participantId: ticket.participantId,
  });
});

router.post("/authorize-board-awareness", async (c) => {
  const forbidden = ensureInternalRequest(c);
  if (forbidden) return forbidden;

  const user = getOptionalAuth(c);
  if (!user) return c.json({ ok: false, message: "authentication is required" }, 401);

  const body = await c.req.json<{ boardId?: string; permission?: BoardAccess }>().catch(() => null);
  const boardId = typeof body?.boardId === "string" ? body.boardId.trim() : "";
  const permission = body?.permission === "edit" ? "edit" : "view";
  if (!requireValidId(boardId)) return c.json({ ok: false, message: "a valid boardId is required" }, 400);

  const spaceId = await readBoardSpace(boardId);
  if (!spaceId) return c.json({ ok: false, message: "board not found" }, 404);
  const allowed = await canAccessBoard(user, spaceId, permission).catch((error) => {
    logger.warn("[BoardAwareness] failed to authorize update", { boardId, spaceId, permission, userId: user.uuid, error });
    return false;
  });
  if (!allowed) return c.json({ ok: false, message: `missing Board ${permission} permission` }, 403);
  return c.json({ ok: true, boardId, spaceId, permission });
});

// POST /internal/gateway/local-sandbox/authorize
// Called by the gateway relay when a local sandbox runner opens its control
// connection. Verifies the forwarded user token has sandbox.manage on the space
// and that the space is configured for a local sandbox provider.
router.post("/native-runtime-event", async (c) => {
  const forbidden = ensureInternalRequest(c);
  if (forbidden) return forbidden;
  const body = await c.req.json<{ spaceId?: string; ownerUserId?: string; event?: unknown }>().catch(() => null);
  const spaceId = typeof body?.spaceId === "string" ? body.spaceId.trim() : "";
  const ownerUserId = typeof body?.ownerUserId === "string" ? body.ownerUserId.trim() : "";
  const parsed = nativeRuntimeEventSchema.safeParse(body?.event);
  if (!requireValidId(spaceId) || !ownerUserId) return c.json({ message: "invalid native runtime event" }, 400);
  if (await isSpaceSuspended(spaceId)) return spaceSuspended(c);
  // Earlier CLIs send `start` / `complete` / `heartbeat`; they keep running Cohub Turns, and this says why their native sync stopped.
  if (!parsed.success) return c.json({ message: "Unsupported native sync event; upgrade the Cohub CLI" }, 400);
  const event = parsed.data;
  try {
    if (event.type === "ingest") {
      const { effects, ...result } = await ingestNativeTurns(spaceId, ownerUserId, event.input);
      void publishNativeIngest(spaceId, effects).catch((error) => nativeLogger.warn("[NativeTurn] ingest notify failed", { error }));
      return c.json({ result });
    }
    if (event.type === "known") return c.json({ result: await knownNativeTurns(spaceId, event.input.turnIds) });
    if (event.type === "messages") return c.json({ result: await stageNativeMessages(spaceId, ownerUserId, event.sessionId, event.turnId, event.input) });
    if (event.type === "progress") return c.json({ result: await publishNativeProgress(spaceId, ownerUserId, event.sessionId, event.turnId, event.progress) });
    if (event.type === "approval") return c.json({ result: await openRuntimeApproval(spaceId, event.sessionId, event.turnId, event.approval) });
    if (event.type === "approval.closed") return c.json({ result: await closeRuntimeApproval(spaceId, event.sessionId, event.approvalId) });
    if (event.type === "ask") return c.json({ result: await openRuntimeAsk(spaceId, ownerUserId, event) });
    if (event.type === "task") return c.json({ result: await recordNativeTask(spaceId, ownerUserId, event.input) });
    if (event.type === "tasks") return c.json({ result: await reconcileNativeTasks(spaceId, event.input.running) });
    return c.json({ result: await observeNativeTurn(spaceId, ownerUserId, event.sessionId, event.turnId, event.controllable) });
  } catch (error) {
    // Business rejections keep their status; unexpected failures stay 500 so the Daemon retries the same batch.
    if (error instanceof NativeTurnError) return c.json({ message: error.message }, error.status);
    if (error instanceof ApprovalError) return c.json({ message: error.message }, error.status);
    if (error instanceof AskError) return c.json({ code: error.code, message: error.message }, error.status);
    const identity = event.type === "ingest"
      ? { sessionId: null, turnId: event.input.turns[0]?.turnId ?? null }
      : event.type === "task" ? { sessionId: null, turnId: event.input.turnId }
      : event.type === "known" || event.type === "tasks" ? { sessionId: null, turnId: null } : { sessionId: event.sessionId, turnId: event.turnId };
    nativeLogger.error("[NativeTurn] event failed; client batch retained", {
      eventType: event.type, spaceId, ownerUserId, ...identity, error: serializeNativeError(error),
    });
    return c.json({ message: "Native sync unavailable; retry the same batch" }, 500);
  }
});

router.post("/local-sandbox/authorize", async (c) => {
  const forbidden = ensureInternalRequest(c);
  if (forbidden) return forbidden;

  const user = getOptionalAuth(c);
  if (!user) return c.json({ ok: false, message: "authentication is required" }, 401);

  const body = await c.req.json<{ spaceId?: string }>().catch(() => null);
  const spaceId = typeof body?.spaceId === "string" ? body.spaceId.trim() : "";
  if (!spaceId || !requireValidId(spaceId)) return c.json({ ok: false, message: "spaceId is required" }, 400);

  const space = await getSpaceById(spaceId);
  if (!space) return c.json({ ok: false, message: "space not found" }, 404);

  const allowed = await hasPermission(user, "sandbox.manage", { spaceId }).catch((error) => {
    logger.warn("[LocalSandbox] failed to authorize connect", { spaceId, userId: user.uuid, error });
    return false;
  });
  if (!allowed) return c.json({ ok: false, message: "missing sandbox.manage permission" }, 403);

  const sandbox = await getSpaceSandboxBySpaceId(spaceId);
  if (sandbox?.provider !== "local") {
    return c.json({ ok: false, message: "space is not configured for a local sandbox" }, 409);
  }
  if (sandbox.machineId) {
    return c.json({ ok: false, message: "space is served by a machine; stop that with cohub machine unserve first" }, 409);
  }

  return c.json({ ok: true, spaceId, userId: user.uuid });
});

// POST /internal/gateway/local-sandbox/status
// Called by the gateway relay to report a local sandbox's connection state. The
// gateway is the sole status reporter for local sandboxes: on connect it
// publishes a ready status plus the relay wsEndpoint; on disconnect it marks the
// sandbox stopped(disconnected).
router.post("/local-sandbox/status", async (c) => {
  const forbidden = ensureInternalRequest(c);
  if (forbidden) return forbidden;

  const body = await c.req.json<LocalRuntimeStatusReport>().catch(() => null);
  const spaceId = typeof body?.spaceId === "string" ? body.spaceId.trim() : "";
  if (!body || !requireValidId(spaceId)) return c.json({ ok: false, message: "spaceId is required" }, 400);
  if (!["ready", "stopped"].includes(body.status)) return c.json({ ok: false, message: "Invalid status" }, 400);
  const found = await reportLocalRuntimeStatus(db, { ...body, spaceId }, () => redisCommandClient.get(runtimeWorkspaceKey(spaceId)));
  if (!found) return c.json({ ok: false, message: "local sandbox not found" }, 404);

  return c.json({ ok: true });
});



router.post("/attachments/plan", async (c) => {
  const forbidden = ensureInternalRequest(c);
  if (forbidden) return forbidden;

  const body = await c.req.json<{
    event: GatewayInboundEvent;
    images?: Array<{ id: string; size: number; mimeType: string; filename?: string | null }>;
    files?: Array<{ id: string; name: string; relativePath?: string | null; size: number; mimeType?: string | null }>;
  }>().catch(() => null);
  const parsed = gatewayInboundEventSchema.safeParse(body?.event);
  if (!parsed.success) return c.json({ message: "invalid gateway attachment event", issues: parsed.error.issues }, 400);

  const resolved = await resolveChannelInboundForEventWithLock(parsed.data);
  if (!resolved) return c.json({ message: "gateway inbound already processed" }, 409);

  const requestedImages = Array.isArray(body?.images) ? body.images : [];
  const requestedFiles = Array.isArray(body?.files) ? body.files : [];
  if (requestedImages.length > MAX_GATEWAY_ATTACHMENT_IMAGES) return c.json({ message: "too many images" }, 413);
  // An image's private file slot is a fallback for the same bytes, not another attachment.
  const imageFileIds = new Set(requestedImages.map((image) => `imgfile-${image.id}`));
  const ordinaryFileCount = requestedFiles.filter((file) => !imageFileIds.has(String(file?.id ?? ""))).length;
  const imageFileSlotCount = requestedFiles.length - ordinaryFileCount;
  if (ordinaryFileCount > MAX_GATEWAY_ATTACHMENT_FILES) return c.json({ message: "too many files" }, 413);
  if (imageFileSlotCount > MAX_GATEWAY_ATTACHMENT_IMAGES) return c.json({ message: "too many images" }, 413);
  if (imageFileSlotCount > 0 && imageFileSlotCount !== requestedImages.length) {
    return c.json({ message: "image file slot count must match images" }, 400);
  }

  const seenImageIds = new Set<string>();
  const imagePlans = [];
  for (const image of requestedImages) {
    if (!/^[a-zA-Z0-9_-]{1,80}$/.test(image.id) || seenImageIds.has(image.id)) return c.json({ message: "image ids must be unique safe strings" }, 400);
    seenImageIds.add(image.id);
    try {
      const plan = createInternalPublicAssetUploadPlan({
        purpose: "chat_attachment",
        userUuid: resolved.userId,
        spaceId: resolved.spaceId,
        sessionId: resolved.sessionId,
        file: {
          size: image.size,
          mimeType: image.mimeType,
          filename: image.filename ?? undefined,
        },
      });
      imagePlans.push({
        id: image.id,
        filename: image.filename ?? null,
        ...plan.asset,
        expiresAt: plan.expiresAt,
      });
    } catch (error) {
      const response = attachmentPlanErrorResponse(error);
      if (response) return c.json(response.body, response.status as never);
      throw error;
    }
  }
  const files = requestedFiles;
  const uploadId = files.length > 0 ? createSpaceUploadId() : null;
  const fileEntries: SpaceUploadManifestEntry[] = [];
  if (uploadId) {
    const seenFileIds = new Set<string>();
    const seenRelativePaths = new Set<string>();
    for (const file of files) {
      if (!/^[a-zA-Z0-9_-]{1,80}$/.test(file.id) || seenFileIds.has(file.id)) return c.json({ message: "file ids must be unique safe strings" }, 400);
      seenFileIds.add(file.id);
      if (!Number.isSafeInteger(file.size) || file.size < 0 || file.size > UPLOAD_MAX_FILE_BYTES) return c.json({ code: UPLOAD_ERROR_FILE_TOO_LARGE, message: "file too large" }, 413);
      const relativePath = safeUploadPath(file.relativePath?.trim() || file.name);
      if (!relativePath) return c.json({ message: "invalid upload path" }, 400);
      if (seenRelativePaths.has(relativePath)) return c.json({ message: "duplicate upload path" }, 400);
      seenRelativePaths.add(relativePath);
      const name = relativePath.split("/").at(-1) ?? file.name;
      fileEntries.push({
        id: file.id,
        name,
        relativePath,
        size: file.size,
        mimeType: file.mimeType ?? null,
        objectKey: buildSpaceUploadObjectKey({ spaceId: resolved.spaceId, uploadId, entryId: file.id }),
      });
    }
  }
  // Charge the logical attachments once. Image file slots are fallback paths
  // for the same image bytes, not additional uploads.
  const ordinaryFiles = fileEntries.filter((file) => !imageFileIds.has(file.id));
  try {
    await consumeUploadQuota(redisCommandClient, resolved.userId, {
      entryCount: imagePlans.length + ordinaryFiles.length,
      totalBytes: requestedImages.reduce((sum, image) => sum + image.size, 0)
        + ordinaryFiles.reduce((sum, file) => sum + file.size, 0),
    });
  } catch (error) {
    if (!(error instanceof UploadRateLimitError)) throw error;
    return uploadRateLimitedResponse(c, error);
  }
  if (uploadId && fileEntries.length > 0) {
    await saveSpaceUploadManifest({
      uploadId,
      spaceId: resolved.spaceId,
      userId: resolved.userId,
      destination: { kind: "sandbox_tmp", sessionId: resolved.sessionId || undefined },
      entries: fileEntries,
      createdAt: new Date().toISOString(),
      expiresAt: new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString(),
    });
  }
  const filePlans = fileEntries.map((file) => {
    if (!file.objectKey) throw new Error("upload objectKey is required");
    const signed = createPresignedPutUrl(file.objectKey, file.mimeType, file.size);
    return { id: file.id, name: file.name, relativePath: file.relativePath, objectKey: file.objectKey, uploadUrl: signed.uploadUrl, uploadHeaders: signed.headers, expiresAt: signed.expiresAt };
  });

  return c.json({
    ok: true,
    spaceId: resolved.spaceId,
    sessionId: resolved.sessionId,
    userId: resolved.userId,
    bindingKey: resolved.bindingKey,
    images: imagePlans,
    files: { uploadId, entries: filePlans },
  });
});


/** Materialize durable public URLs into sandbox without a second gateway upload. */
router.post("/attachments/materialize", async (c) => {
  const forbidden = ensureInternalRequest(c);
  if (forbidden) return forbidden;

  const body = await c.req.json<{
    spaceId?: string;
    sessionId?: string | null;
    userId?: string;
    files?: Array<{
      id?: string;
      name: string;
      relativePath: string;
      size: number;
      mimeType?: string | null;
      downloadUrl: string;
    }>;
  }>().catch(() => null);

  const spaceId = body?.spaceId?.trim();
  const sessionIdHint = body?.sessionId?.trim() || null;
  const userId = body?.userId?.trim() || null;
  const files = Array.isArray(body?.files) ? body.files : [];
  if (!spaceId || !requireValidId(spaceId)) return c.json({ message: "space not found" }, 404);
  if (await isSpaceSuspended(spaceId)) return spaceSuspended(c);
  if (files.length === 0) return c.json({ message: "files are required" }, 400);
  if (files.length > MAX_GATEWAY_ATTACHMENT_FILES + MAX_GATEWAY_ATTACHMENT_IMAGES) {
    return c.json({ message: "too many files" }, 413);
  }

  try {
    const seenPaths = new Set<string>();
    let totalBytes = 0;
    const prepared: Array<{
      id: string | null;
      relativePath: string;
      name: string;
      size: number;
      mimeType: string | null;
      downloadUrl: string;
    }> = [];

    for (const file of files) {
      if (typeof file.name !== "string" || !file.name || file.name.length > 255) {
        return c.json({ message: "invalid file name" }, 400);
      }
      const relativePath = safeUploadPath(file.relativePath?.trim() || file.name);
      if (!relativePath) return c.json({ message: "invalid upload path" }, 400);
      if (seenPaths.has(relativePath)) return c.json({ message: "duplicate upload path" }, 400);
      seenPaths.add(relativePath);
      if (!Number.isSafeInteger(file.size) || file.size < 0 || file.size > UPLOAD_MAX_FILE_BYTES) {
        return c.json({ code: UPLOAD_ERROR_FILE_TOO_LARGE, message: "file too large" }, 413);
      }
      if (typeof file.downloadUrl !== "string" || !isAllowedPublicAssetDownloadUrl(file.downloadUrl)) {
        return c.json({ message: "invalid download url" }, 400);
      }
      totalBytes += file.size;
      if (totalBytes > UPLOAD_MAX_BATCH_BYTES) return c.json({ code: UPLOAD_ERROR_BATCH_TOO_LARGE, message: "upload too large" }, 413);
      prepared.push({
        id: typeof file.id === "string" ? file.id : null,
        relativePath,
        name: relativePath.split("/").at(-1) ?? file.name,
        size: file.size,
        mimeType: file.mimeType ?? null,
        downloadUrl: file.downloadUrl,
      });
    }

    if (userId) {
      await consumeUploadQuota(redisCommandClient, userId, {
        entryCount: prepared.length,
        totalBytes: prepared.reduce((sum, file) => sum + file.size, 0),
      });
    }

    const uploadId = createSpaceUploadId();
    const destinationRoot = `/tmp/uploads/${uploadId}`;
    const sessionId = sessionIdHint && requireValidId(sessionIdHint) ? sessionIdHint : `upload:${uploadId}`;
    const result = await enqueueSandboxUploadFilesJob({
      spaceId,
      sessionId,
      uploadId,
      destinationRoot,
      files: prepared.map((file) => ({
        relativePath: file.relativePath,
        name: file.name,
        size: file.size,
        mimeType: file.mimeType,
        downloadUrl: file.downloadUrl,
      })),
    });

    // Best-effort id → path mapping by relativePath.
    const pathById: Record<string, string> = {};
    for (const file of prepared) {
      if (!file.id) continue;
      const match = result.uploaded.find(
        (uploaded) =>
          uploaded.path.endsWith(`/${file.relativePath}`) ||
          uploaded.path.endsWith(file.relativePath) ||
          uploaded.name === file.name,
      );
      if (match?.path) pathById[file.id] = match.path;
    }

    return c.json({ ok: true, uploaded: result.uploaded, pathById });
  } catch (error) {
    if (error instanceof UploadRateLimitError) return uploadRateLimitedResponse(c, error);
    logger.error("[GatewayAttachment] failed to materialize remote files", error, { spaceId });
    return c.json({ message: "failed to materialize" }, 500);
  }
});

router.post("/attachments/complete", async (c) => {
  const forbidden = ensureInternalRequest(c);
  if (forbidden) return forbidden;

  const body = await c.req.json<{ spaceId?: string; uploadId?: string; entryIds?: string[] }>().catch(() => null);
  const spaceId = body?.spaceId?.trim();
  const uploadId = body?.uploadId?.trim();
  const entryIds = Array.isArray(body?.entryIds) ? body.entryIds.filter((id): id is string => typeof id === "string" && id.trim().length > 0) : [];
  if (!spaceId || !requireValidId(spaceId) || !uploadId || entryIds.length === 0) return c.json({ message: "spaceId, uploadId and entryIds are required" }, 400);
  if (await isSpaceSuspended(spaceId)) return spaceSuspended(c);

  const completeState = await beginSpaceUploadComplete(spaceId, uploadId);
  if (!completeState.acquired) return c.json({ message: "upload is already being completed" }, 409);

  try {
    const manifest = await getSpaceUploadManifest(spaceId, uploadId);
    if (!manifest) {
      await cancelSpaceUploadComplete(spaceId, uploadId);
      return c.json({ message: "upload not found" }, 404);
    }
    const completedIds = new Set(entryIds);
    const entries = manifest.entries.filter((entry) => completedIds.has(entry.id));
    if (entries.length === 0) {
      await cancelSpaceUploadComplete(spaceId, uploadId);
      return c.json({ message: "no completed entries" }, 400);
    }

    const destinationRoot = manifest.destination.kind === "sandbox_tmp"
      ? `/tmp/uploads/${manifest.uploadId}`
      : "/workspace";
    const sessionId = manifest.destination.kind === "sandbox_tmp"
      ? (manifest.destination.sessionId || `upload:${uploadId}`)
      : `upload:${uploadId}`;
    const result = await enqueueSandboxUploadFilesJob({
      spaceId,
      sessionId,
      uploadId,
      destinationRoot,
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
        };
      }),
    });
    await deleteSpaceUploadManifest(spaceId, uploadId);
    return c.json({ ok: true, uploaded: result.uploaded });
  } catch (error) {
    await cancelSpaceUploadComplete(spaceId, uploadId);
    logger.error("[GatewayAttachment] failed to complete upload", error, { spaceId, uploadId });
    return c.json({ message: "failed to complete upload" }, 500);
  }
});

router.post("/inbound", async (c) => {
  const forbidden = ensureInternalRequest(c);
  if (forbidden) return forbidden;

  const body = await c.req.json().catch(() => null);
  const parsed = gatewayInboundEventSchema.safeParse(body);
  if (!parsed.success) return c.json({ message: "invalid gateway inbound event", issues: parsed.error.issues }, 400);

  const event = parsed.data;
  const parentCtx = extractTrace(event as unknown as Record<string, unknown>);
  const span = tracer.startSpan("api.gateway_inbound.handle", {
    attributes: {
      "event.id": event.eventId,
      "event.type": event.eventType,
      "channel.id": event.channelId,
      provider: event.provider,
    },
  });

  try {
    await context.with(trace.setSpan(parentCtx, span), async () => {
      await handleInboundEvent(event);
    });
    return c.json({ ok: true });
  } catch (error) {
    recordSpanError(span, error);
    throw error;
  } finally {
    span.end();
  }
});

export default router;
