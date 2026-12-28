import { and, asc, count, desc, eq, exists, gt, inArray, isNull, lt, lte, or, sql, type SQL } from "drizzle-orm";
import type { PostgresJsDatabase } from "drizzle-orm/postgres-js";
import { BillingAccessBlockedError } from "@cohub/billing";
import { sessionAsks, sessionTurns, spaceSessions, spaces } from "@cohub/db";
import {
  ASK_LIVE_TTL_MS,
  ASK_MAX_PENDING_PER_SESSION,
  ASK_MAX_PER_SUBMISSION,
  askAnswersError,
  PROMPT_HOOK_EVENT,
  GENERATION_HOOK_EVENT,
  type Ask,
  type AskAnswer,
  type AskCancelReason,
  type AskContinuationStatus,
  type AskQuestionSet,
  type NotificationSendItem,
  type SessionAwaitingInput,
} from "@cohub/protocol";
import type { ContentBlock } from "@cohub/protocol/core";
import { SETTLED_TURN_STATUSES, type SessionInitiator } from "@cohub/protocol/model";
import type { RequestSource } from "@cohub/protocol/provenance";
import { hasPermission, type PermissionStore } from "../permissions/index.js";
import {
  HarnessUnavailableError,
  InvalidPromptError,
  ModelUnavailableError,
  PromptBlockedError,
  PromptHeldError,
  type HeldPromptResume,
  type HoldPromptInput,
  type SubmitSessionPromptInput,
} from "../sessions/prompt.js";
import type { AskChange } from "../hooks/change.js";
import type { HookChangeSnapshot } from "../hooks/prompt.js";
import type { SessionServices } from "../sessions/service.js";

type Database = PostgresJsDatabase<Record<string, unknown>>;
export type AskRow = typeof sessionAsks.$inferSelect;
type StoredTrigger = { event: string; path: string; scope: "space" | "platform" };
type SessionTarget = { spaceId: string; sessionId: string };

const CONTINUE_ATTEMPTS = 5;
const CONTINUE_RETRY_AFTER_MS = 2 * 60_000;
const WAKE_RETRY_AFTER_MS = 60_000;
const STALLED = ["blocked", "failed"] as const;
/** Asks bound to their Turn: they close when it ends. */
const TURN_BOUND = ["suspend", "live"] as const;
const HELD_RETENTION_MS = 7 * 24 * 60 * 60_000;
const SWEEP_BATCH = 200;

export class AskError extends Error {
  constructor(message: string, readonly status: 403 | 404 | 409 | 410 | 422 | 429, readonly code: string, readonly ask?: Ask) {
    super(message);
    this.name = "AskError";
  }
}

const isOpen = (row: Pick<AskRow, "status" | "expiresAt">, now: number) =>
  row.status === "pending" && (row.expiresAt === null || row.expiresAt.getTime() > now);
const isStalled = (row: AskRow) => (STALLED as readonly (string | null)[]).includes(row.continuationStatus);
const notExpired = () => or(isNull(sessionAsks.expiresAt), gt(sessionAsks.expiresAt, sql`now()`));
const open = () => and(eq(sessionAsks.status, "pending"), notExpired());
const settledResume = sql`(${sessionAsks.heldResume} - 'change') - 'defaults'`;
const needsPerson = () => or(open(), inArray(sessionAsks.continuationStatus, [...STALLED]));

const canonical = (value: unknown): unknown => {
  if (Array.isArray(value)) return value.map(canonical);
  if (value && typeof value === "object") {
    return Object.fromEntries(Object.entries(value).sort(([a], [b]) => a.localeCompare(b)).map(([key, item]) => [key, canonical(item)]));
  }
  return value;
};
export const canonicalJson = (value: unknown) => JSON.stringify(canonical(value));
const sameAnswers = (a: unknown, b: unknown) => canonicalJson(a) === canonicalJson(b);

export function toAsk(row: AskRow, viewerId: string | null, now = Date.now()): Ask {
  const status = row.status === "pending" && !isOpen(row, now) ? "expired" : row.status;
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
    subject: row.subject ? { kind: row.subject.kind } : null,
    ...(row.state != null ? { state: row.state } : {}),
    questions: row.questions,
    ...(answerer && status === "pending" && row.heldResume?.defaults ? { defaults: row.heldResume.defaults as AskQuestionSet["defaults"] } : {}),
    ...(answerer && status === "pending" && row.heldResume?.change ? { canChange: true } : {}),
    held: row.heldKind ? { kind: row.heldKind, ...(heldContent ? { content: heldContent } : {}) } : null,
    status,
    cancelReason: row.cancelReason,
    requestedBy: row.requestedBy,
    answererId: row.answererId,
    canAnswer: answerer && status === "pending",
    canRetry: answerer && isStalled(row),
    requestedAt: row.createdAt.toISOString(),
    expiresAt: row.expiresAt?.toISOString() ?? null,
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
    // A stalled held message waits until the sweep drops it; an Ask without a deadline never expires.
    expiresAt: sql<string | null>`case when bool_or(${sessionAsks.status} = 'pending' and ${sessionAsks.expiresAt} is null) then null
      else max(case when ${sessionAsks.continuationStatus} in ('blocked', 'failed') then ${sessionAsks.updatedAt} + ${HELD_RETENTION_MS} * interval '1 millisecond' else ${sessionAsks.expiresAt} end) end`,
  }).from(sessionAsks)
    .where(and(inArray(sessionAsks.sessionId, [...sessionIds]), needsPerson()))
    .groupBy(sessionAsks.sessionId);
  for (const row of rows) {
    summaries.set(row.sessionId, {
      count: row.count,
      requestedAt: new Date(row.requestedAt).toISOString(),
      expiresAt: row.expiresAt === null ? null : new Date(row.expiresAt).toISOString(),
    });
  }
  return summaries;
}

export async function cancelTurnAsks(db: Pick<Database, "update">, input: { turnId: string; reason: Exclude<AskCancelReason, "dismissed">; by: string | null }) {
  return db.update(sessionAsks)
    .set({ heldResume: settledResume, status: "cancelled", cancelReason: input.reason, cancelledBy: input.by, updatedAt: new Date() })
    .where(and(eq(sessionAsks.turnId, input.turnId), inArray(sessionAsks.continuation, [...TURN_BOUND]), eq(sessionAsks.status, "pending")))
    .returning({ id: sessionAsks.id, spaceId: sessionAsks.spaceId, sessionId: sessionAsks.sessionId });
}

export type AskServiceDependencies = {
  db: Database;
  changeHook?(input: AskChange): Promise<AskQuestionSet>;
  services: () => Pick<SessionServices, "submitPrompt">;
  permissions: PermissionStore;
  enqueueContinue(askId: string): Promise<unknown>;
  wakeSession(target: SessionTarget): Promise<unknown>;
  notify?(items: NotificationSendItem[]): Promise<unknown>;
  onChanged?(session: SessionTarget): Promise<unknown>;
  /** A person answered or dismissed an Ask a local Harness waits on. */
  onLiveSettled?(ask: AskRow): Promise<unknown>;
  claimToolCall?(toolCallId: string): Promise<boolean>;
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
  /** A local Harness waits in place for the person who sent its Turn. */
  live?: { answererId: string };
  gate?: { change?: HookChangeSnapshot; path: string; scope: StoredTrigger["scope"]; digest: string; quoteUsd: number | null; data: unknown };
};

export function createAskService(deps: AskServiceDependencies) {
  const logger = deps.logger ?? console;
  const changed = (row: SessionTarget) =>
    void Promise.resolve(deps.onChanged?.({ spaceId: row.spaceId, sessionId: row.sessionId }))
      .catch((error: unknown) => logger.warn("[Asks] failed to publish awaiting input", { sessionId: row.sessionId, error }));
  const wake = (row: SessionTarget) =>
    void Promise.resolve(deps.wakeSession({ spaceId: row.spaceId, sessionId: row.sessionId }))
      .catch((error: unknown) => logger.warn("[Asks] failed to wake the Session; the sweep retries it", { sessionId: row.sessionId, error }));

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

  function settled(row: AskRow) {
    changed(row);
    if (row.continuation === "suspend") wake(row);
    if (row.continuation === "live" && row.toolCallId) {
      void Promise.resolve(deps.onLiveSettled?.(row))
        .catch((error: unknown) => logger.warn("[Asks] failed to tell the Runtime; it asks again on reconnect", { askId: row.id, error }));
    }
    if (row.continuation === "resume" && row.continuationStatus === "pending") return enqueue(row.id);
  }

  const claimToolCall = (toolCallId: string) => deps.claimToolCall
    ? deps.claimToolCall(toolCallId).catch((error: unknown) => {
      logger.warn("[Asks] failed to claim the tool call; the caller waits in place", { toolCallId, error });
      return false;
    })
    : Promise.resolve(true);

  async function create(input: CreateAskInput): Promise<Ask> {
    const findForCall = (continuation: "suspend" | "live") => deps.db.select().from(sessionAsks)
      .where(and(eq(sessionAsks.turnId, input.turnId ?? ""), eq(sessionAsks.toolCallId, input.toolCallId ?? ""), eq(sessionAsks.continuation, continuation)))
      .limit(1);
    const findWaitingGate = async (digest: string) => (await deps.db.select().from(sessionAsks)
      .where(and(eq(sessionAsks.sessionId, input.sessionId), eq(sessionAsks.subjectDigest, digest), open())).limit(1))[0];
    const fromCall = Boolean(input.turnId && input.toolCallId);
    const { live } = input;
    if (fromCall) {
      const [existing] = await findForCall(live ? "live" : "suspend");
      if (existing) return toAsk(existing, input.userId);
    } else if (input.gate) {
      const waiting = await findWaitingGate(input.gate.digest);
      if (waiting) return toAsk(waiting, input.userId);
    }
    const full = async (db: Pick<Database, "select">) => {
      const [pending] = await db.select({ count: sql<number>`count(*)::int` }).from(sessionAsks)
        .where(and(eq(sessionAsks.sessionId, input.sessionId), open()));
      return (pending?.count ?? 0) >= ASK_MAX_PENDING_PER_SESSION;
    };
    const tooMany = () => new AskError(`This chat already has ${ASK_MAX_PENDING_PER_SESSION} open questions; cancel one first`, 429, "too_many_asks");
    if (await full(deps.db)) throw tooMany();
    const suspends = fromCall && !live && await claimToolCall(input.toolCallId as string);
    const expiresInMs = live ? Math.min(input.expiresInMs ?? ASK_LIVE_TTL_MS, ASK_LIVE_TTL_MS) : input.expiresInMs;
    if (fromCall && !suspends && input.gate) {
      const waiting = await findWaitingGate(input.gate.digest);
      if (waiting) return toAsk(waiting, input.userId);
    }
    const [row] = await deps.db.transaction(async (tx) => {
      // Without the lock, concurrent creators each see room under the cap.
      await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${`session-asks:${input.sessionId}`}, 0))`);
      if (await full(tx)) throw tooMany();
      return tx.insert(sessionAsks).values({
        spaceId: input.spaceId,
        sessionId: input.sessionId,
        turnId: input.turnId,
        toolCallId: input.toolCallId,
        requestSource: input.requestSource,
        initiator: input.initiator,
        requestedBy: input.userId,
        answererId: live?.answererId ?? input.userId,
        title: input.title ?? null,
        state: input.state ?? null,
        questions: input.questions,
        ...(input.gate ? {
          trigger: { event: GENERATION_HOOK_EVENT, path: input.gate.path, scope: input.gate.scope } satisfies StoredTrigger,
          subject: { kind: "generation" as const, quoteUsd: input.gate.quoteUsd },
          subjectDigest: input.gate.digest,
        } : {}),
        heldResume: input.gate || input.defaults ? { data: input.gate?.data, change: input.gate?.change, defaults: input.defaults } : null,
        continuation: live ? "live" : suspends ? "suspend" : "none",
        expiresAt: expiresInMs ? new Date(Date.now() + expiresInMs) : null,
      }).onConflictDoNothing().returning();
    });
    if (!row && (suspends || live)) {
      const [raced] = await findForCall(live ? "live" : "suspend");
      if (raced) return toAsk(raced, input.userId);
    }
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
      heldResume: { ...resume, defaults: asked.ask.defaults, change: asked.change },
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

  async function get(sessionId: string, askId: string, viewerId: string, options: { waitMs?: number; signal?: AbortSignal } = {}): Promise<Ask> {
    const deadline = Date.now() + Math.max(0, options.waitMs ?? 0);
    let row = await read(sessionId, askId);
    while (isOpen(row, Date.now()) && Date.now() < deadline && !options.signal?.aborted) {
      await new Promise((resolve) => setTimeout(resolve, Math.min(1_000, deadline - Date.now())));
      row = await read(sessionId, askId);
    }
    return toAsk(row, viewerId);
  }

  function settledError(row: AskRow, viewerId: string) {
    const ask = toAsk(row, viewerId);
    if (ask.status === "cancelled") return new AskError("This question was cancelled", 409, "ask_cancelled", ask);
    if (ask.status === "answered") return new AskError("This question was already answered", 409, "ask_answered", ask);
    return new AskError("This question expired", 410, "ask_expired", ask);
  }

  async function evaluate(row: AskRow, answers: Record<string, AskAnswer>): Promise<AskQuestionSet> {
    const snapshot = row.heldResume?.change as HookChangeSnapshot | undefined;
    if (!snapshot || !row.trigger || !deps.changeHook) throw new AskError("No draft handler for this question", 422, "ask_not_interactive");
    try {
      const base = { questions: row.questions, state: row.state ?? undefined, defaults: row.heldResume?.defaults as AskQuestionSet["defaults"] };
      return await deps.changeHook({ snapshot, trigger: row.trigger, base, id: row.id, answers, data: row.heldResume?.data });
    } catch (error) {
      if (error instanceof AskError) throw error;
      logger.warn("[Asks] draft update failed", { askId: row.id, trigger: row.trigger, error: error instanceof Error ? error.name : "unknown" });
      throw new AskError("Could not refresh this question", 422, "ask_change_failed");
    }
  }

  async function change(sessionId: string, askId: string, viewerId: string, answers: Record<string, AskAnswer>) {
    const row = await read(sessionId, askId);
    if (row.answererId !== viewerId) throw new AskError("Only the person asked can change answers", 403, "ask_not_answerer");
    if (!isOpen(row, Date.now())) throw settledError(row, viewerId);
    return evaluate(row, answers);
  }

  async function answer(sessionId: string, askId: string, viewerId: string, answers: Record<string, AskAnswer>): Promise<Ask> {
    const row = await read(sessionId, askId);
    if (row.answererId !== viewerId) throw new AskError("Only the person asked can answer", 403, "ask_not_answerer");
    if (row.status === "answered" && row.answeredBy === viewerId && sameAnswers(row.answers, answers)) {
      return toAsk(isStalled(row) ? await retry(row) : row, viewerId);
    }
    if (!isOpen(row, Date.now())) throw settledError(row, viewerId);
    const final = row.heldResume?.change ? await evaluate(row, answers) : null;
    const invalid = askAnswersError(final?.questions ?? row.questions, answers);
    if (invalid) throw new AskError(invalid, 422, "invalid_answer");
    const at = new Date();
    const [updated] = await deps.db.update(sessionAsks).set({
      status: "answered",
      ...(final ? { questions: final.questions, state: final.state ?? null } : {}),
      heldResume: settledResume,
      answers,
      answeredBy: viewerId,
      answeredAt: at,
      continuationStatus: row.continuation === "resume" ? "pending" : null,
      updatedAt: at,
    }).where(and(eq(sessionAsks.id, row.id), eq(sessionAsks.status, "pending"), or(isNull(sessionAsks.expiresAt), gt(sessionAsks.expiresAt, at)))).returning();
    if (!updated) throw settledError(await read(sessionId, askId), viewerId);
    await settled(updated);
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

  async function dismiss(sessionId: string, askId: string, viewerId: string, options: { delegate?: { turnId: string | null } } = {}): Promise<Ask> {
    const row = await read(sessionId, askId);
    if (viewerId !== row.answererId && viewerId !== row.requestedBy) throw new AskError("Only the asker or the person asked can cancel", 403, "ask_not_cancellable");
    const { delegate } = options;
    if (delegate && (!delegate.turnId || delegate.turnId !== row.turnId)) {
      throw new AskError("An agent can only withdraw a question its own Turn asked", 403, "ask_cancel_requires_person");
    }
    if (row.status === "cancelled") return toAsk(row, viewerId);
    if (isStalled(row)) {
      const [dropped] = await deps.db.update(sessionAsks).set({ continuationStatus: "dropped", updatedAt: new Date() })
        .where(and(eq(sessionAsks.id, row.id), inArray(sessionAsks.continuationStatus, [...STALLED]))).returning();
      if (dropped) changed(dropped);
      return toAsk(dropped ?? await read(sessionId, askId), viewerId);
    }
    if (!isOpen(row, Date.now())) throw settledError(row, viewerId);
    const [updated] = await deps.db.update(sessionAsks).set({ heldResume: settledResume, status: "cancelled", cancelReason: "dismissed", cancelledBy: viewerId, updatedAt: new Date() })
      .where(and(eq(sessionAsks.id, row.id), eq(sessionAsks.status, "pending"))).returning();
    if (!updated) throw settledError(await read(sessionId, askId), viewerId);
    await settled(updated);
    return toAsk(updated, viewerId);
  }

  async function settle(row: AskRow, status: AskContinuationStatus, fields: { turnId?: string | null; error?: string | null } = {}) {
    const [done] = await deps.db.update(sessionAsks).set({
      continuationStatus: status,
      continuationTurnId: fields.turnId ?? null,
      continuationError: fields.error ?? null,
      updatedAt: new Date(),
    }).where(and(eq(sessionAsks.id, row.id), eq(sessionAsks.continuationStatus, "pending"))).returning();
    if (done && isStalled(done)) changed(done);
    return status;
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
    if (row?.continuation !== "resume" || row.status !== "answered" || row.continuationStatus !== "pending" || !row.answers || !row.answeredBy) return "skipped" as const;
    try {
      return await resume(row, row.answers, row.answeredBy);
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
    const batch = (where: SQL | undefined) => inArray(sessionAsks.id, deps.db.select({ id: sessionAsks.id }).from(sessionAsks).where(where).limit(SWEEP_BATCH));
    const overdue = and(eq(sessionAsks.status, "pending"), lte(sessionAsks.expiresAt, now));
    const expired = await deps.db.update(sessionAsks).set({ heldResume: settledResume, status: "expired", updatedAt: now })
      .where(and(overdue, batch(overdue)))
      .returning({ spaceId: sessionAsks.spaceId, sessionId: sessionAsks.sessionId, continuation: sessionAsks.continuation });
    for (const row of new Map(expired.map((row) => [row.sessionId, row])).values()) changed(row);
    for (const row of new Map(expired.filter((row) => row.continuation === "suspend").map((row) => [row.sessionId, row])).values()) wake(row);

    const stranded = await deps.db.select({ spaceId: sessionAsks.spaceId, sessionId: sessionTurns.sessionId }).from(sessionTurns)
      .innerJoin(sessionAsks, sql`${sessionAsks.id} = (${sessionTurns.meta}->'suspension'->>'askId')::uuid`)
      .where(and(eq(sessionTurns.status, "suspended"), sql`${sessionAsks.status} <> 'pending'`, lt(sessionAsks.updatedAt, new Date(now.getTime() - WAKE_RETRY_AFTER_MS))))
      .limit(SWEEP_BATCH);
    for (const row of stranded) wake(row);

    const orphan = and(eq(sessionAsks.status, "pending"), inArray(sessionAsks.continuation, [...TURN_BOUND]), exists(deps.db.select({ id: sessionTurns.id }).from(sessionTurns)
      .where(and(eq(sessionTurns.id, sessionAsks.turnId), inArray(sessionTurns.status, [...SETTLED_TURN_STATUSES])))));
    const orphaned = await deps.db.update(sessionAsks).set({ heldResume: settledResume, status: "cancelled", cancelReason: "stopped", cancelledBy: null, updatedAt: now })
      .where(and(orphan, batch(orphan)))
      .returning({ spaceId: sessionAsks.spaceId, sessionId: sessionAsks.sessionId });
    for (const session of new Map(orphaned.map((row) => [row.sessionId, row])).values()) changed(session);

    const stalled = await deps.db.select({ id: sessionAsks.id }).from(sessionAsks)
      .where(and(eq(sessionAsks.continuationStatus, "pending"), lt(sessionAsks.updatedAt, new Date(now.getTime() - CONTINUE_RETRY_AFTER_MS))))
      .limit(SWEEP_BATCH);
    for (const { id } of stalled) await enqueue(id);

    const forgotten = and(inArray(sessionAsks.continuationStatus, [...STALLED]), lt(sessionAsks.updatedAt, new Date(now.getTime() - HELD_RETENTION_MS)));
    const abandoned = await deps.db.update(sessionAsks).set({ continuationStatus: "dropped", updatedAt: now })
      .where(and(forgotten, batch(forgotten)))
      .returning({ spaceId: sessionAsks.spaceId, sessionId: sessionAsks.sessionId });
    for (const session of new Map(abandoned.map((row) => [row.sessionId, row])).values()) changed(session);

    const finished = and(sql`${sessionAsks.heldPayload} is not null`, sql`${sessionAsks.status} <> 'pending'`, sql`coalesce(${sessionAsks.continuationStatus}, '') not in ('pending', 'blocked', 'failed')`, lt(sessionAsks.updatedAt, new Date(now.getTime() - HELD_RETENTION_MS)));
    const purged = await deps.db.update(sessionAsks).set({ heldPayload: null, heldResume: null, heldPurgedAt: now })
      .where(and(finished, batch(finished)))
      .returning({ id: sessionAsks.id });
    return { expired: expired.length, woken: stranded.length, orphaned: orphaned.length, retried: stalled.length, dropped: abandoned.length, purged: purged.length };
  }

  return { create, hold, list, get, change, answer, dismiss, proceed, sweep };
}

export type AskService = ReturnType<typeof createAskService>;
