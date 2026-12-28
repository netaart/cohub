import { readFreshSessionStats } from "@cohub/protocol/model";
import { refreshSessionStats } from "@cohub/core/sessions";
import { db } from "../db/index.js";
import { createLogger } from "@cohub/infra/logging";
import { randomUUID } from "node:crypto";
import { type Context, Hono } from "hono";
import { SessionRunningError } from "@cohub/core/labels";
import { isSpaceSuspended, spaceSuspended } from "../space-suspension.js";
import { hasPermission, resolvePermissionAccess } from "../permissions.js";
import { getAppSessionAppId, getOptionalAuth, useAuth, requireValidId, authzDenied } from "../lib/middleware.js";
import {
  attachActiveTurns,
  getSpaceById,
  getSpaceSessionById,
  getSessionMessageById,
  hydrateSessionParticipantProfiles,
  listSessionMessages,
  enqueueSessionAbort,
  enqueueSessionFork,
  updateSpaceSessionInfo,
} from "../space-sessions.js";
import { markMessageAsFull, summarizeMessageForHistory } from "../session-content.js";
import { createSignedTurnUrls, findLatestVisibleAgentEntryId, getSessionTurnById, getSessionTurnSequenceById, hydrateTurnAuthorProfiles, listSessionTurnIndex, listSessionTurns, listSessionTurnWindow } from "../session-turns.js";
import { clearSessionStreamSnapshot, getSessionStreamSnapshot } from "../session-stream-snapshot.js";
import { createSessionFork, listSessionForksForSessions } from "../session-forks.js";
import { dispatchLabelAssignmentsUpdated } from "../realtime-events.js";
import { buildSessionTurnResponse } from "../session-turn-response.js";
import { parseSessionTitleInput } from "../session-title-input.js";
import { changeSessionArchive } from "../session-archive.js";
import { canForkTurn, isNativeClientTurn, NATIVE_STOP_CONFIRMATION_REQUIRED, SESSION_TURN_SIGNED_URL_LIMIT, type SpeakTurnResponse } from "@cohub/protocol";
import { BillingAccessBlockedError } from "@cohub/billing";
import { billingBlockedResponse } from "../lib/billing-blocked.js";
import { getRequestSource } from "../lib/request-source.js";
import { GenerationRequestError } from "../generations/enqueue.js";
import { speakTurn, SpeechError } from "../speech.js";
import type { SessionFilesResponse } from "@cohub/protocol/model";
import { getSessionRuntimeRecovery, getSessionRuntimeTurn } from "../runtime.js";
import { listSessionFiles } from "../session-files.js";
import { toSessionSpace } from "../session-space.js";
import { getRequestAttribution } from "../lib/request-attribution.js";


const logger = createLogger({ serviceName: "cohub-api" });
const router = new Hono();

router.get("/:id/stats", async (c) => {
  const user = getOptionalAuth(c);
  const sessionId = c.req.param("id");
  if (!requireValidId(sessionId)) return c.json({ message: "Session not found" }, 404);
  const session = await getSpaceSessionById(sessionId);
  if (!session) return c.json({ message: "Session not found" }, 404);
  if (!(await hasPermission(user, "session.view", { spaceId: session.spaceId, sessionId }))) return authzDenied(c);
  const cached = readFreshSessionStats(session.meta);
  if (cached) return c.json({ stats: cached });
  const result = await refreshSessionStats(db, sessionId);
  if (!result) return c.json({ message: "Session not found" }, 404);
  return c.json({ stats: result.stats });
});

router.post("/:id/turns/:turnId/fork", async (c) => {
  const user = useAuth(c);
  if (user instanceof Response) return user;
  const sessionId = c.req.param("id");
  const turnId = c.req.param("turnId");
  if (!sessionId || !requireValidId(sessionId)) return c.json({ message: "session not found" }, 404);
  if (!turnId || !requireValidId(turnId)) return c.json({ message: "turn not found" }, 404);

  const session = await getSpaceSessionById(sessionId);
  if (!session) return c.json({ message: "session not found" }, 404);
  if (!(await hasPermission(user, "session.edit", { spaceId: session.spaceId, sessionId: session.id }))) {
    return authzDenied(c);
  }

  const sourceTurn = await getSessionTurnById(session.id, turnId);
  if (!sourceTurn) return c.json({ message: "turn not found" }, 404);
  if (!canForkTurn(sourceTurn)) return c.json({ message: "cannot fork an unfinished turn" }, 400);
  const sourceTurnId = sourceTurn.sourceTurnId ?? sourceTurn.id;

  const body = await c.req.json<{ title?: string | null }>().catch((): { title?: string | null } => ({}));
  const anchorEntryId = await findLatestVisibleAgentEntryId(session.id, sourceTurn.sequence);

  try {
    const { session: childSession, fork } = await createSessionFork({
      spaceId: session.spaceId,
      childSessionId: randomUUID(),
      parentSessionId: session.id,
      turnId: sourceTurnId,
      sequence: sourceTurn.sequence,
      title: body.title,
      createdBy: user.uuid,
    });
    // Notify clients so they proactively cache the inherited labels.
    dispatchLabelAssignmentsUpdated({
      spaceId: session.spaceId,
      resourceType: "session",
      resourceRef: childSession.id,
      sessionId: childSession.id,
    }).catch((error) => {
      logger.warn("[SessionFork] failed to dispatch label assignments updated", error);
    });
    try {
      await enqueueSessionFork({
        spaceId: session.spaceId,
        sessionId: childSession.id,
        parentSessionId: session.id,
        anchorTurnId: sourceTurnId,
        anchorSequence: sourceTurn.sequence,
        anchorEntryId,
      });
    } catch (enqueueError) {
      logger.error("[SessionFork] failed to enqueue agent fork", enqueueError);
      return c.json({ message: "failed to prepare fork session" }, 503);
    }
    const [hydratedChildSession] = await hydrateSessionParticipantProfiles([childSession]);
    const [enrichedFork] = await listSessionForksForSessions([childSession.id]);
    return c.json({ session: hydratedChildSession ?? childSession, fork: enrichedFork ?? fork });
  } catch (error) {
    return c.json({ message: error instanceof Error ? error.message.toLowerCase().replace(/\.$/, "") : "failed to fork session" }, 400);
  }
});

router.post("/:id/turns/:turnId/speech", async (c) => {
  const user = useAuth(c);
  if (user instanceof Response) return user;
  const sessionId = c.req.param("id");
  const turnId = c.req.param("turnId");
  if (!sessionId || !requireValidId(sessionId)) return c.json({ message: "session not found" }, 404);
  if (!turnId || !requireValidId(turnId)) return c.json({ message: "turn not found" }, 404);

  const session = await getSpaceSessionById(sessionId);
  if (!session) return c.json({ message: "session not found" }, 404);
  const scope = { spaceId: session.spaceId, sessionId: session.id };
  if (!(await hasPermission(user, "session.view", scope)) || !(await hasPermission(user, "generation.create", scope))) {
    return authzDenied(c);
  }
  const turn = await getSessionTurnById(session.id, turnId);
  if (!turn) return c.json({ message: "turn not found" }, 404);

  try {
    const speech = await speakTurn({
      userId: user.uuid,
      spaceId: session.spaceId,
      sessionId: session.id,
      turn,
      requestSource: getRequestSource(c),
      appId: getAppSessionAppId(c, session.spaceId),
      attribution: getRequestAttribution(c),
    });
    return c.json({ speech } satisfies SpeakTurnResponse);
  } catch (error) {
    if (error instanceof BillingAccessBlockedError) return billingBlockedResponse(c, error);
    if (error instanceof SpeechError || error instanceof GenerationRequestError) {
      return c.json({ code: error.code, message: error.message }, error.status);
    }
    throw error;
  }
});

router.get("/:id", async (c) => {
  const user = getOptionalAuth(c);
  const sessionId = c.req.param("id");
  if (!sessionId || !requireValidId(sessionId)) return c.json({ message: "session not found" }, 404);

  const session = await getSpaceSessionById(sessionId);
  if (!session) return c.json({ message: "session not found" }, 404);
  if (await isSpaceSuspended(session.spaceId)) return spaceSuspended(c, session.spaceId);
  if (!(await hasPermission(user, "session.view", { spaceId: session.spaceId, sessionId: session.id }))) {
    return authzDenied(c);
  }

  const space = await getSpaceById(session.spaceId);
  if (!space) return c.json({ message: "session not found" }, 404);

  const [hydratedSession] = await hydrateSessionParticipantProfiles([session]);
  const [sessionWithActiveTurn] = await attachActiveTurns([hydratedSession ?? session]);
  const isMember = await hasPermission(user, "member.view", { spaceId: space.id });
  return c.json({ space: toSessionSpace(space, isMember), session: sessionWithActiveTurn ?? hydratedSession ?? session, user });
});

// ── PATCH /api/sessions/:id (rename) ─────────────────────────────────────────

router.patch("/:id", async (c) => {
  const user = useAuth(c);
  if (user instanceof Response) return user;
  const sessionId = c.req.param("id");
  if (!sessionId || !requireValidId(sessionId)) return c.json({ message: "session not found" }, 404);

  const session = await getSpaceSessionById(sessionId);
  if (!session) return c.json({ message: "session not found" }, 404);
  if (!(await hasPermission(user, "session.edit", { spaceId: session.spaceId, sessionId: session.id }))) {
    return authzDenied(c);
  }

  const body = await c.req.json<{ notificationsMuted?: unknown; title?: unknown }>().catch(() => null);
  const muted = body?.notificationsMuted;
  if (muted !== undefined && typeof muted !== "boolean") return c.json({ message: "Invalid notificationsMuted" }, 400);
  const input = parseSessionTitleInput(body);
  if (!input.success && (muted === undefined || body?.title !== undefined)) return c.json({ message: "title must be a string or null" }, 400);
  await updateSpaceSessionInfo({
    spaceId: session.spaceId, sessionId: session.id,
    title: input.success ? input.title : undefined,
    meta: muted === undefined ? undefined : { notificationsMuted: muted },
  });

  const refreshed = await getSpaceSessionById(sessionId);
  const [hydratedSession] = await hydrateSessionParticipantProfiles([refreshed ?? session]);
  const [sessionWithActiveTurn] = await attachActiveTurns([hydratedSession ?? refreshed ?? session]);
  return c.json({ session: sessionWithActiveTurn ?? hydratedSession ?? refreshed ?? session });
});

// ── PUT / DELETE /api/sessions/:id/archive ─────────────────────────────────────

const setArchived = (archived: boolean) => async (c: Context) => {
  const user = useAuth(c);
  if (user instanceof Response) return user;
  const sessionId = c.req.param("id");
  if (!sessionId || !requireValidId(sessionId)) return c.json({ message: "session not found" }, 404);

  const session = await getSpaceSessionById(sessionId);
  if (!session) return c.json({ message: "session not found" }, 404);
  if (!(await hasPermission(user, "session.edit", { spaceId: session.spaceId, sessionId: session.id }))) {
    return authzDenied(c);
  }

  try {
    await changeSessionArchive({ spaceId: session.spaceId, sessionId: session.id, archived, userId: user.uuid });
  } catch (error) {
    if (error instanceof SessionRunningError) return c.json({ message: error.message }, 409);
    throw error;
  }

  const current = await getSpaceSessionById(sessionId) ?? session;
  const [hydratedSession] = await hydrateSessionParticipantProfiles([current]);
  const [sessionWithState] = await attachActiveTurns([hydratedSession ?? current]);
  return c.json({ session: sessionWithState ?? hydratedSession ?? current });
};

router.put("/:id/archive", setArchived(true));
router.delete("/:id/archive", setArchived(false));

router.get("/:id/turns", async (c) => {
  const user = getOptionalAuth(c);
  const sessionId = c.req.param("id");
  if (!sessionId || !requireValidId(sessionId)) return c.json({ message: "session not found" }, 404);

  const session = await getSpaceSessionById(sessionId);
  if (!session) return c.json({ message: "session not found" }, 404);
  if (!(await hasPermission(user, "session.view", { spaceId: session.spaceId, sessionId: session.id }))) {
    return authzDenied(c);
  }

  const cursorParam = c.req.query("cursor");
  let cursor = cursorParam ? Number(cursorParam) : undefined;
  if (cursor !== undefined && (!Number.isFinite(cursor) || cursor < 1)) return c.json({ message: "invalid cursor" }, 400);
  cursor = cursor === undefined ? undefined : Math.floor(cursor);
  const rawLimit = Number(c.req.query("limit") ?? 30);
  if (!Number.isFinite(rawLimit)) return c.json({ message: "invalid limit" }, 400);
  const pageLimit = Math.min(Math.max(Math.floor(rawLimit), 1), 100);
  const directionParam = c.req.query("direction") ?? "older";
  if (directionParam !== "older" && directionParam !== "newer") return c.json({ message: "invalid direction" }, 400);
  const direction = directionParam;
  const fetchLimit = Math.min(pageLimit + 1, 101);
  const [rows, access] = await Promise.all([
    listSessionTurns(session.id, { cursor, limit: fetchLimit, direction }),
    cursor === undefined
      ? resolvePermissionAccess(user, { spaceId: session.spaceId, sessionId: session.id })
      : undefined,
  ]);
  const hasMore = rows.length > pageLimit;
  const pageTurns = hasMore ? (direction === "newer" ? rows.slice(0, pageLimit) : rows.slice(1)) : rows;
  const turns = await hydrateTurnAuthorProfiles(pageTurns);
  return c.json({
    session,
    access,
    turns,
    hasMore,
    nextCursor: turns.length > 0
      ? direction === "older"
        ? turns[0]?.sequence
        : turns[turns.length - 1]?.sequence
      : undefined,
  });
});

router.get("/:id/turns/index", async (c) => {
  const user = getOptionalAuth(c);
  const sessionId = c.req.param("id");
  if (!sessionId || !requireValidId(sessionId)) return c.json({ message: "session not found" }, 404);

  const session = await getSpaceSessionById(sessionId);
  if (!session) return c.json({ message: "session not found" }, 404);
  if (!(await hasPermission(user, "session.view", { spaceId: session.spaceId, sessionId: session.id }))) {
    return authzDenied(c);
  }

  const cursorParam = c.req.query("cursor");
  let cursor = cursorParam ? Number(cursorParam) : undefined;
  if (cursor !== undefined && (!Number.isFinite(cursor) || cursor < 1)) return c.json({ message: "invalid cursor" }, 400);
  cursor = cursor === undefined ? undefined : Math.floor(cursor);
  const rawLimit = Number(c.req.query("limit") ?? 200);
  if (!Number.isFinite(rawLimit)) return c.json({ message: "invalid limit" }, 400);
  const limit = Math.min(Math.max(Math.floor(rawLimit), 1), 500);
  const result = await listSessionTurnIndex(session.id, { cursor, limit });
  return c.json({ session, ...result });
});

router.get("/:id/turns/window", async (c) => {
  const user = getOptionalAuth(c);
  const sessionId = c.req.param("id");
  if (!sessionId || !requireValidId(sessionId)) return c.json({ message: "session not found" }, 404);

  const session = await getSpaceSessionById(sessionId);
  if (!session) return c.json({ message: "session not found" }, 404);
  if (!(await hasPermission(user, "session.view", { spaceId: session.spaceId, sessionId: session.id }))) {
    return authzDenied(c);
  }

  const turnId = c.req.query("turnId");
  let sequence = c.req.query("sequence") ? Number(c.req.query("sequence")) : undefined;
  if (turnId) {
    if (!requireValidId(turnId)) return c.json({ message: "invalid turn id" }, 400);
    const found = await getSessionTurnSequenceById(session.id, turnId);
    if (found == null) return c.json({ message: "turn not found" }, 404);
    sequence = found;
  }
  if (sequence === undefined || !Number.isFinite(sequence) || sequence < 1) return c.json({ message: "invalid sequence" }, 400);
  const before = Number(c.req.query("before") ?? 10);
  const after = Number(c.req.query("after") ?? 20);
  if (!Number.isFinite(before) || !Number.isFinite(after)) return c.json({ message: "invalid window" }, 400);
  const result = await listSessionTurnWindow(session.id, { sequence: Math.floor(sequence), before, after });
  if (!result) return c.json({ message: "turn not found" }, 404);
  return c.json({ session, ...result, turns: await hydrateTurnAuthorProfiles(result.turns) });
});

router.get("/:id/turns/stream-snapshot", async (c) => {
  const user = getOptionalAuth(c);
  const sessionId = c.req.param("id");
  if (!sessionId || !requireValidId(sessionId)) return c.json({ message: "session not found" }, 404);

  const session = await getSpaceSessionById(sessionId);
  if (!session) return c.json({ message: "session not found" }, 404);
  if (!(await hasPermission(user, "session.view", { spaceId: session.spaceId, sessionId: session.id }))) {
    return authzDenied(c);
  }

  const snapshot = await getSessionStreamSnapshot({ spaceId: session.spaceId, sessionId: session.id });
  if (snapshot?.turnId) {
    const turn = await getSessionTurnById(session.id, snapshot.turnId);
    if (!turn || (turn.status !== "running" && turn.status !== "abort_requested")) {
      await clearSessionStreamSnapshot({ spaceId: session.spaceId, sessionId: session.id, turnId: snapshot.turnId });
      return c.json({ snapshot: null });
    }
  }

  return c.json({ snapshot });
});

router.get("/:id/turns/:turnId", async (c) => {
  const user = getOptionalAuth(c);
  const sessionId = c.req.param("id");
  const turnId = c.req.param("turnId");
  if (!sessionId || !requireValidId(sessionId)) return c.json({ message: "session not found" }, 404);
  if (!turnId || !requireValidId(turnId)) return c.json({ message: "turn not found" }, 404);

  const session = await getSpaceSessionById(sessionId);
  if (!session) return c.json({ message: "session not found" }, 404);
  if (!(await hasPermission(user, "session.view", { spaceId: session.spaceId, sessionId: session.id }))) {
    return authzDenied(c);
  }

  const response = await buildSessionTurnResponse(session, turnId);
  if (!response) return c.json({ message: "turn not found" }, 404);
  return c.json(response);
});

router.post("/:id/turns/:turnId/signed-urls", async (c) => {
  const user = getOptionalAuth(c);
  const sessionId = c.req.param("id");
  const turnId = c.req.param("turnId");
  if (!sessionId || !requireValidId(sessionId)) return c.json({ message: "session not found" }, 404);
  if (!turnId || !requireValidId(turnId)) return c.json({ message: "turn not found" }, 404);

  const session = await getSpaceSessionById(sessionId);
  if (!session) return c.json({ message: "session not found" }, 404);
  if (!(await hasPermission(user, "session.view", { spaceId: session.spaceId, sessionId: session.id }))) {
    return authzDenied(c);
  }
  const turn = await getSessionTurnById(session.id, turnId);
  if (!turn) return c.json({ message: "turn not found" }, 404);

  const body = await c.req.json<{ objectKeys?: string[] }>().catch(() => null);
  const objectKeys = Array.isArray(body?.objectKeys) ? body.objectKeys.filter((key): key is string => typeof key === "string") : [];
  if (objectKeys.length === 0) return c.json({ message: "objectKeys is required" }, 400);
  if (objectKeys.length > SESSION_TURN_SIGNED_URL_LIMIT) return c.json({ message: `At most ${SESSION_TURN_SIGNED_URL_LIMIT} objectKeys per request` }, 400);
  let urls: Awaited<ReturnType<typeof createSignedTurnUrls>>;
  try {
    urls = await createSignedTurnUrls({ spaceId: session.spaceId, sessionId: session.id, turnId, objectKeys });
  } catch {
    return c.json({ message: "invalid object key" }, 400);
  }
  return c.json({ urls });
});

const SESSION_FILES_DEFAULT_LIMIT = 200;
const SESSION_FILES_MAX_LIMIT = 500;

router.get("/:id/files", async (c) => {
  const user = getOptionalAuth(c);
  const sessionId = c.req.param("id");
  if (!sessionId || !requireValidId(sessionId)) return c.json({ message: "session not found" }, 404);

  const session = await getSpaceSessionById(sessionId);
  if (!session) return c.json({ message: "session not found" }, 404);
  const scope = { spaceId: session.spaceId, sessionId: session.id };
  const [canViewSession, canViewFiles] = await Promise.all([
    hasPermission(user, "session.view", scope),
    hasPermission(user, "file.view", { spaceId: session.spaceId }),
  ]);
  if (!canViewSession || !canViewFiles) return authzDenied(c);

  const requested = Number.parseInt(c.req.query("limit") ?? "", 10);
  const limit = Number.isFinite(requested) && requested > 0
    ? Math.min(requested, SESSION_FILES_MAX_LIMIT)
    : SESSION_FILES_DEFAULT_LIMIT;
  const files = await listSessionFiles({ spaceId: session.spaceId, sessionId: session.id, limit });
  return c.json({ sessionId: session.id, files } satisfies SessionFilesResponse);
});

router.get("/:id/messages", async (c) => {
  const user = getOptionalAuth(c);
  const sessionId = c.req.param("id");
  if (!sessionId || !requireValidId(sessionId)) return c.json({ message: "session not found" }, 404);

  const session = await getSpaceSessionById(sessionId);
  if (!session) return c.json({ message: "session not found" }, 404);
  if (!(await hasPermission(user, "session.view", { spaceId: session.spaceId, sessionId: session.id }))) {
    return authzDenied(c);
  }

  const cursorParam = c.req.query("cursor");
  const cursor = cursorParam ? Number(cursorParam) : undefined;
  const pageLimit = Math.min(Number(c.req.query("limit") ?? 30), 100) || 30;
  const direction = (c.req.query("direction") as "older" | "newer" | undefined) ?? "older";
  const detail = c.req.query("detail") === "full" ? "full" : "summary";

  // Always fetch +1 sentinel to correctly detect hasMore.
  // The sentinel position depends on the query direction:
  //   - Initial load (no cursor) or "older": sentinel is the oldest (index 0)
  //   - "newer": sentinel is the newest (last element)
  const fetchLimit = Math.min(pageLimit + 1, 101);

  const rows = await listSessionMessages(session.id, {
    cursor,
    limit: fetchLimit,
    direction,
  });
  const hasMore = rows.length > pageLimit;
  const pageMessages = hasMore
    ? (direction === "newer" ? rows.slice(0, -1) : rows.slice(1))
    : rows;
  const messages = detail === "full"
    ? pageMessages.map(markMessageAsFull)
    : pageMessages.map((message) => summarizeMessageForHistory(message));

  return c.json({
    session,
    messages,
    hasMore,
    nextCursor: pageMessages.length > 0
      ? direction === "older"
        ? pageMessages[0]?.sequence
        : (pageMessages[pageMessages.length - 1]?.sequence ?? 0)
      : undefined,
  });
});

router.get("/:id/messages/:messageId", async (c) => {
  const user = getOptionalAuth(c);
  const sessionId = c.req.param("id");
  const messageId = c.req.param("messageId");
  if (!sessionId || !requireValidId(sessionId)) return c.json({ message: "session not found" }, 404);
  if (!messageId || !requireValidId(messageId)) return c.json({ message: "message not found" }, 404);

  const session = await getSpaceSessionById(sessionId);
  if (!session) return c.json({ message: "session not found" }, 404);
  if (!(await hasPermission(user, "session.view", { spaceId: session.spaceId, sessionId: session.id }))) {
    return authzDenied(c);
  }

  const message = await getSessionMessageById(session.id, messageId);
  if (!message) return c.json({ message: "message not found" }, 404);
  const detail = c.req.query("detail") === "summary" ? "summary" : "full";

  return c.json({
    session,
    message: detail === "summary"
      ? summarizeMessageForHistory(message, { placeholderIntermediate: false })
      : markMessageAsFull(message),
  });
});

router.post("/:id/abort", async (c) => {
  const user = useAuth(c);
  if (user instanceof Response) return user;
  const sessionId = c.req.param("id");
  if (!sessionId || !requireValidId(sessionId)) return c.json({ message: "session not found" }, 404);

  const session = await getSpaceSessionById(sessionId);
  if (!session) return c.json({ message: "session not found" }, 404);
  if (!(await hasPermission(user, "session.prompt.fullaccess", { spaceId: session.spaceId, sessionId: session.id }))) {
    return authzDenied(c);
  }

  const body = await c.req.json<{ turnId?: string | null }>().catch(() => null);
  const turnId = body?.turnId?.trim() || null;
  if (turnId && !requireValidId(turnId)) return c.json({ message: "invalid turn id" }, 400);
  const target = turnId ? await getSessionTurnById(session.id, turnId) : await getSessionRuntimeTurn(session.spaceId, session.id);
  // A terminal client without Cohub's link cannot be stopped from here: once its run has gone
  // silent, whoever can settle it is asked to confirm it stopped instead.
  if (target && isNativeClientTurn(target.meta) && (target.meta as { nativeSync?: { controllable?: boolean } }).nativeSync?.controllable === false && ["running", "abort_requested"].includes(target.status)) {
    const recovery = await hasPermission(user, "sandbox.manage", { spaceId: session.spaceId }) ? await getSessionRuntimeRecovery(session.spaceId, session.id) : null;
    const confirmable = recovery?.pending === true && recovery.turnId === target.id;
    return c.json(confirmable
      ? { message: "Stop this native run in its terminal, or confirm in Cohub that it has stopped", code: NATIVE_STOP_CONFIRMATION_REQUIRED }
      : { message: "Stop this native run in its terminal" }, 409);
  }

  await enqueueSessionAbort({
    sessionId: session.id,
    actorUserId: user.uuid,
    turnId,
  });

  return c.json({ ok: true });
});

export default router;
