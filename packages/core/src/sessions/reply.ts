import { and, eq, inArray, sql } from "drizzle-orm";
import type { PostgresJsDatabase } from "drizzle-orm/postgres-js";
import { sessionTurns, spaceSessions, spaces } from "@cohub/db";
import type { ContentBlock } from "@cohub/protocol/core";
import { normalizeUsageAttribution } from "@cohub/protocol/model-usage";
import {
  failedBeforeRun,
  formatSpaceMention,
  isSessionTurnReplyStatus,
  MAX_REPLY_WAKE_DEPTH,
  readExecutionBatchTurnIds,
  readSessionTurnOrigin,
  readSessionTurnReply,
  readTurnOAuthClientId,
  type SessionTurnOrigin,
  type SessionTurnReply,
  type SessionTurnReplyMode,
  type SessionTurnReplyStatus,
} from "@cohub/protocol/model";
import { hasPermission, type PermissionStore } from "../permissions/index.js";
import type { SessionServices } from "./service.js";
import { PromptBlockedError } from "./prompt.js";

type TurnRow = typeof sessionTurns.$inferSelect;
type Database = PostgresJsDatabase<Record<string, unknown>>;
type PromptPermission = "session.prompt.readonly" | "session.prompt.fullaccess";

export const SESSION_REPLY_SOURCE = "reply";

const record = (value: unknown): Record<string, unknown> =>
  value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : {};

const text = (value: unknown) => typeof value === "string" && value.trim() ? value.trim() : null;

function statusNote(status: SessionTurnReplyStatus, errorMessage: string | null, empty: boolean) {
  if (status === "failed") return errorMessage ? `(The reply failed: ${errorMessage})` : "(The reply failed.)";
  if (status === "interrupted") return "(Stopped before finishing.)";
  if (status === "cancelled") return "(Cancelled before it started.)";
  return empty ? "(The reply has no text.)" : null;
}

export function buildTurnReplyContent(input: { result: TurnRow; spaceId: string; spaceName: string }): ContentBlock[] {
  const { result } = input;
  const status: SessionTurnReplyStatus = isSessionTurnReplyStatus(result.status) ? result.status : "completed";
  const body = (result.assistantContent ?? []).filter((block) =>
    block.type === "image" || (block.type === "text" && block.text.trim().length > 0));
  if (body.length === 0 && text(result.assistantText)) body.push({ type: "text", text: result.assistantText as string });
  const note = statusNote(status, text(result.errorMessage), body.length === 0);
  const mention = formatSpaceMention({ spaceId: input.spaceId, sessionId: result.sessionId, label: input.spaceName });
  return [
    { type: "text", text: `Reply from ${mention}:`, _meta: { reply: "header" } },
    ...body,
    ...(note ? [{ type: "text" as const, text: note, _meta: { reply: "status", status } }] : []),
  ];
}

export type TurnReplyDependencies = {
  db: Database;
  services: Pick<SessionServices, "recordNote" | "submitPrompt">;
  permissions: PermissionStore;
  logger?: Pick<Console, "warn">;
};

type PendingReply = { child: TurnRow; reply: SessionTurnReply; origin: SessionTurnOrigin };

export async function deliverTurnReplies(deps: TurnReplyDependencies, turnId: string) {
  const [found] = await deps.db.select({ turn: sessionTurns, spaceId: spaceSessions.spaceId, spaceName: spaces.name }).from(sessionTurns)
    .innerJoin(spaceSessions, eq(spaceSessions.id, sessionTurns.sessionId))
    .innerJoin(spaces, eq(spaces.id, spaceSessions.spaceId))
    .where(eq(sessionTurns.id, turnId)).limit(1);
  if (!found || !isSessionTurnReplyStatus(found.turn.status)) return [];
  const { turn: result, spaceId } = found;
  const batch = readExecutionBatchTurnIds(result.meta);
  const children = batch.length > 1
    ? await deps.db.select().from(sessionTurns).where(and(eq(sessionTurns.sessionId, result.sessionId), inArray(sessionTurns.id, batch)))
    : [result];
  const pending = children.flatMap((child): PendingReply[] => {
    const reply = readSessionTurnReply(child.meta);
    const origin = readSessionTurnOrigin(child.meta, spaceId);
    return reply && origin && origin.sessionId !== result.sessionId ? [{ child, reply, origin }] : [];
  });
  if (pending.length === 0) return [];

  const content = buildTurnReplyContent({ result, spaceId, spaceName: found.spaceName });
  const delivered: Array<{ turnId: string; mode: SessionTurnReplyMode }> = [];
  for (const item of pending) {
    const mode = await deliverReply(deps, { ...item, spaceId, content });
    if (mode) delivered.push({ turnId: item.child.id, mode });
  }
  return delivered;
}

async function findDelivered(db: Database, sessionId: string, clientMessageId: string) {
  const [turn] = await db.select({ id: sessionTurns.id, executionKind: sessionTurns.executionKind }).from(sessionTurns).where(and(
    eq(sessionTurns.sessionId, sessionId),
    sql`${sessionTurns.meta}->>'clientMessageId' = ${clientMessageId}`,
  )).limit(1);
  return turn ?? null;
}

async function deliverReply(
  deps: TurnReplyDependencies,
  input: PendingReply & { spaceId: string; content: ContentBlock[] },
): Promise<SessionTurnReplyMode | null> {
  const { child, origin } = input;
  if (!child.userUuid) return null;
  const oauthClientId = readTurnOAuthClientId(child.meta);
  const delivery: ResumeSessionInput = {
    spaceId: origin.spaceId,
    sessionId: origin.sessionId,
    userUuid: child.userUuid,
    settingsTurnId: origin.turnId,
    content: input.content,
    clientMessageId: `reply:${child.id}`,
    source: SESSION_REPLY_SOURCE,
    origin: {
      kind: "reply",
      spaceId: input.spaceId,
      sessionId: child.sessionId,
      turnId: child.id,
      ...(oauthClientId ? { oauthClientId } : {}),
      depth: Math.max(0, (origin.depth ?? 1) - 1),
    },
    wake: !failedBeforeRun(child) && input.reply.mode === "prompt" && (origin.depth ?? 1) <= MAX_REPLY_WAKE_DEPTH,
  };
  let resumed = await resumeSession(deps, delivery);
  if (resumed?.mode === "blocked") resumed = await resumeSession(deps, { ...delivery, wake: false });
  if (!resumed) deps.logger?.warn("[SessionReply] sender can no longer write to the caller Session", { turnId: child.id, sessionId: origin.sessionId });
  return resumed && resumed.mode !== "blocked" ? resumed.mode : null;
}

export type ResumeSessionDependencies = Omit<TurnReplyDependencies, "services"> & {
  services: Pick<SessionServices, "recordNote" | "submitPrompt">;
};

export type ResumeSessionInput = {
  spaceId: string;
  sessionId: string;
  userUuid: string;
  settingsTurnId: string | null;
  content: ContentBlock[];
  clientMessageId: string;
  source: string;
  origin?: SessionTurnOrigin | null;
  meta?: Record<string, unknown>;
  askId?: string;
  wake: boolean;
};

export type ResumeSessionResult =
  | { mode: "prompt" | "note"; turnId: string }
  | { mode: "blocked"; reason: string };

export async function resumeSession(deps: ResumeSessionDependencies, input: ResumeSessionInput): Promise<ResumeSessionResult | null> {
  const can = (permission: PromptPermission) => hasPermission({
    store: deps.permissions,
    user: { uuid: input.userUuid },
    permission,
    context: { spaceId: input.spaceId, sessionId: input.sessionId },
  });
  const existing = await findDelivered(deps.db, input.sessionId, input.clientMessageId);
  if (existing) return { mode: existing.executionKind === "note" ? "note" : "prompt", turnId: existing.id };

  if (input.wake) {
    const woken = await wake(deps, input, can);
    if (woken) return woken;
  }
  if (!(await can("session.prompt.readonly"))) return null;
  const note = await deps.services.recordNote({
    sessionId: input.sessionId,
    userUuid: input.userUuid,
    content: input.content,
    clientMessageId: input.clientMessageId,
    meta: { ...input.meta, source: input.source, ...(input.origin ? { origin: input.origin } : {}), ...(input.askId ? { askId: input.askId } : {}) },
  });
  return { mode: "note", turnId: note.id };
}

async function wake(
  deps: ResumeSessionDependencies,
  input: ResumeSessionInput,
  can: (permission: PromptPermission) => Promise<boolean>,
): Promise<ResumeSessionResult | null> {
  const [settings] = input.settingsTurnId
    ? await deps.db.select({ meta: sessionTurns.meta }).from(sessionTurns)
      .where(and(eq(sessionTurns.id, input.settingsTurnId), eq(sessionTurns.sessionId, input.sessionId))).limit(1)
    : [];
  const meta = record(settings?.meta);
  // App-delegated authority is scoped to the original request; never reuse it for a new run.
  if ((input.settingsTurnId && !settings) || record(meta.context).auth) return null;
  const accessMode = meta.accessMode === "read_only" ? "read_only" : "full_access";
  if (!(await can(accessMode === "read_only" ? "session.prompt.readonly" : "session.prompt.fullaccess"))) return null;

  try {
    const { turnId } = await deps.services.submitPrompt({
      spaceId: input.spaceId,
      sessionId: input.sessionId,
      userId: input.userUuid,
      clientMessageId: input.clientMessageId,
      content: input.content,
      source: input.source,
      origin: input.origin ?? null,
      accessMode,
      intent: "followup",
      handedBack: true,
      attribution: normalizeUsageAttribution(meta.attribution),
      ...(input.askId ? { askId: input.askId } : {}),
    });
    return { mode: "prompt", turnId };
  } catch (error) {
    if (error instanceof PromptBlockedError) return { mode: "blocked", reason: error.reason };
    deps.logger?.warn("[SessionResume] could not wake the agent", { sessionId: input.sessionId, error });
    const delivered = await findDelivered(deps.db, input.sessionId, input.clientMessageId);
    return delivered ? { mode: "prompt", turnId: delivered.id } : null;
  }
}
