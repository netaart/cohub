import { and, asc, count, desc, eq, gt, inArray, isNull, lt, lte, or, sql } from "drizzle-orm";
import type { PostgresJsDatabase } from "drizzle-orm/postgres-js";
import { BillingAccessBlockedError } from "@cohub/billing";
import { sessionAsks, sessionTurns, spaceSessions, spaces } from "@cohub/db";
import {
  ASK_DEFAULT_TTL_MS,
  ASK_MAX_PENDING_PER_SESSION,
  ASK_MAX_PER_SUBMISSION,
  askAnswerRecord,
  askAnswersError,
  formatAskAnswerText,
  PROMPT_HOOK_EVENT,
  type Ask,
  type AskAnswer,
  type AskContinuationStatus,
  type AskQuestionSet,
  type NotificationSendItem,
  type SessionAwaitingInput,
} from "@cohub/protocol";
import type { ContentBlock } from "@cohub/protocol/core";
import type { SessionInitiator } from "@cohub/protocol/model";
import type { RequestSource } from "@cohub/protocol/provenance";
import { hasPermission, type PermissionStore } from "../permissions/index.js";
import {
  ASK_PROMPT_SOURCE,
  HarnessUnavailableError,
  InvalidPromptError,
  ModelUnavailableError,
  PromptBlockedError,
  PromptHeldError,
  type HeldPromptResume,
  type HoldPromptInput,
  type SubmitSessionPromptInput,
} from "../sessions/prompt.js";
import { resumeSession } from "../sessions/reply.js";
import type { SessionServices } from "../sessions/service.js";

type Database = PostgresJsDatabase<Record<string, unknown>>;
export type AskRow = typeof sessionAsks.$inferSelect;
type StoredTrigger = { event: string; path: string; scope: "space" | "platform" };

const ACTIVE_TURN_STATUSES = ["queued", "running", "abort_requested"] as const;
const CONTINUE_ATTEMPTS = 5;
const CONTINUE_RETRY_AFTER_MS = 2 * 60_000;
const STALLED = ["blocked", "failed"] as const;
const HELD_RETENTION_MS = 7 * 24 * 60 * 60_000;
const SWEEP_BATCH = 200;

export class AskError extends Error {
  constructor(message: string, readonly status: 403 | 404 | 409 | 410 | 422 | 429, readonly code: string) {
    super(message);
    this.name = "AskError";
  }
}

const isPending = (row: AskRow, now: number) => row.status === "pending" && row.expiresAt.getTime() > now;
const isStalled = (row: AskRow) => (STALLED as readonly (string | null)[]).includes(row.continuationStatus);

const needsPerson = () => or(
  and(eq(sessionAsks.status, "pending"), gt(sessionAsks.expiresAt, sql`now()`)),
  inArray(sessionAsks.continuationStatus, [...STALLED]),
);

export function toAsk(row: AskRow, viewerId: string | null, now = Date.now()): Ask {
  const status = row.status === "pending" && !isPending(row, now) ? "expired" : row.status;
  const answerer = viewerId !== null && viewerId === row.answererId;
  const trigger = row.trigger as StoredTrigger | null;
  const heldContent = answerer && row.heldPayload ? (row.heldPayload as { content?: ContentBlock[] }).content : undefined;
  return {
    id: row.id,
    spaceId: row.spaceId,
    sessionId: row.sessionId,
    turnId: row.turnId,
    toolCallId: row.toolCallId,
    title: row.title,
    initiator: row.initiator,
    trigger: trigger ? { event: trigger.event, ...(trigger.scope === "space" ? { path: trigger.path } : {}) } : null,
    ...(row.state != null ? { state: row.state } : {}),
    questions: row.questions,
    held: row.heldKind ? { kind: row.heldKind, ...(heldContent ? { content: heldContent } : {}) } : null,
    status,
    requestedBy: row.requestedBy,
    answererId: row.answererId,
    canAnswer: answerer && status === "pending",
    canRetry: answerer && isStalled(row),
    requestedAt: row.createdAt.toISOString(),
    expiresAt: row.expiresAt.toISOString(),
    answers: row.answers,
    answeredBy: row.answeredBy,
    answeredAt: row.answeredAt?.toISOString() ?? null,
    cancelledBy: row.cancelledBy,
    continuation: { kind: row.continuation, status: row.continuationStatus, turnId: row.continuationTurnId, error: row.continuationError },
  };
}

export async function readAskSummaries(db: Database, sessionIds: readonly string[]) {
  const summaries = new Map<string, NonNullable<SessionAwaitingInput["asks"]>>();
  if (sessionIds.length === 0) return summaries;
  const rows = await db.select({
    sessionId: sessionAsks.sessionId,
    count: sql<number>`count(*)::int`,
    requestedAt: sql<string>`min(${sessionAsks.createdAt})`,
    // A stalled continuation waits until the sweep drops it, past the Ask's own expiry.
    expiresAt: sql<string>`max(case when ${sessionAsks.continuationStatus} in ('blocked', 'failed') then ${sessionAsks.updatedAt} + ${HELD_RETENTION_MS} * interval '1 millisecond' else ${sessionAsks.expiresAt} end)`,
  }).from(sessionAsks)
    .where(and(inArray(sessionAsks.sessionId, [...sessionIds]), needsPerson()))
    .groupBy(sessionAsks.sessionId);
  for (const row of rows) {
    summaries.set(row.sessionId, {
      count: row.count,
      requestedAt: new Date(row.requestedAt).toISOString(),
      expiresAt: new Date(row.expiresAt).toISOString(),
    });
  }
  return summaries;
}

export type AskServiceDependencies = {
  db: Database;
  services: () => Pick<SessionServices, "submitPrompt" | "recordNote">;
  permissions: PermissionStore;
  enqueueContinue(askId: string): Promise<unknown>;
  notify?(items: NotificationSendItem[]): Promise<unknown>;
  onChanged?(session: { spaceId: string; sessionId: string }): Promise<unknown>;
  logger?: Pick<Console, "warn">;
};

export type CreateAskInput = AskQuestionSet & {
  spaceId: string;
  sessionId: string;
  userId: string;
  turnId: string | null;
  toolCallId: string | null;
  requestSource: RequestSource | null;
  initiator: SessionInitiator;
  title?: string | null;
  expiresInMs?: number | null;
};

export function createAskService(deps: AskServiceDependencies) {
  const logger = deps.logger ?? console;
  const changed = (row: Pick<AskRow, "spaceId" | "sessionId">) =>
    void Promise.resolve(deps.onChanged?.({ spaceId: row.spaceId, sessionId: row.sessionId }))
      .catch((error: unknown) => logger.warn("[Asks] failed to publish awaiting input", { sessionId: row.sessionId, error }));

  async function notifyAnswerer(row: AskRow) {
    if (!deps.notify) return;
    const [where] = await deps.db.select({ sessionTitle: spaceSessions.title, spaceTitle: spaces.name })
      .from(spaceSessions).innerJoin(spaces, eq(spaces.id, spaceSessions.spaceId))
      .where(eq(spaceSessions.id, row.sessionId)).limit(1);
    await deps.notify([{
      recipientId: row.answererId,
      kind: "input.requested",
      groupKey: `ask:${row.id}`,
      spaceId: row.spaceId,
      sessionId: row.sessionId,
      turnId: row.turnId,
      payload: { spaceTitle: where?.spaceTitle ?? null, sessionTitle: where?.sessionTitle ?? null, title: row.title, held: row.heldKind !== null },
    }]);
  }

  async function inserted(row: AskRow | undefined) {
    if (!row) throw new Error("failed to create ask");
    changed(row);
    void notifyAnswerer(row).catch((error: unknown) => logger.warn("[Asks] failed to notify", { askId: row.id, error }));
    return row;
  }

  async function create(input: CreateAskInput): Promise<Ask> {
    const [open] = await deps.db.select({ count: sql<number>`count(*)::int` }).from(sessionAsks)
      .where(and(eq(sessionAsks.sessionId, input.sessionId), eq(sessionAsks.status, "pending"), gt(sessionAsks.expiresAt, sql`now()`)));
    if ((open?.count ?? 0) >= ASK_MAX_PENDING_PER_SESSION) {
      throw new AskError(`This chat already has ${ASK_MAX_PENDING_PER_SESSION} open questions; cancel one first`, 429, "too_many_asks");
    }
    const [row] = await deps.db.insert(sessionAsks).values({
      spaceId: input.spaceId,
      sessionId: input.sessionId,
      turnId: input.turnId,
      toolCallId: input.toolCallId,
      requestSource: input.requestSource,
      initiator: input.initiator,
      requestedBy: input.userId,
      answererId: input.userId,
      title: input.title ?? null,
      state: input.state ?? null,
      questions: input.questions,
      continuation: input.turnId ? "followup" : "none",
      expiresAt: new Date(Date.now() + (input.expiresInMs ?? ASK_DEFAULT_TTL_MS)),
    }).returning();
    return toAsk(await inserted(row), input.userId);
  }

  async function hold({ input, asked, resume }: HoldPromptInput): Promise<Ask> {
    const submissionId = input.clientMessageId.trim();
    const latestFor = (pending: boolean) => deps.db.select().from(sessionAsks)
      .where(and(eq(sessionAsks.sessionId, input.sessionId), eq(sessionAsks.submissionId, submissionId), pending ? eq(sessionAsks.status, "pending") : undefined))
      .orderBy(desc(sessionAsks.createdAt)).limit(1);
    const [existing] = await latestFor(Boolean(input.askId));
    if (existing) return toAsk(existing, input.userId);
    const [asks] = await deps.db.select({ total: count() }).from(sessionAsks)
      .where(and(eq(sessionAsks.sessionId, input.sessionId), eq(sessionAsks.submissionId, submissionId)));
    if ((asks?.total ?? 0) >= ASK_MAX_PER_SUBMISSION) {
      throw new PromptBlockedError(asked.path, "Too many confirmations for one message", resume.taskRunId);
    }
    const [row] = await deps.db.insert(sessionAsks).values({
      spaceId: input.spaceId,
      sessionId: input.sessionId,
      submissionId,
      requestSource: input.requestSource ?? null,
      initiator: "automation",
      trigger: { event: PROMPT_HOOK_EVENT, path: asked.path, scope: asked.scope } satisfies StoredTrigger,
      requestedBy: input.userId,
      answererId: input.userId,
      title: asked.ask.title ?? null,
      state: asked.ask.state ?? null,
      questions: asked.ask.questions,
      continuation: "resume",
      heldKind: "prompt",
      heldPayload: input as unknown as Record<string, unknown>,
      heldResume: resume as unknown as Record<string, unknown>,
      expiresAt: new Date(Date.now() + ASK_DEFAULT_TTL_MS),
    }).onConflictDoNothing().returning();
    if (!row) {
      const [raced] = await latestFor(true);
      if (raced) return toAsk(raced, input.userId);
    }
    return toAsk(await inserted(row), input.userId);
  }

  async function read(sessionId: string, askId: string) {
    const [row] = await deps.db.select().from(sessionAsks).where(and(eq(sessionAsks.id, askId), eq(sessionAsks.sessionId, sessionId))).limit(1);
    if (!row) throw new AskError("Ask not found", 404, "ask_not_found");
    return row;
  }

  async function list(sessionId: string, viewerId: string, options: { status?: "pending" | "all" } = {}): Promise<Ask[]> {
    const rows = options.status === "all"
      ? await deps.db.select().from(sessionAsks).where(eq(sessionAsks.sessionId, sessionId)).orderBy(desc(sessionAsks.createdAt)).limit(50)
      : await deps.db.select().from(sessionAsks)
        .where(and(eq(sessionAsks.sessionId, sessionId), needsPerson()))
        .orderBy(asc(sessionAsks.createdAt));
    const now = Date.now();
    return rows.map((row) => toAsk(row, viewerId, now));
  }

  async function get(sessionId: string, askId: string, viewerId: string, options: { waitMs?: number; claimFor?: string | null; signal?: AbortSignal } = {}): Promise<Ask> {
    const deadline = Date.now() + Math.max(0, options.waitMs ?? 0);
    let row = await read(sessionId, askId);
    while (isPending(row, Date.now()) && Date.now() < deadline && !options.signal?.aborted) {
      await new Promise((resolve) => setTimeout(resolve, Math.min(1_000, deadline - Date.now())));
      row = await read(sessionId, askId);
    }
    if (options.claimFor && row.turnId === options.claimFor && row.status === "answered" && row.continuationStatus === "pending" && !row.takenAt) {
      const [taken] = await deps.db.update(sessionAsks).set({ takenAt: new Date() })
        .where(and(eq(sessionAsks.id, row.id), isNull(sessionAsks.takenAt))).returning();
      row = taken ?? row;
    }
    return toAsk(row, viewerId);
  }

  function settledError(row: AskRow): AskError {
    if (row.status === "cancelled") return new AskError("This question was cancelled", 409, "ask_cancelled");
    if (row.status === "answered") return new AskError("This question was already answered", 409, "ask_answered");
    return new AskError("This question expired", 410, "ask_expired");
  }

  async function answer(sessionId: string, askId: string, viewerId: string, answers: Record<string, AskAnswer>): Promise<Ask> {
    const row = await read(sessionId, askId);
    if (row.answererId !== viewerId) throw new AskError("Only the person asked can answer", 403, "ask_not_answerer");
    if (row.status === "answered" && row.answeredBy === viewerId) {
      return toAsk(isStalled(row) ? await retry(row) : row, viewerId);
    }
    if (!isPending(row, Date.now())) throw settledError(row);
    const invalid = askAnswersError(row.questions, answers);
    if (invalid) throw new AskError(invalid, 422, "invalid_answer");
    const at = new Date();
    const [updated] = await deps.db.update(sessionAsks).set({
      status: "answered",
      answers,
      answeredBy: viewerId,
      answeredAt: at,
      continuationStatus: row.continuation === "none" ? null : "pending",
      updatedAt: at,
    }).where(and(eq(sessionAsks.id, row.id), eq(sessionAsks.status, "pending"), gt(sessionAsks.expiresAt, at))).returning();
    if (!updated) throw settledError(await read(sessionId, askId));
    changed(updated);
    if (updated.continuationStatus === "pending") await enqueue(updated.id);
    return toAsk(updated, viewerId);
  }

  const enqueue = (askId: string) => deps.enqueueContinue(askId)
    .catch((error: unknown) => logger.warn("[Asks] failed to queue continuation; the sweep retries it", { askId, error }));

  async function retry(row: AskRow) {
    const [reset] = await deps.db.update(sessionAsks)
      .set({ continuationStatus: "pending", continuationError: null, continuationAttempts: 0, updatedAt: new Date() })
      .where(and(eq(sessionAsks.id, row.id), inArray(sessionAsks.continuationStatus, [...STALLED]))).returning();
    if (!reset) return row;
    changed(reset);
    await enqueue(reset.id);
    return reset;
  }

  async function cancel(sessionId: string, askId: string, viewerId: string): Promise<Ask> {
    const row = await read(sessionId, askId);
    if (viewerId !== row.answererId && viewerId !== row.requestedBy) throw new AskError("Only the asker or the person asked can cancel", 403, "ask_not_cancellable");
    if (row.status === "cancelled") return toAsk(row, viewerId);
    if (isStalled(row)) {
      const [dropped] = await deps.db.update(sessionAsks).set({ continuationStatus: "dropped", updatedAt: new Date() })
        .where(and(eq(sessionAsks.id, row.id), inArray(sessionAsks.continuationStatus, [...STALLED]))).returning();
      if (dropped) changed(dropped);
      return toAsk(dropped ?? await read(sessionId, askId), viewerId);
    }
    if (!isPending(row, Date.now())) throw settledError(row);
    const [updated] = await deps.db.update(sessionAsks).set({ status: "cancelled", cancelledBy: viewerId, updatedAt: new Date() })
      .where(and(eq(sessionAsks.id, row.id), eq(sessionAsks.status, "pending"))).returning();
    if (!updated) throw settledError(await read(sessionId, askId));
    changed(updated);
    return toAsk(updated, viewerId);
  }

  async function settle(row: AskRow, status: AskContinuationStatus, fields: { turnId?: string | null; error?: string | null } = {}) {
    const [settled] = await deps.db.update(sessionAsks).set({
      continuationStatus: status,
      continuationTurnId: fields.turnId ?? null,
      continuationError: fields.error ?? null,
      updatedAt: new Date(),
    }).where(and(eq(sessionAsks.id, row.id), eq(sessionAsks.continuationStatus, "pending"))).returning();
    if (settled && isStalled(settled)) changed(settled);
    return status;
  }

  async function followup(row: AskRow, answers: Record<string, AskAnswer>, answeredBy: string) {
    if (row.turnId) {
      const [turn] = await deps.db.select({ status: sessionTurns.status }).from(sessionTurns).where(eq(sessionTurns.id, row.turnId)).limit(1);
      if (turn && (ACTIVE_TURN_STATUSES as readonly string[]).includes(turn.status)) return "deferred" as const;
      if (row.takenAt && turn?.status === "completed") return settle(row, "completed", { turnId: row.turnId });
    }
    const ask = toAsk(row, null);
    const resumed = await resumeSession({ db: deps.db, services: deps.services(), permissions: deps.permissions, logger }, {
      spaceId: row.spaceId,
      sessionId: row.sessionId,
      userUuid: answeredBy,
      settingsTurnId: row.turnId,
      content: [{ type: "text", text: formatAskAnswerText(ask, answers), _meta: { ask: askAnswerRecord(ask, answers) } }],
      clientMessageId: `ask:${row.id}`,
      source: ASK_PROMPT_SOURCE,
      askId: row.id,
      wake: true,
    });
    if (!resumed) return settle(row, "failed", { error: "You can no longer write to this chat" });
    if (resumed.mode === "blocked") return settle(row, "blocked", { error: resumed.reason });
    return settle(row, resumed.mode === "prompt" ? "completed" : "noted", { turnId: resumed.turnId });
  }

  async function resume(row: AskRow, answers: Record<string, AskAnswer>, answeredBy: string) {
    const payload = row.heldPayload as SubmitSessionPromptInput | null;
    const held = row.heldResume as HeldPromptResume | null;
    if (!payload || !held) return settle(row, "failed", { error: "The held message is no longer available" });
    const permission = payload.accessMode === "read_only" ? "session.prompt.readonly" : "session.prompt.fullaccess";
    if (!(await hasPermission({ store: deps.permissions, user: { uuid: payload.userId }, permission, context: { spaceId: row.spaceId, sessionId: row.sessionId } }))) {
      return settle(row, "failed", { error: "You can no longer send messages to this chat" });
    }
    try {
      const { turnId } = await deps.services().submitPrompt({
        ...payload,
        intent: payload.intent === "steer" ? "followup" : payload.intent,
        askId: row.id,
        resumeAsk: { ...held, askId: row.id, answers, answeredBy },
      });
      return settle(row, "completed", { turnId });
    } catch (error) {
      if (error instanceof PromptBlockedError) return settle(row, "blocked", { error: error.reason });
      if (error instanceof PromptHeldError) return settle(row, "completed");
      if (error instanceof InvalidPromptError || error instanceof ModelUnavailableError || error instanceof HarnessUnavailableError || error instanceof BillingAccessBlockedError) {
        return settle(row, "failed", { error: error.message });
      }
      throw error;
    }
  }

  async function proceed(askId: string) {
    const [row] = await deps.db.select().from(sessionAsks).where(eq(sessionAsks.id, askId)).limit(1);
    if (row?.status !== "answered" || row.continuationStatus !== "pending" || !row.answers || !row.answeredBy) return "skipped" as const;
    try {
      return row.continuation === "resume" ? await resume(row, row.answers, row.answeredBy) : await followup(row, row.answers, row.answeredBy);
    } catch (error) {
      const [counted] = await deps.db.update(sessionAsks).set({ continuationAttempts: sql`${sessionAsks.continuationAttempts} + 1`, updatedAt: new Date() })
        .where(and(eq(sessionAsks.id, row.id), eq(sessionAsks.continuationStatus, "pending"))).returning();
      if (counted && counted.continuationAttempts >= CONTINUE_ATTEMPTS) {
        return settle(row, "failed", { error: error instanceof Error ? error.message : String(error) });
      }
      throw error;
    }
  }

  async function sweep() {
    const now = new Date();
    const overdue = and(eq(sessionAsks.status, "pending"), lte(sessionAsks.expiresAt, now));
    const expired = await deps.db.update(sessionAsks).set({ status: "expired", updatedAt: now })
      .where(and(overdue, inArray(sessionAsks.id, deps.db.select({ id: sessionAsks.id }).from(sessionAsks).where(overdue).limit(SWEEP_BATCH))))
      .returning({ spaceId: sessionAsks.spaceId, sessionId: sessionAsks.sessionId });
    for (const session of new Map(expired.map((row) => [row.sessionId, row])).values()) changed(session);

    const stalled = await deps.db.select({ id: sessionAsks.id }).from(sessionAsks)
      .where(and(eq(sessionAsks.continuationStatus, "pending"), lt(sessionAsks.updatedAt, new Date(now.getTime() - CONTINUE_RETRY_AFTER_MS))))
      .limit(SWEEP_BATCH);
    for (const { id } of stalled) await enqueue(id);

    const forgotten = and(inArray(sessionAsks.continuationStatus, [...STALLED]), lt(sessionAsks.updatedAt, new Date(now.getTime() - HELD_RETENTION_MS)));
    const abandoned = await deps.db.update(sessionAsks).set({ continuationStatus: "dropped", updatedAt: now })
      .where(and(forgotten, inArray(sessionAsks.id, deps.db.select({ id: sessionAsks.id }).from(sessionAsks).where(forgotten).limit(SWEEP_BATCH))))
      .returning({ spaceId: sessionAsks.spaceId, sessionId: sessionAsks.sessionId });
    for (const session of new Map(abandoned.map((row) => [row.sessionId, row])).values()) changed(session);

    const settled = and(sql`${sessionAsks.heldPayload} is not null`, sql`${sessionAsks.status} <> 'pending'`, sql`coalesce(${sessionAsks.continuationStatus}, '') not in ('pending', 'blocked', 'failed')`, lt(sessionAsks.updatedAt, new Date(now.getTime() - HELD_RETENTION_MS)));
    const purged = await deps.db.update(sessionAsks).set({ heldPayload: null, heldResume: null, heldPurgedAt: now })
      .where(and(settled, inArray(sessionAsks.id, deps.db.select({ id: sessionAsks.id }).from(sessionAsks).where(settled).limit(SWEEP_BATCH))))
      .returning({ id: sessionAsks.id });
    return { expired: expired.length, retried: stalled.length, dropped: abandoned.length, purged: purged.length };
  }

  return { create, hold, list, get, answer, cancel, proceed, sweep };
}

export type AskService = ReturnType<typeof createAskService>;
