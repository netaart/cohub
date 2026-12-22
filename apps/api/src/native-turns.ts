import { collectToolMetrics, readRecordedTurnInitiator } from "@cohub/protocol/model";
import { createHash } from "node:crypto";
import { and, asc, desc, eq, inArray, notInArray, sql } from "drizzle-orm";
import { hasPermission } from "./permissions.js";
import { sessionMessages, sessionTurnSegments, sessionTurns, spaceSessions } from "@cohub/db";
import { NATIVE_SYNC_SOURCE, SETTLED_TURN_STATUSES, isNativeClientTurn, readUsageHost, type NativeTurnStart, type NativeTurnBinding, type NativeTurnComplete, type NativeTurnMessage, type NativeTurnMessages, type NativeTurnMessagesResult, type NativeIngest, type NativeIngestResult, type NativeKnownResult } from "@cohub/protocol";
import { addSessionParticipantMeta, addSessionTurnMeta, deriveMessagePreviewText, deriveSessionFallbackTitle, recordSentTurn, resolveSessionTurnOrigin, runtimeResolutionOpen } from "@cohub/core/sessions";
import { turnTriggerReference } from "@cohub/core/references";
import { enqueueReferences } from "./reference-index-queue.js";
import { sanitizeContentBlocksForPostgresJson, sanitizePostgresJsonValue } from "@cohub/core/content/sanitize";
import { setSessionInitiatorLabelInTx, unarchiveSessionInTx } from "@cohub/core/labels";
import { publishSessionArchiveChange } from "./session-archive.js";
import { publishSessionHumanJoined } from "./session-initiator.js";
import { db } from "./db/index.js";
import { createSessionForkInTransaction, findSegmentForTurn, publishSessionFork } from "./session-forks.js";
import { addUsage, buildIntermediateObjectsForTurn } from "./session-turns.js";
import { adoptNativeStreamSnapshot, cacheNativeTurnBinding, clearNativeTurnBinding, releaseNativeStreamSnapshot } from "./native-turn-progress.js";
import { enqueueAgentTurnJob } from "./agent-turn-queue.js";
import { publishRuntimeTurn } from "./runtime.js";
import { createLogger } from "@cohub/infra/logging";
import type { ModelsConfig } from "@cohub/infra/config-runtime/models";
import { priceLocalRequests, priceLocalUsage } from "@cohub/model-runtime/local-usage";
import { loadPlatformModelsConfig } from "./llm/models.js";
import type { RealtimeSessionFork } from "@cohub/protocol/realtime";

const nativeLogger = createLogger({ serviceName: "cohub-api" });
const terminal = new Set<string>(SETTLED_TURN_STATUSES);
const digest = (value: unknown) => createHash("sha256").update(JSON.stringify(value)).digest("hex");
/** `host` is attribution, not content: a replay that newly carries it is the same message. */
const withoutHost = ({ host: _, ...message }: NativeTurnMessage) => message;
const messageDigest = (message: NativeTurnMessage) => digest(withoutHost(message));
const record = (value: unknown): Record<string, unknown> => value && typeof value === "object" ? value as Record<string, unknown> : {};
export class NativeTurnError extends Error {
  constructor(readonly status: 403 | 404 | 409, message: string) { super(message); }
}
const conflict = (message: string): never => { throw new NativeTurnError(409, message); };
const nativePermissionError = (): never => { throw new NativeTurnError(403, "No permission to prompt this Session"); };

/** Runtime lease holders keep space-level authority, but Session-level prompt rules still apply. */
export async function assertSessionPromptPermission(spaceId: string, userId: string, sessionId: string) {
  if (!await hasPermission({ uuid: userId }, "session.prompt.fullaccess", { spaceId, sessionId })) nativePermissionError();
}

function messageId(turnId: string, ordinal: number) {
  return stableUuid([turnId, ordinal]);
}

/** Deterministic v5-shaped id: a replayed native Turn always names the same branch Session. */
function stableUuid(value: unknown) {
  const hex = digest(value);
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-5${hex.slice(13, 16)}-a${hex.slice(17, 20)}-${hex.slice(20, 32)}`;
}

/** Session summaries are projections; they must not be able to roll back a durable Turn. */
async function projectNativeSession(input: { sessionId: string; userId?: string; title?: string | null; latestMessageText?: string | null; lastMessageId?: string; lastMessageAt?: Date }) {
  return db.transaction(async (tx) => {
    const [current] = await tx.select({ meta: spaceSessions.meta }).from(spaceSessions).where(eq(spaceSessions.id, input.sessionId)).for("update");
    if (!current) throw new Error("Native Session disappeared before projection");
    const messageAt = input.lastMessageAt?.toISOString();
    const newestMessage = messageAt ? sql`(${spaceSessions.lastMessageAt} is null or ${spaceSessions.lastMessageAt} <= ${messageAt}::timestamptz)` : null;
    const [session] = await tx.update(spaceSessions).set({
      ...(input.userId ? { meta: sanitizePostgresJsonValue(addSessionParticipantMeta(current.meta, input.userId)) } : {}),
      ...(input.title != null ? { title: sql`coalesce(${spaceSessions.title}, ${input.title})` } : {}),
      ...(input.latestMessageText !== undefined ? { latestMessageText: newestMessage ? sql`case when ${newestMessage} then ${input.latestMessageText} else ${spaceSessions.latestMessageText} end` : input.latestMessageText } : {}),
      ...(input.lastMessageId ? { lastMessageId: newestMessage ? sql`case when ${newestMessage} then ${input.lastMessageId} else ${spaceSessions.lastMessageId} end` : input.lastMessageId } : {}),
      ...(messageAt ? { lastMessageAt: sql`greatest(coalesce(${spaceSessions.lastMessageAt}, ${messageAt}::timestamptz), ${messageAt}::timestamptz)` } : {}),
      updatedAt: new Date(),
    }).where(eq(spaceSessions.id, input.sessionId)).returning();
    if (!session) throw new Error("Failed to update native Session projection");
    return session;
  });
}

async function bestEffortNativeSessionProjection(input: Parameters<typeof projectNativeSession>[0]) {
  try { return await projectNativeSession(input); }
  catch (error) {
    nativeLogger.error("[NativeTurn] Session projection failed", { sessionId: input.sessionId, error });
    return null;
  }
}

/**
 * A newer Runtime may parse a still-running Turn's prompt differently from the one that registered
 * it. Only the prompt may differ, and the registered prompt is kept.
 */
function reparsedPrompt(existing: typeof sessionTurns.$inferSelect, input: NativeTurnStart) {
  const meta = record(existing.meta), receipt = record(meta.nativeSync);
  return !terminal.has(existing.status) && meta.harness === input.harness && receipt.nativeSessionId === input.nativeSessionId
    && receipt.parentTurnId === input.parentTurnId && receipt.origin === input.origin
    && existing.startedAt?.getTime() === new Date(input.startedAt).getTime();
}

/** Shares the Session row lock with createSessionTurn and the Agent's batch claim. */
export async function startNativeTurn(spaceId: string, userId: string, input: NativeTurnStart) {
  // Controllability, a subagent's caller and what woke the session are state, not part of the Turn's identity.
  const { controllable, caller, trigger, ...identity } = input;
  const requestDigest = digest(identity);
  const canView = (scope: { spaceId: string; sessionId: string }) => hasPermission({ uuid: userId }, "session.view", scope);
  const resolved = caller ? await resolveSessionTurnOrigin(db, caller, "prompt", canView)
    : trigger ? await resolveSessionTurnOrigin(db, trigger, trigger.kind, canView) : null;
  const origin = trigger?.kind === "background_task" && resolved?.sessionId !== input.sessionId ? null : resolved;
  const committed = await db.transaction(async (tx) => {
    // Retries may name the original parent even after the first request forked. Serialize by receipt ID first.
    await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${input.turnId}, 0))`);
    const [existing] = await tx.select().from(sessionTurns).where(eq(sessionTurns.id, input.turnId)).limit(1);
    if (existing) {
      const meta = record(existing.meta);
      const receipt = record(meta.nativeSync);
      if (existing.userUuid !== userId || receipt.spaceId !== spaceId) conflict("Native Turn identity mismatch");
      if (receipt.requestDigest !== requestDigest) {
        if (!reparsedPrompt(existing, input)) conflict("Native Turn identity mismatch");
        nativeLogger.warn("[NativeTurn] prompt differs from registration; keeping the registered prompt", { spaceId, turnId: input.turnId });
      }
      // Re-verify on retry: a permission revoked after the first start must stop future receipts.
      await assertSessionPromptPermission(spaceId, userId, existing.sessionId);
      const [session] = await tx.select().from(spaceSessions).where(eq(spaceSessions.id, existing.sessionId));
      if (!session) throw new NativeTurnError(404, "Session not found");
      const userContent = existing.userContent;
      return { binding: { sessionId: session.id, turnId: existing.id, forked: input.sessionId !== null && session.id !== input.sessionId }, session, created: false, sessionCreated: false, fork: null, callerTurn: null,
        projection: { userText: deriveMessagePreviewText({ content: userContent }) || null, userMessageId: messageId(input.turnId, -1), startedAt: new Date(input.startedAt), title: deriveSessionFallbackTitle({ content: userContent }) } };
    }

    let sessionId = input.sessionId;
    let sessionCreated = false;
    let unarchivedLabelId: string | null = null;
    let fork: Awaited<ReturnType<typeof createSessionForkInTransaction>> | null = null;
    let appendedTo: typeof spaceSessions.$inferSelect | null = null;
    let sequence = 1;
    if (sessionId) {
      const [parent] = await tx.select().from(spaceSessions).where(and(eq(spaceSessions.id, sessionId), eq(spaceSessions.spaceId, spaceId))).for("update").limit(1);
      if (!parent) throw new NativeTurnError(404, "Session not found");
      // Same gate as regular prompt submission: Runtime lease authority is not Session-level authority.
      await assertSessionPromptPermission(spaceId, userId, sessionId);
      let segments = await tx.select().from(sessionTurnSegments).where(eq(sessionTurnSegments.sessionId, sessionId)).orderBy(asc(sessionTurnSegments.ordinal));
      if (!segments.length) segments = await tx.insert(sessionTurnSegments).values({ sessionId, ordinal: 1, sourceSessionId: sessionId, fromSequence: 1, toSequence: null }).returning();
      let anchor: typeof sessionTurns.$inferSelect | undefined;
      if (input.parentTurnId) {
        [anchor] = await tx.select().from(sessionTurns).where(eq(sessionTurns.id, input.parentTurnId)).limit(1);
        if (!anchor || !terminal.has(anchor.status) || !findSegmentForTurn(segments, { sourceSessionId: anchor.sessionId, sequence: anchor.sequence })) conflict("Fork requires a visible, settled Turn");
      }
      let head: typeof sessionTurns.$inferSelect | undefined;
      for (const segment of segments) {
        const [candidate] = await tx.select().from(sessionTurns).where(and(
          eq(sessionTurns.sessionId, segment.sourceSessionId),
          sql`${sessionTurns.sequence} >= ${segment.fromSequence}`,
          segment.toSequence === null ? undefined : sql`${sessionTurns.sequence} <= ${segment.toSequence}`,
        )).orderBy(desc(sessionTurns.sequence)).limit(1);
        if (candidate && (!head || candidate.sequence > head.sequence)) head = candidate;
      }
      const [unfinished] = await tx.select({ id: sessionTurns.id }).from(sessionTurns).where(and(eq(sessionTurns.sessionId, sessionId), notInArray(sessionTurns.status, [...SETTLED_TURN_STATUSES]))).limit(1);
      const canAppend = !unfinished && (head?.id ?? null) === input.parentTurnId && (!head || terminal.has(head.status));
      if (trigger && unfinished) conflict("The Session has an unsettled Turn; a background task's Turn follows once it settles");
      if (canAppend || trigger) {
        sequence = (head?.sequence ?? 0) + 1;
        appendedTo = parent;
        unarchivedLabelId = await unarchiveSessionInTx(tx, { spaceId, sessionId });
      }
      else if (anchor) {
        const [collision] = await tx.select({ id: spaceSessions.id }).from(spaceSessions).where(eq(spaceSessions.id, input.branchSessionId));
        if (collision) conflict("Branch Session identity already exists");
        fork = await createSessionForkInTransaction(tx, { spaceId, parentSessionId: sessionId, childSessionId: input.branchSessionId, turnId: anchor.id, sequence: anchor.sequence, createdBy: userId });
        sessionId = fork.session.id;
        sessionCreated = true;
        sequence = anchor.sequence + 1;
      } else sessionId = null; // Empty local history has no Turn to fork: create an independent root.
    }
    if (!sessionId) {
      sessionId = input.branchSessionId;
      sessionCreated = true;
      const [collision] = await tx.select({ id: spaceSessions.id }).from(spaceSessions).where(eq(spaceSessions.id, sessionId));
      if (collision) conflict("Session identity already exists");
      const sessionMeta = {
        ...(input.origin ? { nativeSync: { version: 1, origin: input.origin, harness: input.harness, nativeSessionId: input.nativeSessionId, originalStartedAt: input.sessionStartedAt ?? input.startedAt } } : {}),
        ...(origin ? { origin } : {}),
      };
      const sessionStartedAt = new Date(input.sessionStartedAt ?? input.startedAt);
      await tx.insert(spaceSessions).values({ id: sessionId, spaceId, userUuid: userId, source: NATIVE_SYNC_SOURCE,
        meta: addSessionParticipantMeta(sessionMeta, userId), createdAt: sessionStartedAt });
      await tx.insert(sessionTurnSegments).values({ sessionId, ordinal: 1, sourceSessionId: sessionId, fromSequence: 1, toSequence: null });
    }
    const userContent = sanitizeContentBlocksForPostgresJson(input.userContent);
    const userText = deriveMessagePreviewText({ content: userContent }) || null;
    const startedAt = new Date(input.startedAt);
    const userMessageId = messageId(input.turnId, -1);
    const meta = {
      source: NATIVE_SYNC_SOURCE, harness: input.harness, runtime: "local", actorUserId: userId, userMessageId,
      ...(caller ? { initiator: "agent" } : trigger ? { initiator: trigger.kind === "background_task" ? "automation" : "agent" } : input.origin === undefined ? { initiator: "human" } : {}),
      ...(origin ? { origin } : {}),
      runtimeRecovery: { state: "executing", ownerUserId: userId },
      nativeSync: { version: 1, spaceId, requestDigest, nativeSessionId: input.nativeSessionId, parentTurnId: input.parentTurnId, observedAt: new Date().toISOString(),
        ...(input.origin ? { origin: input.origin, originalStartedAt: input.startedAt } : {}),
        ...(controllable === undefined ? {} : { controllable }) },
    };
    await tx.insert(sessionTurns).values({ id: input.turnId, sessionId, spaceId, userUuid: userId, sequence, status: "running", intent: "followup", userContent, userText, meta, startedAt, createdAt: startedAt });
    const joined = appendedTo && addSessionTurnMeta(appendedTo, { userUuid: userId, initiator: readRecordedTurnInitiator(meta) });
    let humanJoinedLabelIds: string[] | null = null;
    if (joined?.humanJoined) {
      await tx.update(spaceSessions).set({ meta: sanitizePostgresJsonValue(joined.meta) }).where(eq(spaceSessions.id, sessionId));
      humanJoinedLabelIds = await setSessionInitiatorLabelInTx(tx, { spaceId, sessionId, initiator: "human" });
    }
    const [last] = await tx.select({ sequence: sessionMessages.sequence }).from(sessionMessages).where(eq(sessionMessages.sessionId, sessionId)).orderBy(desc(sessionMessages.sequence)).limit(1);
    await tx.insert(sessionMessages).values({ id: userMessageId, sessionId, turnId: input.turnId, role: "user", content: userContent, text: userText, sequence: (last?.sequence ?? 0) + 1, idempotencyKey: `native:${input.turnId}:user`, meta: { ...meta, turnId: input.turnId, messageKind: "user" }, startedAt, completedAt: startedAt, createdAt: startedAt });
    const linked = origin ? await recordSentTurn(tx, { spaceId, sessionId, turnId: input.turnId, meta }) : null;
    const callerTurn = linked && { spaceId: linked.spaceId, sessionId: linked.turn.sessionId, turnId: linked.turn.id };
    const [session] = await tx.select().from(spaceSessions).where(eq(spaceSessions.id, sessionId)).limit(1);
    if (!session) throw new Error("Native Session disappeared before commit");
    const binding: NativeTurnBinding = { sessionId, turnId: input.turnId, forked: input.sessionId !== null && sessionId !== input.sessionId };
    return { binding, session, created: true, sessionCreated, fork, unarchivedLabelId, humanJoinedLabelIds, callerTurn, projection: { userText, userMessageId, startedAt, title: deriveSessionFallbackTitle({ content: userContent }) } };
  });
  if ("unarchivedLabelId" in committed && committed.unarchivedLabelId) {
    await publishSessionArchiveChange({ spaceId, sessionId: committed.binding.sessionId, labelId: committed.unarchivedLabelId, archived: false });
  }
  if ("humanJoinedLabelIds" in committed && committed.humanJoinedLabelIds) {
    await publishSessionHumanJoined({ spaceId, sessionId: committed.binding.sessionId, affectedLabelIds: committed.humanJoinedLabelIds });
  }
  if (committed.created && origin) {
    const reference = turnTriggerReference({ id: committed.binding.turnId, spaceId, sessionId: committed.binding.sessionId, meta: { origin } });
    if (reference) enqueueReferences([reference]);
  }
  if (!committed.projection) return committed;
  const projection = committed.projection;
  const session = await bestEffortNativeSessionProjection({ sessionId: committed.binding.sessionId, userId, title: projection.title,
    latestMessageText: projection.userText, lastMessageId: projection.userMessageId, lastMessageAt: projection.startedAt }) ?? committed.session;
  return { ...committed, session };
}

/** Follow-up work of an ingest batch, performed after the response; never part of the wire result. */
export type NativeIngestEffects = {
  createdSessions: Array<{ sessionId: string; fork?: RealtimeSessionFork }>;
  turns: Array<{ sessionId: string; turnId: string; created: boolean; changed: boolean; imported: boolean }>;
  callers: Array<{ spaceId: string; sessionId: string; turnId: string }>;
};

/**
 * Ingest one transcript's Turns in order. Every Turn is independently idempotent, which is what
 * lets a Runtime resume from the server instead of keeping local delivery receipts.
 */
export async function ingestNativeTurns(spaceId: string, userId: string, input: NativeIngest): Promise<NativeIngestResult & { effects: NativeIngestEffects }> {
  const turns: NativeIngestResult["turns"] = [];
  const effects: NativeIngestEffects = { createdSessions: [], turns: [], callers: [] };
  const sessions = new Map<string, string>();
  const drain = new Set<string>();
  for (const turn of input.turns) {
    // A continuation names its parent Turn; the Session follows that parent, including a fork
    // created by an earlier Turn of the same transcript.
    let sessionId: string | null = null;
    if (turn.parentTurnId) {
      sessionId = sessions.get(turn.parentTurnId) ?? null;
      if (!sessionId) {
        const [parent] = await db.select({ sessionId: sessionTurns.sessionId }).from(sessionTurns)
          .innerJoin(spaceSessions, eq(spaceSessions.id, sessionTurns.sessionId))
          .where(and(eq(sessionTurns.id, turn.parentTurnId), eq(spaceSessions.spaceId, spaceId))).limit(1);
        sessionId = parent?.sessionId ?? conflict("Parent Turn is not recorded; send the transcript in order");
      }
    }
    const start: NativeTurnStart = {
      turnId: turn.turnId, sessionId, parentTurnId: turn.parentTurnId, branchSessionId: stableUuid([turn.turnId, "branch"]),
      harness: input.harness, nativeSessionId: input.nativeSessionId, userContent: turn.userContent, startedAt: turn.startedAt,
      ...(turn.origin ? { origin: turn.origin } : {}),
      ...(turn.caller ? { caller: turn.caller } : {}),
      ...(turn.trigger ? { trigger: turn.trigger } : {}),
      ...(turn.controllable === undefined ? {} : { controllable: turn.controllable }),
    };
    const { binding, created, sessionCreated, fork, callerTurn } = await startNativeTurn(spaceId, userId, start);
    if (callerTurn) effects.callers.push(callerTurn);
    let changed = false;
    if (turn.result) {
      changed = await completeNativeTurn(spaceId, userId, binding.sessionId, binding.turnId, turn.result).then((outcome) => outcome.changed, (error: unknown) => {
        // The server already decided this Turn (a confirmed stop, or a different final result).
        if (!(error instanceof NativeTurnError) || error.status !== 409) throw error;
        nativeLogger.warn("[NativeTurn] native result kept out of a settled Turn", { spaceId, turnId: binding.turnId, reason: error.message });
        return false;
      });
      await clearNativeTurnBinding(binding.turnId);
      if (changed) await releaseNativeStreamSnapshot(spaceId, binding.sessionId, binding.turnId);
      // Every settled Turn may unblock queued work, replays included: a batch that failed after its
      // writes is replayed with `changed: false` and must still wake the Session.
      drain.add(binding.sessionId);
    } else {
      // An executing Turn accepts live progress; its stream snapshot is taken over atomically.
      const userMessageId = messageId(binding.turnId, -1);
      await cacheNativeTurnBinding({ ...binding, spaceId, ownerUserId: userId, userMessageId });
      await adoptNativeStreamSnapshot(spaceId, binding.sessionId, binding.turnId, userMessageId);
    }
    if (fork) await publishSessionFork(fork).catch((error) => nativeLogger.warn("[NativeTurn] fork publish failed", { error }));
    if (sessionCreated) effects.createdSessions.push({ sessionId: binding.sessionId, ...(fork ? { fork: fork.fork } : {}) });
    if (created || changed) effects.turns.push({ sessionId: binding.sessionId, turnId: binding.turnId, created, changed, imported: turn.origin === "local_import" });
    turns.push({ turnId: binding.turnId, sessionId: binding.sessionId, forked: binding.forked, settled: Boolean(turn.result), created, changed });
    sessions.set(binding.turnId, binding.sessionId);
  }
  // The wakeup job is idempotent per Session; one per Session per batch.
  for (const sessionId of drain) await enqueueAgentTurnJob({ spaceId, sessionId, reason: "drain" });
  return { turns, effects };
}

/** Which of these Turns this Space already recorded, and whether each has settled. */
export async function knownNativeTurns(spaceId: string, turnIds: string[]): Promise<NativeKnownResult> {
  if (!turnIds.length) return { turns: [] };
  const rows = await db.select({ turnId: sessionTurns.id, sessionId: sessionTurns.sessionId, status: sessionTurns.status }).from(sessionTurns)
    .innerJoin(spaceSessions, eq(spaceSessions.id, sessionTurns.sessionId))
    .where(and(eq(spaceSessions.spaceId, spaceId), inArray(sessionTurns.id, turnIds)));
  return { turns: rows.map((row) => ({ turnId: row.turnId, sessionId: row.sessionId, settled: terminal.has(row.status) })) };
}

/**
 * The Runtime (re)connected, a native client came or went, or the Turn showed signs of life: it is
 * alive and executing, and whether Cohub can stop it is updated.
 */
export async function observeNativeTurn(spaceId: string, userId: string, sessionId: string, turnId: string, controllable?: boolean) {
  const turn = await getOwnedNativeTurn(spaceId, userId, sessionId, turnId);
  let meta = sql`jsonb_set(jsonb_set(${sessionTurns.meta}, '{nativeSync,observedAt}', to_jsonb(${new Date().toISOString()}::text)), '{runtimeRecovery,state}', '"executing"'::jsonb)`;
  if (controllable !== undefined) meta = sql`jsonb_set(${meta}, '{nativeSync,controllable}', ${controllable ? sql`'true'::jsonb` : sql`'false'::jsonb`})`;
  // Restore liveness and the executing state so the attention watchdog only fires on real silence.
  const resumed = await db.transaction(async (tx) => {
    // Locked to read the state this replaces; a stop request after this fails its observedAt fence.
    const [current] = await tx.select({ state: sql<string | null>`${sessionTurns.meta}->'runtimeRecovery'->>'state'` }).from(sessionTurns).where(eq(sessionTurns.id, turnId)).for("update");
    const [updated] = await tx.update(sessionTurns).set({ meta })
      .where(and(eq(sessionTurns.id, turnId), inArray(sessionTurns.status, ["running", "abort_requested"]), runtimeResolutionOpen)).returning({ id: sessionTurns.id });
    return Boolean(updated) && current?.state === "attention";
  });
  // A Turn that was waiting for a stop confirmation is alive after all; clients drop the request.
  if (resumed) {
    await publishRuntimeTurn(spaceId, sessionId, turnId).catch((error) => nativeLogger.warn("[NativeTurn] recovery publish failed", { spaceId, turnId, error }));
  }
  return { abortRequested: turn.status === "abort_requested", status: turn.status };
}

export async function getOwnedNativeTurn(spaceId: string, userId: string, sessionId: string, turnId: string) {
  const [row] = await db.select({ turn: sessionTurns }).from(sessionTurns).innerJoin(spaceSessions, eq(spaceSessions.id, sessionTurns.sessionId))
    .where(and(eq(spaceSessions.spaceId, spaceId), eq(sessionTurns.sessionId, sessionId), eq(sessionTurns.id, turnId))).limit(1);
  if (!row) throw new NativeTurnError(404, "Turn not found");
  if (row.turn.userUuid !== userId || !isNativeClientTurn(row.turn.meta) || record(record(row.turn.meta).nativeSync).spaceId !== spaceId) throw new NativeTurnError(403, "Native Turn owner mismatch");
  return row.turn;
}

type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];
type NativeTurnRow = typeof sessionTurns.$inferSelect;
type MessageRow = typeof sessionMessages.$inferSelect;
type MessageKind = "assistant_intermediate" | "assistant_final" | "assistant_error";

const assistantMessagesOf = (turnId: string) => and(eq(sessionMessages.turnId, turnId), eq(sessionMessages.role, "assistant"));

async function lockNativeTurn(tx: Tx, sessionId: string, turnId: string) {
  await tx.select({ id: spaceSessions.id }).from(spaceSessions).where(eq(spaceSessions.id, sessionId)).for("update");
  const [turn] = await tx.select().from(sessionTurns).where(eq(sessionTurns.id, turnId)).for("update");
  if (!turn) throw new NativeTurnError(404, "Turn not found");
  return turn;
}

async function stagedDigests(tx: Tx, turnId: string): Promise<string[]> {
  const rows = await tx.select({ digest: sql<string | null>`${sessionMessages.meta}->>'nativeDigest'` }).from(sessionMessages)
    .where(assistantMessagesOf(turnId)).orderBy(asc(sessionMessages.sequence));
  return rows.map((row) => row.digest ?? "");
}

const CATALOG_TTL_MS = 60_000;
let catalog: { at: number; value: Promise<ModelsConfig | null> } | null = null;

/** A Turn result is never lost to pricing: without the catalog its messages record tokens only. */
function platformCatalog() {
  if (!catalog || Date.now() - catalog.at > CATALOG_TTL_MS) {
    catalog = { at: Date.now(), value: loadPlatformModelsConfig().catch((error: unknown) => {
      nativeLogger.warn("[NativeTurn] platform catalog unavailable; usage recorded without cost", { error });
      return null;
    }) };
  }
  return catalog.value;
}

function nativeMessageRow(turn: NativeTurnRow, userId: string, message: NativeTurnMessage, ordinal: number, kind: MessageKind, completedAt: Date | null, platform: ModelsConfig | null): MessageRow {
  const meta = record(turn.meta), imported = record(meta.nativeSync).origin === "local_import";
  const content = sanitizeContentBlocksForPostgresJson(message.content);
  const host = readUsageHost(message);
  return {
    id: messageId(turn.id, ordinal), sessionId: turn.sessionId, turnId: turn.id, role: "assistant", content, text: deriveMessagePreviewText({ content }) || null,
    sequence: ordinal, idempotencyKey: `native:${turn.id}:${ordinal}`, provider: message.provider ?? null, model: message.model ?? null,
    stopReason: message.stopReason ?? null, errorMessage: message.errorMessage ? sanitizePostgresJsonValue(message.errorMessage) : null, usage: priceLocalUsage(platform, message.model, message.usage),
    meta: { turnId: turn.id, messageOrdinal: ordinal, nativeDigest: messageDigest(message), harness: meta.harness, runtime: "local", source: NATIVE_SYNC_SOURCE, actorUserId: userId, anchorUserMessageId: meta.userMessageId,
      ...(host ? { host } : {}),
      ...(imported && completedAt ? { origin: "local_import", originalStartedAt: turn.startedAt, originalCompletedAt: completedAt.toISOString() } : {}),
      messageKind: kind },
    startedAt: turn.startedAt, completedAt, durationMs: null, usageAggregatedAt: null, createdAt: completedAt ?? new Date(),
  };
}

/** Rows keep their Turn ordinal in `sequence`; the Session sequence is assigned here. */
async function insertNativeMessages(tx: Tx, sessionId: string, rows: MessageRow[]) {
  if (!rows.length) return;
  const [last] = await tx.select({ sequence: sessionMessages.sequence }).from(sessionMessages).where(eq(sessionMessages.sessionId, sessionId)).orderBy(desc(sessionMessages.sequence)).limit(1);
  await tx.insert(sessionMessages).values(rows.map((row, index) => ({ ...row, sequence: (last?.sequence ?? 0) + index + 1, meta: sanitizePostgresJsonValue(row.meta) })));
}

/** Messages already staged must be resent unchanged; a `from` past the staged ones stages nothing. */
export async function stageNativeMessages(spaceId: string, userId: string, sessionId: string, turnId: string, input: NativeTurnMessages): Promise<NativeTurnMessagesResult> {
  const [, platform] = await Promise.all([getOwnedNativeTurn(spaceId, userId, sessionId, turnId), platformCatalog()]);
  return db.transaction(async (tx) => {
    const turn = await lockNativeTurn(tx, sessionId, turnId);
    if (!["running", "abort_requested"].includes(turn.status) || record(record(turn.meta).runtimeRecovery).state === "confirmed_stopped") conflict("Execution was resolved");
    const staged = await stagedDigests(tx, turnId);
    if (input.from > staged.length) return { count: staged.length };
    input.messages.forEach((message, index) => {
      const ordinal = input.from + index;
      if (ordinal < staged.length && staged[ordinal] !== messageDigest(message)) conflict("Staged Turn messages are immutable");
    });
    const fresh = input.messages.slice(staged.length - input.from).map((message, index) => nativeMessageRow(turn, userId, message, staged.length + index, "assistant_intermediate", null, platform));
    await insertNativeMessages(tx, sessionId, fresh);
    return { count: staged.length + fresh.length };
  });
}

/** Completion, messages and terminal state commit atomically; object-storage artifacts retry separately. */
export async function completeNativeTurn(spaceId: string, userId: string, sessionId: string, turnId: string, input: NativeTurnComplete) {
  const [, platform] = await Promise.all([getOwnedNativeTurn(spaceId, userId, sessionId, turnId), platformCatalog()]);
  const from = input.from ?? 0;
  const committed = await db.transaction(async (tx) => {
    const turn = await lockNativeTurn(tx, sessionId, turnId);
    const meta = record(turn.meta), receipt = record(meta.nativeSync);
    const imported = receipt.origin === "local_import";
    if (record(meta.runtimeRecovery).state === "confirmed_stopped") conflict("Execution was resolved; retain the local receipt");
    const staged = await stagedDigests(tx, turnId);
    // A plain error, not a conflict: the Runtime resends after asking where the staged messages end.
    if (from > staged.length) throw new Error(`Staged messages end at ${staged.length}; resend from there`);
    const digests = [...staged.slice(0, from), ...input.messages.map(messageDigest)];
    // Independent of how the messages were split across frames. Turns finalized before staging hold `digest(input)`.
    const thinking = input.thinkingLevel ? { thinkingLevel: input.thinkingLevel } : {};
    const completionDigest = digest({ ...thinking, messages: digests, status: input.status, completedAt: input.completedAt });
    const { requests, ...legacy } = input;
    const replay = receipt.completionDigest === completionDigest || receipt.completionDigest === digest({ ...legacy, messages: input.messages.map(withoutHost) });
    if (receipt.completionDigest && !replay) conflict("Turn result is immutable");
    if (terminal.has(turn.status)) {
      // Replay of the exact same completion: only the artifact snapshot may still be missing.
      if (!replay) conflict("Turn already finalized");
      return { changed: false, turn, messages: [], projection: null };
    }
    if (staged.some((value, ordinal) => value !== digests[ordinal])) conflict("Staged Turn messages are immutable");
    const completedAt = new Date(input.completedAt);
    const finalKind: MessageKind = input.status === "completed" ? "assistant_final" : "assistant_error";
    const kindOf = (ordinal: number): MessageKind => ordinal === digests.length - 1 ? finalKind : "assistant_intermediate";
    const fresh = input.messages.slice(staged.length - from).map((message, index) => nativeMessageRow(turn, userId, message, staged.length + index, kindOf(staged.length + index), completedAt, platform));
    if (staged.length) {
      // Staged rows learn what only the completion knows: when the Turn ended and which message is final.
      const patch = imported ? { origin: "local_import", originalStartedAt: turn.startedAt, originalCompletedAt: input.completedAt } : {};
      await tx.update(sessionMessages).set({ completedAt, createdAt: completedAt, meta: sql`${sessionMessages.meta} || ${JSON.stringify(patch)}::jsonb` }).where(assistantMessagesOf(turnId));
      if (!fresh.length) {
        await tx.update(sessionMessages).set({ meta: sql`jsonb_set(${sessionMessages.meta}, '{messageKind}', ${JSON.stringify(finalKind)}::jsonb)` })
          .where(eq(sessionMessages.id, messageId(turnId, staged.length - 1)));
      }
    }
    await insertNativeMessages(tx, sessionId, fresh);
    const messages = staged.length ? await tx.select().from(sessionMessages).where(assistantMessagesOf(turnId)).orderBy(asc(sessionMessages.sequence)) : fresh;
    const final = messages.at(-1);
    const totalUsage = messages.reduce<ReturnType<typeof addUsage>>((sum, message) => addUsage(sum, message.usage), null);
    const next = await tx.update(sessionTurns).set({ status: input.status, assistantContent: final?.content ?? [], assistantText: final?.text ?? null,
      provider: final?.provider ?? null, model: final?.model ?? null, stopReason: input.status === "interrupted" ? "aborted" : final?.stopReason ?? (input.status === "failed" ? "error" : "stop"),
      errorMessage: final?.errorMessage ?? null, finalUsage: final?.usage ?? null, totalUsage,
      summary: { text: final?.text ?? null, finishReason: input.status },
      completedAt, durationMs: Math.min(2_147_483_647, Math.max(0, completedAt.getTime() - (turn.startedAt?.getTime() ?? completedAt.getTime()))), updatedAt: new Date(),
      meta: { ...meta, ...(meta.harness === "codex" && final?.model && final.provider ? { model: final.model, provider: final.provider } : {}),
        ...(input.thinkingLevel ? { requestedThinkingLevel: input.thinkingLevel } : {}), metrics: { ...record(meta.metrics), version: 1, tools: collectToolMetrics(messages.map((message) => message.content)), ...(requests?.length ? { requests: Object.fromEntries(priceLocalRequests(platform, requests).map((request) => [request.id, request])) } : {}) }, ...(meta.initiator === "agent" ? {} : { runtimeArchiveStatus: "pending" }), nativeSync: { ...receipt, completionDigest, ...(imported ? { originalCompletedAt: input.completedAt } : {}) } },
    }).where(and(eq(sessionTurns.id, turnId), runtimeResolutionOpen, inArray(sessionTurns.status, ["running", "abort_requested"]))).returning();
    if (!next) conflict("Execution was resolved");
    return { changed: true, turn: next, messages, projection: { latestMessageText: final?.text ?? turn.userText, lastMessageId: final?.id, completedAt } };
  });
  if (committed.changed && committed.projection) {
    await bestEffortNativeSessionProjection({ sessionId, latestMessageText: committed.projection.latestMessageText,
      ...(committed.projection.lastMessageId ? { lastMessageId: committed.projection.lastMessageId } : {}), lastMessageAt: committed.projection.completedAt });
  }
  let artifactsPending = false;
  if (committed.changed) {
    // Durable-first: the terminal Turn state never rolls back; a failed artifact snapshot keeps the
    // receipt unacknowledged so the Daemon replays this exact completion on its next flush cycle.
    const intermediate = await buildIntermediateObjectsForTurn({ spaceId, sessionId, turnId }, committed.messages).catch(() => null);
    if (intermediate) await db.update(sessionTurns).set({ intermediateIndex: intermediate.index, intermediateSummary: intermediate.summary }).where(eq(sessionTurns.id, turnId));
    else artifactsPending = true;
  } else {
    // Exact-replay path: refill only a still-missing artifact snapshot from the persisted messages.
    const [final] = await db.select().from(sessionTurns).where(eq(sessionTurns.id, turnId)).limit(1);
    if (!final?.intermediateSummary) {
      const persisted = await db.select().from(sessionMessages).where(and(eq(sessionMessages.turnId, turnId), eq(sessionMessages.role, "assistant"))).orderBy(asc(sessionMessages.sequence));
      const intermediate = await buildIntermediateObjectsForTurn({ spaceId, sessionId, turnId }, persisted).catch(() => null);
      if (intermediate) await db.update(sessionTurns).set({ intermediateIndex: intermediate.index, intermediateSummary: intermediate.summary }).where(eq(sessionTurns.id, turnId));
      else artifactsPending = true;
    }
  }
  return { completed: true as const, changed: committed.changed, artifactsPending, turn: committed.turn ?? null };
}
