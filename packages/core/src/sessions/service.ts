import type { BillingUsageGate } from "@cohub/billing";
import { randomUUID as defaultRandomUUID } from "node:crypto";
import { and, desc, eq, inArray, isNull, sql } from "drizzle-orm";
import type { PostgresJsDatabase } from "drizzle-orm/postgres-js";
import type { ContentBlock } from "@cohub/protocol/core";
import { readRecordedTurnInitiator, readSessionTurnOrigin, readTurnInitiator, type SessionTurnIntent, type SessionTurnRecord, type SessionTurnOrigin } from "@cohub/protocol/model";
import type { UsageAttribution } from "@cohub/protocol/model-usage";
import { isModelThinkingLevel, sameSystemPrompt, SYSTEM_PROMPT_MESSAGE_KIND, systemPromptClientMessageId, systemPromptContent, systemPromptMeta, USER_MENTION_URI_PREFIX, type SystemPrompt } from "@cohub/protocol";
import { sessionMessages, sessionTurnSegments, sessionTurns, spaceSessions, spaces } from "@cohub/db";
import { sanitizePostgresJsonValue } from "../content/sanitize.js";
import { nextSessionVersion, unarchiveSessionInTx } from "../labels/session-archive.js";
import { setSessionInitiatorLabelInTx } from "../labels/session-attribution.js";
import { resolveSessionTurnOrigin } from "./turn-origin.js";
import { requestAgentTurnAbort, steerStopsTurnAtOnce, type AgentTurnAbortRedis } from "./turn-abort.js";
import * as sentTurns from "./sent-turns.js";
import { withNextSessionMessageSequence } from "./message-sequence.js";
import { readSessionSystemPrompt } from "./system-prompt.js";
import { extractTurnReferences } from "../references/extract.js";
import { turnTriggerReference } from "../references/turn-trigger.js";
import type { ReferenceInput } from "../references/types.js";
import { normalizeRequestSource, type RequestSource } from "@cohub/protocol/provenance";
import {
  addSessionTurnMeta,
  initializeSessionParticipantsMeta,
  normalizeSessionTitle,
  setSessionTitleMeta,
} from "./session-meta.js";
import { readSessionContinuation } from "./continuation.js";
import { submitSessionPrompt, type PromptHarness, type ExpandedPromptTemplate, type ExpandedSkillCommand, expandPromptContent, type SubmitSessionPromptHooks, type SubmitSessionPromptInput, type SubmitSessionPromptOptions, type SessionPromptDependencies } from "./prompt.js";

export type PromptTemplateService = {
  expand(text: string, options?: { userId?: string | null; spaceId?: string | null; sessionId?: string | null }): Promise<ExpandedPromptTemplate | null>;
};

export type SkillService = {
  expand(text: string, options?: { userId?: string | null; spaceId?: string | null; harness?: PromptHarness | null }): Promise<ExpandedSkillCommand | null>;
};

type DrizzleDb = PostgresJsDatabase<Record<string, unknown>>;

type Transaction = Parameters<Parameters<DrizzleDb["transaction"]>[0]>[0];

type RecordedTurn = {
  kind: "note" | "voice";
  clientMessageId: string;
  reply?: { content: ContentBlock[]; text: string; interrupted: boolean; startedAt: Date };
};

async function nextTurnSequence(tx: Transaction, sessionId: string) {
  const [seqRow] = await tx.select({ max: sql<number>`coalesce(max(${sessionTurns.sequence}), 0)::int` }).from(sessionTurns).where(eq(sessionTurns.sessionId, sessionId));
  if (seqRow?.max) return seqRow.max + 1;
  const [localSegment] = await tx.select({ fromSequence: sessionTurnSegments.fromSequence }).from(sessionTurnSegments).where(and(
    eq(sessionTurnSegments.sessionId, sessionId),
    eq(sessionTurnSegments.sourceSessionId, sessionId),
    isNull(sessionTurnSegments.toSequence),
  )).orderBy(desc(sessionTurnSegments.ordinal)).limit(1);
  return localSegment?.fromSequence ?? 1;
}

type RedisPipeline = {
  del(key: string): unknown;
  sadd(key: string, ...members: string[]): unknown;
  set(key: string, value: string): unknown;
  exec(): Promise<unknown>;
};

type RedisClient = AgentTurnAbortRedis & {
  pipeline(): RedisPipeline;
};

export type AgentTurnQueue = {
  enqueue(input: {
    spaceId: string;
    sessionId: string;
    reason?: "prompt" | "steer" | "drain" | "retry" | "recovery";
    requestId?: string | null;
    trace?: Record<string, unknown>;
    jobId?: string;
  }): Promise<unknown>;
};

export type SessionServices = ReturnType<typeof createSessionServices>;

const imagePreviewLabel = (count: number) => (count === 1 ? "Image" : `${count} images`);

const toSessionTurnRecord = (row: typeof sessionTurns.$inferSelect): SessionTurnRecord => {
  const meta = row.meta && typeof row.meta === "object" && !Array.isArray(row.meta)
    ? row.meta as Record<string, unknown>
    : null;
  const thinkingLevel = isModelThinkingLevel(meta?.effectiveThinkingLevel) ? meta.effectiveThinkingLevel : null;
  const fallbackTimestamp = new Date().toISOString();
  return {
    id: row.id,
    sessionId: row.sessionId,
    userUuid: row.userUuid ?? null,
    sequence: row.sequence,
    executionKind: row.executionKind,
    status: row.status,
    intent: row.intent,
    userContent: row.userContent,
    userText: row.userText ?? null,
    assistantContent: row.assistantContent ?? null,
    assistantText: row.assistantText ?? null,
    provider: row.provider ?? null,
    model: row.model ?? null,
    stopReason: row.stopReason ?? null,
    errorMessage: row.errorMessage ?? null,
    finalUsage: row.finalUsage ?? row.totalUsage ?? null,
    finalUsageIsTotal: row.finalUsage == null && row.totalUsage != null,
    totalUsage: row.totalUsage ?? row.finalUsage ?? null,
    summary: row.summary ?? null,
    intermediateIndex: row.intermediateIndex ?? null,
    intermediateSummary: row.intermediateSummary ?? null,
    meta,
    thinkingLevel,
    startedAt: row.startedAt?.toISOString() ?? null,
    completedAt: row.completedAt?.toISOString() ?? null,
    durationMs: row.durationMs ?? null,
    createdAt: row.createdAt?.toISOString() ?? fallbackTimestamp,
    updatedAt: row.updatedAt?.toISOString() ?? fallbackTimestamp,
  };
};

const deriveMessagePreviewText = (input: { content: ContentBlock[] }) => {
  const parts: string[] = [];
  let imageCount = 0;

  for (const block of input.content) {
    switch (block.type) {
      case "text": {
        const text = block.text.trim();
        if (text) parts.push(text);
        break;
      }
      case "image":
        imageCount += 1;
        break;
      case "shell_command":
        parts.push(["$", block.command].join(""));
        break;
      case "system_note": {
        const text = block.text.trim();
        if (text) parts.push(text);
        break;
      }
      default:
        break;
    }
  }

  if (imageCount > 0) parts.push(imagePreviewLabel(imageCount));
  return parts.join(" · ").replace(/\s+/g, " ").trim();
};

export function createSessionServices(input: {
  db: DrizzleDb;
  redis: RedisClient;
  promptTemplateService: PromptTemplateService;
  skillService?: SkillService;
  billingUsageGate?: BillingUsageGate;
  promptHooks: SessionPromptDependencies["promptHooks"] | null;
  holdPrompt?: SessionPromptDependencies["holdPrompt"];
  validateLocalHarness?: (input: SubmitSessionPromptInput) => Promise<void>;
  resolvePromptModelCredential?: SessionPromptDependencies["resolvePromptModelCredential"];
  sandboxRecovery?: {
    maybeRecoverForPrompt(input: {
      spaceId: string;
      sessionId: string;
      userId: string;
      source: string;
      context?: import("./prompt.js").SubmitSessionPromptContext | null;
    }): void | Promise<void>;
  };
  agentTurnQueue: AgentTurnQueue;
  randomUUID?: () => string;
  injectTrace?: () => Record<string, unknown>;
  getRequestId?: () => string | null | undefined;
  logger?: Pick<Console, "warn">;
  enqueueReferences?: (references: readonly ReferenceInput[]) => void;
  onSessionTurnCreated?: (input: { spaceId: string; turn: SessionTurnRecord }) => void | Promise<void>;
  onSessionTurnUpdated?: (input: { spaceId: string; turn: SessionTurnRecord }) => void | Promise<void>;
  onSessionTurnSettled?: (turn: { id: string; status: string; meta: unknown }) => void | Promise<void>;
  onUserMentionWritten?: (turnId: string) => void;
  onSessionActivityUpdated?: (input: { sessionId: string; changed: string[] }) => void | Promise<void>;
  onSessionParticipantsUpdated?: (input: { spaceId: string; sessionId: string; userUuids: string[] }) => void | Promise<void>;
  onSessionHumanJoined?: (input: { spaceId: string; sessionId: string; affectedLabelIds: string[] }) => void | Promise<void>;
  onSessionUnarchived?: (input: { spaceId: string; sessionId: string; labelId: string }) => void | Promise<void>;
  onUserMessageRecorded?: (input: { spaceId: string; sessionId: string; idempotencyKey: string; userId: string }) => void | Promise<void>;
}) {
  const randomUUID = input.randomUUID ?? defaultRandomUUID;
  const injectTrace = input.injectTrace ?? (() => ({}));
  const getRequestId = input.getRequestId ?? (() => null);
  const logger = input.logger ?? console;
  const skillService = input.skillService;

  async function ensureRootSessionTurnSegment(sessionId: string) {
    await input.db.insert(sessionTurnSegments).values({
      sessionId,
      ordinal: 1,
      sourceSessionId: sessionId,
      fromSequence: 1,
      toSequence: null,
    }).onConflictDoNothing({
      target: [sessionTurnSegments.sessionId, sessionTurnSegments.ordinal],
    });
  }

  async function registerCronjobSession(spaceId: string, options: { source: string; title?: string | null; userUuid: string; origin?: SessionTurnOrigin | null; requestSource?: RequestSource | null; oauthClientId?: string | null }) {
    const userUuid = options.userUuid.trim();
    if (!userUuid) throw new Error("userUuid is required");
    const [space] = await input.db.select({ id: spaces.id }).from(spaces).where(eq(spaces.id, spaceId)).limit(1);
    if (!space) throw new Error("space not found");

    const sessionId = randomUUID();
    const title = normalizeSessionTitle(options.title);
    const requestSource = normalizeRequestSource(options.requestSource);
    const oauthClientId = typeof options.oauthClientId === "string" && options.oauthClientId.trim()
      ? options.oauthClientId.trim()
      : null;
    const participantMeta = initializeSessionParticipantsMeta({
      createdBy: "cronjob",
      ...(options.origin ? { origin: options.origin } : {}),
      ...(requestSource ? { requestSource } : {}),
      ...(oauthClientId ? { oauthClientId } : {}),
    }, userUuid);
    const [session] = await input.db.insert(spaceSessions).values({
      id: sessionId,
      spaceId,
      userUuid,
      title,
      source: options.source,
      status: "active",
      externalSessionId: null,
      meta: sanitizePostgresJsonValue(title ? setSessionTitleMeta(participantMeta, { source: "user" }) : participantMeta),
      lastMessageAt: new Date(),
      lastMessageId: null,
    }).returning();
    if (!session) throw new Error("failed to register cronjob session");
    await ensureRootSessionTurnSegment(session.id);
    await Promise.resolve(input.onSessionParticipantsUpdated?.({
      spaceId,
      sessionId: session.id,
      userUuids: [userUuid],
    })).catch((error) => logger.warn("[Session] failed to publish session participant labels", error));
    return session;
  }

  async function recordSentTurn(child: { spaceId: string; sessionId: string; turnId: string; meta: unknown }) {
    try {
      const caller = await sentTurns.recordSentTurn(input.db, child);
      if (caller) await input.onSessionTurnUpdated?.({ spaceId: caller.spaceId, turn: toSessionTurnRecord(caller.turn) });
    } catch (error) {
      logger.warn("[Session] failed to record sent turn on caller", { callerTurnId: readSessionTurnOrigin(child.meta, child.spaceId)?.turnId, childTurnId: child.turnId, error });
    }
  }

  async function writeTurn(turnInput: {
    sessionId: string;
    userUuid: string;
    userContent: ContentBlock[];
    intent: SessionTurnIntent;
    meta: Record<string, unknown>;
    recorded?: RecordedTurn;
    chat?: { systemPrompt?: SystemPrompt };
    handedBack?: boolean;
  }) {
    const userContent = sanitizePostgresJsonValue(turnInput.userContent);
    const requestId = getRequestId();
    const turnMeta: Record<string, unknown> = {
      ...turnInput.meta,
      ...(requestId && typeof turnInput.meta.requestId !== "string" ? { requestId } : {}),
    };
    const meta = sanitizePostgresJsonValue(turnMeta);
    const userText = deriveMessagePreviewText({ content: userContent }) || null;
    const model = typeof meta.model === "string" && meta.model.trim() ? meta.model.trim() : null;
    const provider = typeof meta.provider === "string" && meta.provider.trim() ? meta.provider.trim() : null;
    const recorded = turnInput.recorded;
    const reply = recorded?.reply;
    const { row, spaceId, created, unarchivedLabelId, systemPromptRow, humanJoinedLabelIds } = await input.db.transaction(async (tx) => {
      const [sessionRow] = await tx.select({ meta: spaceSessions.meta, source: spaceSessions.source, spaceId: spaceSessions.spaceId }).from(spaceSessions).where(eq(spaceSessions.id, turnInput.sessionId)).for("update").limit(1);
      if (!sessionRow) throw new Error("session not found");
      const touchedAt = new Date();
      // One Turn per Ask, and per handed-back result: a retried or racing delivery finds the first.
      const once = typeof meta.askId === "string" ? sql`${sessionTurns.meta}->>'askId' = ${meta.askId}`
        : turnInput.handedBack && typeof meta.clientMessageId === "string" ? sql`${sessionTurns.meta}->>'clientMessageId' = ${meta.clientMessageId}`
        : null;
      if (once) {
        const [existing] = await tx.select().from(sessionTurns).where(and(eq(sessionTurns.sessionId, turnInput.sessionId), once)).limit(1);
        if (existing) return { row: existing, spaceId: sessionRow.spaceId, created: false, unarchivedLabelId: null, systemPromptRow: null, humanJoinedLabelIds: null };
      }
      if (recorded) {
        const [existing] = await tx.select().from(sessionTurns).where(and(
          eq(sessionTurns.sessionId, turnInput.sessionId),
          eq(sessionTurns.userUuid, turnInput.userUuid),
          eq(sessionTurns.executionKind, recorded.kind),
          sql`${sessionTurns.meta}->>'clientMessageId' = ${recorded.clientMessageId}`,
        )).limit(1);
        if (existing) return { row: existing, spaceId: sessionRow.spaceId, created: false, unarchivedLabelId: null, systemPromptRow: null, humanJoinedLabelIds: null };
      }
      const current = turnInput.chat ? await readSessionSystemPrompt(tx, turnInput.sessionId) : null;
      const requested = turnInput.chat?.systemPrompt;
      const systemPromptRow = !requested || sameSystemPrompt(current, requested)
        ? null
        : await insertSystemPromptTurn(tx, {
          sessionId: turnInput.sessionId,
          spaceId: sessionRow.spaceId,
          userUuid: turnInput.userUuid,
          prompt: requested,
          at: touchedAt,
          clientMessageId: typeof meta.clientMessageId === "string" ? meta.clientMessageId : null,
          provenance: {
            ...(meta.requestSource ? { requestSource: meta.requestSource } : {}),
            ...(typeof meta.oauthClientId === "string" && meta.oauthClientId ? { oauthClientId: meta.oauthClientId } : {}),
          },
        });
      const sequence = await nextTurnSequence(tx, turnInput.sessionId);
      const unarchivedLabelId = await unarchiveSessionInTx(tx, { spaceId: sessionRow.spaceId, sessionId: turnInput.sessionId });
      const sessionMeta = addSessionTurnMeta(sessionRow, { userUuid: turnInput.userUuid, initiator: readRecordedTurnInitiator(meta) }, touchedAt);
      const humanJoinedLabelIds = sessionMeta.humanJoined
        ? await setSessionInitiatorLabelInTx(tx, { spaceId: sessionRow.spaceId, sessionId: turnInput.sessionId, initiator: "human" })
        : null;
      await tx.update(spaceSessions).set({
        latestMessageText: reply?.text || userText,
        lastMessageAt: touchedAt,
        updatedAt: nextSessionVersion(touchedAt),
        meta: sanitizePostgresJsonValue(sessionMeta.meta),
      }).where(eq(spaceSessions.id, turnInput.sessionId));
      const [row] = await tx.insert(sessionTurns).values({
        sessionId: turnInput.sessionId,
        spaceId: sessionRow.spaceId,
        sequence,
        userUuid: turnInput.userUuid,
        userContent,
        userText,
        intent: turnInput.intent,
        provider,
        model,
        meta: turnInput.chat ? { ...meta, systemPromptTurnId: systemPromptRow?.id ?? current?.turnId ?? null } : meta,
        ...(recorded
          ? {
            executionKind: recorded.kind,
            status: reply?.interrupted ? "interrupted" as const : "completed" as const,
            completedAt: touchedAt,
            durationMs: reply ? Math.max(0, touchedAt.getTime() - reply.startedAt.getTime()) : 0,
            ...(reply ? { startedAt: reply.startedAt, assistantContent: sanitizePostgresJsonValue(reply.content), assistantText: reply.text } : {}),
          }
          : { status: "queued" as const }),
      }).returning();
      return { row, spaceId: sessionRow.spaceId, created: true, unarchivedLabelId, systemPromptRow, humanJoinedLabelIds };
    });
    if (!row) throw new Error("failed to create session turn");
    // Also on reuse: a crash between the two writes must not leave a recorded Turn without its messages.
    if (recorded) await persistRecordedMessages(row, recorded.kind, turnInput.userUuid);
    if (!created) return { ...row, spaceId, created, systemPromptTurnId: null };
    if (recorded) {
      await Promise.resolve(input.onUserMessageRecorded?.({ spaceId, sessionId: row.sessionId, idempotencyKey: `${recorded.kind}:${row.id}`, userId: turnInput.userUuid }))
        .catch((error) => logger.warn("[Session] failed to announce recorded message", error));
    }
    const trigger = turnTriggerReference({ ...row, spaceId });
    const references = [
      ...(trigger ? [trigger] : []),
      ...(recorded ? extractTurnReferences({ spaceId, sessionId: row.sessionId, turnId: row.id, userContent: row.userContent, userText: row.userText }) : []),
    ];
    if (input.onUserMentionWritten && row.userContent.some((block) => block.type === "text" && block.text.includes(USER_MENTION_URI_PREFIX))) {
      input.onUserMentionWritten(row.id);
    }
    if (references.length) {
      try {
        input.enqueueReferences?.(references);
      } catch (error) {
        logger.warn("[Session] failed to index turn references", error);
      }
    }
    for (const turn of systemPromptRow ? [systemPromptRow, row] : [row]) {
      await Promise.resolve(input.onSessionTurnCreated?.({ spaceId, turn: toSessionTurnRecord(turn) }))
        .catch((error) => logger.warn("[Session] failed to publish created turn", error));
    }
    await Promise.resolve(input.onSessionActivityUpdated?.({
      sessionId: turnInput.sessionId,
      changed: ["latestMessageText", "lastMessageAt", "updatedAt", ...(unarchivedLabelId ? ["archivedAt"] : [])],
    })).catch((error) => logger.warn("[Session] failed to publish session activity update", error));
    if (unarchivedLabelId) {
      await Promise.resolve(input.onSessionUnarchived?.({ spaceId, sessionId: turnInput.sessionId, labelId: unarchivedLabelId }))
        .catch((error) => logger.warn("[Session] failed to publish session unarchive", error));
    }
    await Promise.resolve(input.onSessionParticipantsUpdated?.({
      spaceId,
      sessionId: turnInput.sessionId,
      userUuids: [turnInput.userUuid],
    })).catch((error) => logger.warn("[Session] failed to publish session participant labels", error));
    if (humanJoinedLabelIds) {
      await Promise.resolve(input.onSessionHumanJoined?.({ spaceId, sessionId: turnInput.sessionId, affectedLabelIds: humanJoinedLabelIds }))
        .catch((error) => logger.warn("[Session] failed to publish human joining the session", error));
    }
    await recordSentTurn({ spaceId, sessionId: row.sessionId, turnId: row.id, meta: row.meta });
    return { ...row, spaceId, created, systemPromptTurnId: systemPromptRow?.id ?? null };
  }

  async function insertSystemPromptTurn(tx: Transaction, turn: {
    sessionId: string;
    spaceId: string;
    userUuid: string;
    prompt: SystemPrompt;
    at: Date;
    clientMessageId: string | null;
    provenance?: Record<string, unknown>;
  }) {
    const content = systemPromptContent(turn.prompt);
    const { filename } = systemPromptMeta(turn.prompt);
    const [row] = await tx.insert(sessionTurns).values({
      sessionId: turn.sessionId,
      spaceId: turn.spaceId,
      sequence: await nextTurnSequence(tx, turn.sessionId),
      userUuid: turn.userUuid,
      userContent: content,
      intent: "followup",
      meta: {
        ...turn.provenance,
        userId: turn.userUuid,
        filename,
        ...(turn.clientMessageId ? { clientMessageId: systemPromptClientMessageId(turn.clientMessageId) } : {}),
      },
      executionKind: "system_prompt",
      status: "completed",
      completedAt: turn.at,
      durationMs: 0,
    }).returning();
    if (!row) throw new Error("failed to create system prompt turn");
    await withNextSessionMessageSequence(tx, turn.sessionId, (sequence) => tx.transaction((savepoint) => savepoint.insert(sessionMessages).values({
      sessionId: turn.sessionId,
      turnId: row.id,
      role: "system",
      content,
      meta: { turnId: row.id, messageKind: SYSTEM_PROMPT_MESSAGE_KIND, filename, actorUserId: turn.userUuid },
      idempotencyKey: `${SYSTEM_PROMPT_MESSAGE_KIND}:${row.id}`,
      sequence,
      startedAt: turn.at,
      completedAt: turn.at,
    })));
    return row;
  }

  async function persistRecordedMessages(turn: typeof sessionTurns.$inferSelect, kind: RecordedTurn["kind"], userUuid: string) {
    const meta = turn.meta && typeof turn.meta === "object" && !Array.isArray(turn.meta) ? turn.meta as Record<string, unknown> : {};
    const messageId = typeof meta.userMessageId === "string" ? meta.userMessageId : undefined;
    const startedAt = turn.startedAt ?? turn.completedAt ?? new Date();
    const completedAt = turn.completedAt ?? startedAt;
    const insert = (values: Omit<typeof sessionMessages.$inferInsert, "sessionId" | "turnId" | "sequence">) =>
      withNextSessionMessageSequence(input.db, turn.sessionId, (sequence) => input.db.insert(sessionMessages).values({
        ...values,
        sessionId: turn.sessionId,
        turnId: turn.id,
        sequence,
      }).onConflictDoNothing({ target: [sessionMessages.sessionId, sessionMessages.idempotencyKey] }).returning({ id: sessionMessages.id }));
    let [message] = await insert({
      ...(messageId ? { id: messageId } : {}),
      role: "user",
      content: turn.userContent,
      text: turn.userText,
      meta: { turnId: turn.id, messageId, clientMessageId: meta.clientMessageId, messageKind: "user", actorUserId: userUuid },
      idempotencyKey: `${kind}:${turn.id}`,
      startedAt,
      completedAt: startedAt,
    });
    if (turn.assistantContent?.length) {
      [message] = await insert({
        role: "assistant",
        content: turn.assistantContent,
        text: turn.assistantText,
        provider: turn.provider,
        model: turn.model,
        stopReason: "stop",
        meta: { turnId: turn.id, messageKind: "assistant_final" },
        idempotencyKey: `${kind}:${turn.id}:assistant`,
        startedAt,
        completedAt,
      });
    }
    if (message) await input.db.update(spaceSessions).set({ lastMessageId: message.id }).where(eq(spaceSessions.id, turn.sessionId));
  }

  const createSessionTurn = (turnInput: Omit<Parameters<typeof writeTurn>[0], "recorded">) => writeTurn(turnInput);

  function recordNote(noteInput: {
    sessionId: string;
    userUuid: string;
    content: ContentBlock[];
    clientMessageId: string;
    meta?: Record<string, unknown>;
  }) {
    return writeTurn({
      sessionId: noteInput.sessionId,
      userUuid: noteInput.userUuid,
      userContent: noteInput.content,
      intent: "followup",
      meta: { ...noteInput.meta, initiator: readTurnInitiator(noteInput.meta), clientMessageId: noteInput.clientMessageId, userMessageId: randomUUID() },
      recorded: { kind: "note", clientMessageId: noteInput.clientMessageId },
    });
  }

  function recordVoiceTurn(voiceInput: {
    sessionId: string;
    userUuid: string;
    clientMessageId: string;
    userText: string;
    assistantText: string;
    interrupted: boolean;
    startedAt: Date;
    provider: string;
    model: string;
    attribution?: UsageAttribution | null;
    oauthClientId?: string | null;
  }) {
    const oauthClientId = typeof voiceInput.oauthClientId === "string" && voiceInput.oauthClientId.trim()
      ? voiceInput.oauthClientId.trim()
      : null;
    return writeTurn({
      sessionId: voiceInput.sessionId,
      userUuid: voiceInput.userUuid,
      userContent: [{ type: "text", text: voiceInput.userText }],
      intent: "followup",
      meta: {
        initiator: "human",
        clientMessageId: voiceInput.clientMessageId,
        userMessageId: randomUUID(),
        provider: voiceInput.provider,
        model: voiceInput.model,
        ...(voiceInput.attribution ? { attribution: voiceInput.attribution } : {}),
        ...(oauthClientId ? { oauthClientId } : {}),
      },
      recorded: {
        kind: "voice",
        clientMessageId: voiceInput.clientMessageId,
        reply: {
          content: voiceInput.assistantText ? [{ type: "text", text: voiceInput.assistantText }] : [],
          text: voiceInput.assistantText,
          interrupted: voiceInput.interrupted,
          startedAt: voiceInput.startedAt,
        },
      },
    });
  }

  async function failSessionTurn(turnInput: { sessionId: string; turnId: string; errorMessage: string }) {
    const [session] = await input.db.select({ spaceId: spaceSessions.spaceId })
      .from(spaceSessions)
      .where(eq(spaceSessions.id, turnInput.sessionId))
      .limit(1);
    if (!session) return null;
    const [row] = await input.db.update(sessionTurns).set({
      status: "failed",
      errorMessage: turnInput.errorMessage,
      summary: { finishReason: "failed", text: turnInput.errorMessage },
      completedAt: new Date(),
      updatedAt: new Date(),
    }).where(and(
      eq(sessionTurns.id, turnInput.turnId),
      eq(sessionTurns.sessionId, turnInput.sessionId),
      inArray(sessionTurns.status, ["queued", "running", "abort_requested"]),
    )).returning();
    if (row) {
      await Promise.resolve(input.onSessionTurnUpdated?.({ spaceId: session.spaceId, turn: toSessionTurnRecord(row) }))
        .catch((error) => logger.warn("[Session] failed to publish updated turn", error));
      await Promise.resolve(input.onSessionTurnSettled?.(row)).catch((error) => logger.warn("[Session] failed to settle turn", error));
    }
    return row ?? null;
  }

  async function enqueueSpacePrompt(promptInput: {
    spaceId: string;
    sessionId: string;
    turnId: string;
    userMessageId: string;
    content: ContentBlock[];
    meta: Record<string, unknown>;
  }) {
    const actorUserId = typeof promptInput.meta.userId === "string" && promptInput.meta.userId.trim() ? promptInput.meta.userId.trim() : null;
    const dispatchIntent = promptInput.meta.dispatchIntent === "steer" ? "steer" : "followup";
    const [activeTurn] = await input.db.select({ id: sessionTurns.id, meta: sessionTurns.meta })
      .from(sessionTurns)
      .where(and(eq(sessionTurns.sessionId, promptInput.sessionId), eq(sessionTurns.executionKind, "agent"), inArray(sessionTurns.status, ["running", "abort_requested"])))
      .orderBy(desc(sessionTurns.sequence))
      .limit(1);

    if (dispatchIntent === "followup" && activeTurn && activeTurn.id !== promptInput.turnId) {
      return;
    }

    if (dispatchIntent === "steer" && activeTurn && activeTurn.id !== promptInput.turnId) {
      const [updatedActiveTurn] = steerStopsTurnAtOnce(activeTurn.meta)
        ? await input.db.update(sessionTurns).set({
          status: "abort_requested",
          meta: sql`coalesce(${sessionTurns.meta}, '{}'::jsonb) || ${JSON.stringify({ abortRequestedAt: new Date().toISOString(), continuedByTurnId: promptInput.turnId })}::jsonb`,
          updatedAt: new Date(),
        }).where(and(eq(sessionTurns.id, activeTurn.id), eq(sessionTurns.sessionId, promptInput.sessionId), eq(sessionTurns.executionKind, "agent"), inArray(sessionTurns.status, ["running", "abort_requested"]))).returning()
        : [];
      if (updatedActiveTurn) {
        await Promise.resolve(input.onSessionTurnUpdated?.({
          spaceId: promptInput.spaceId,
          turn: toSessionTurnRecord(updatedActiveTurn),
        })).catch((error) => logger.warn("[Session] failed to publish abort-requested turn", error));
      }
      await requestAgentTurnAbort(input.redis, {
        spaceId: promptInput.spaceId,
        sessionId: promptInput.sessionId,
        turnId: activeTurn.id,
        reason: "interrupt",
        continuedByTurnId: promptInput.turnId,
        actorUserId,
      }).catch((error) => logger.warn(`[AgentTurn] failed to publish abort for turn=${activeTurn.id}:`, error));
    }

    const metaContext = promptInput.meta.context && typeof promptInput.meta.context === "object" && !Array.isArray(promptInput.meta.context)
      ? promptInput.meta.context as Record<string, unknown>
      : null;
    const requestId = typeof promptInput.meta.requestId === "string" && promptInput.meta.requestId.trim()
      ? promptInput.meta.requestId.trim()
      : typeof metaContext?.requestId === "string" && metaContext.requestId.trim()
        ? metaContext.requestId.trim()
        : getRequestId();
    await input.agentTurnQueue.enqueue({
      spaceId: promptInput.spaceId,
      sessionId: promptInput.sessionId,
      reason: dispatchIntent === "steer" ? "steer" : "prompt",
      requestId: requestId ?? null,
      trace: injectTrace(),
    });
  }

  async function submitPrompt(
    promptInput: SubmitSessionPromptInput,
    hooks: SubmitSessionPromptHooks = {},
    options: SubmitSessionPromptOptions = {},
  ) {
    return submitSessionPrompt({
      resolveOrigin: (source, kind) => resolveSessionTurnOrigin(input.db, source, kind),
      randomUUID,
      expandPromptTemplate: ({ text, userId, spaceId, sessionId }) => input.promptTemplateService.expand(text, { userId, spaceId, sessionId }),
      expandSkillCommand: skillService
        ? ({ text, userId, spaceId, harness }) => skillService.expand(text, { userId, spaceId, harness })
        : undefined,
      createSessionTurn,
      enqueueSpacePrompt,
      failSessionTurn,
      validateLocalHarness: input.validateLocalHarness,
      resolvePromptModelCredential: input.resolvePromptModelCredential,
      readSessionContinuation: (sessionId, harness, mode) => readSessionContinuation(input.db, sessionId, harness, mode),
      billingUsageGate: input.billingUsageGate,
      promptHooks: input.promptHooks ?? undefined,
      holdPrompt: input.holdPrompt,
    }, promptInput, hooks, options);
  }

  async function expandSessionPromptContent(promptInput: {
    content: ContentBlock[];
    userId: string;
    spaceId: string;
    sessionId?: string | null;
    harness?: PromptHarness | null;
    sandboxSemantics?: boolean;
  }) {
    return expandPromptContent({
      expandPromptTemplate: ({ text, userId, spaceId, sessionId }) => input.promptTemplateService.expand(text, { userId, spaceId, sessionId }),
      expandSkillCommand: skillService
        ? ({ text, userId, spaceId, harness }) => skillService.expand(text, { userId, spaceId, harness })
        : undefined,
    }, promptInput);
  }

  return {
    registerCronjobSession,
    recordNote,
    recordVoiceTurn,
    submitPrompt,
    expandPromptContent: expandSessionPromptContent,
  };
}
