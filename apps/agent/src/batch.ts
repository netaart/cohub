import { and, asc, eq, inArray, sql } from "drizzle-orm";
import { sessionAsks, sessionTurns, spaces } from "@cohub/db";
import { cancelTurnAsks, toAsk } from "@cohub/core/asks";
import type { ContentBlock } from "@cohub/protocol/core";
import { publishSessionAwaitingInput } from "./awaiting-input.js";
import { db } from "./db.js";
import { env } from "./env.js";
import type { AgentTurnJobData } from "./queue.js";
import { HOME_SPACE_SLUG, resolveHarness, RUNTIME_MAX_BATCH_MESSAGES } from "@cohub/protocol";
import { readSessionTurnReply, readTurnSuspension } from "@cohub/protocol/model";
import type { SettledTurn } from "@cohub/infra/session-turn-settled";
import { limitBatchSize, limitBatchToCommands, limitBatchToExecutionSettings, limitBatchToFollowupDelivery } from "./runtime/batch-limit.js";
import { readMessageQueueConfig } from "./runtime/message-queue-config.js";
import { onTurnSettled } from "./turn-settled.js";
import type { TurnResume } from "./turn-resume.js";

type TurnRow = {
  id: string;
  sessionId: string;
  userUuid: string | null;
  sequence: number;
  status: string;
  intent: string;
  userContent: ContentBlock[];
  userText: string | null;
  meta: unknown;
  updatedAt: Date | null;
};

type ExecutionBatchMeta = {
  ownerTurnId: string;
  turnIds: string[];
  mergedTurnIds: string[];
  userMessageIds: string[];
  anchorUserMessageId: string | null;
  replies?: true;
};

export type ClaimedTurnBatch = {
  ownerTurn: TurnRow;
  turns: TurnRow[];
  mergedTurns: TurnRow[];
  executionBatch: ExecutionBatchMeta;
};

export type ClaimResult =
  | { kind: "claimed"; batch: ClaimedTurnBatch; resume?: TurnResume }
  | { kind: "busy"; activeTurnId: string; activeUpdatedAt: Date | null; activeStatus: string }
  | { kind: "noop" };

const STALE_ACTIVE_TURN_MS = env.AGENT_STALE_ACTIVE_TURN_MS;

type Transaction = Parameters<Parameters<typeof db.transaction>[0]>[0];

function asRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : {};
}

function asDate(value: unknown): Date | null {
  if (value instanceof Date) return value;
  if (typeof value === "string" || typeof value === "number") {
    const date = new Date(value);
    return Number.isNaN(date.getTime()) ? null : date;
  }
  return null;
}

function normalizeTurn(row: Record<string, unknown>): TurnRow {
  return {
    id: String(row.id),
    sessionId: String(row.session_id),
    userUuid: typeof row.user_uuid === "string" ? row.user_uuid : null,
    sequence: Number(row.sequence),
    status: String(row.status),
    intent: String(row.intent ?? "steer"),
    userContent: row.user_content as ContentBlock[],
    userText: typeof row.user_text === "string" ? row.user_text : null,
    meta: row.meta ?? null,
    updatedAt: asDate(row.updated_at),
  };
}

const getMetaString = (turn: TurnRow, key: string): string | null => {
  const value = asRecord(turn.meta)[key];
  return typeof value === "string" && value.trim() ? value.trim() : null;
};

function getUserMessageId(turn: TurnRow): string {
  return getMetaString(turn, "userMessageId") ?? getMetaString(turn, "messageId") ?? turn.id;
}

function isStaleActiveTurn(turn: TurnRow) {
  const updatedAt = turn.updatedAt?.getTime();
  return updatedAt != null && Number.isFinite(updatedAt) && Date.now() - updatedAt > STALE_ACTIVE_TURN_MS;
}

async function markStaleTurnInterrupted(tx: Transaction, turn: TurnRow) {
  const rows = await tx.execute(sql`
    update v2.session_turns
    set status = 'interrupted',
        stop_reason = 'stale_active_recovered',
        summary = ${JSON.stringify({ finishReason: "interrupted", reason: "stale_active_recovered" })}::jsonb,
        meta = coalesce(meta, '{}'::jsonb) || ${JSON.stringify({ staleActiveRecoveredAt: new Date().toISOString(), previousStatus: turn.status })}::jsonb,
        completed_at = now(),
        updated_at = now()
    where id = ${turn.id} and status in ('running', 'abort_requested')
    returning id, status, meta
  `);
  return rows[0] as SettledTurn | undefined;
}

function createExecutionBatch(queued: TurnRow[]): ExecutionBatchMeta {
  const userMessageIds = queued.map(getUserMessageId).filter((value): value is string => Boolean(value));
  const owner = queued.at(-1);
  if (!owner) throw new Error("queued turns are required");
  return {
    ownerTurnId: owner.id,
    turnIds: queued.map((turn) => turn.id),
    mergedTurnIds: queued.slice(0, -1).map((turn) => turn.id),
    userMessageIds,
    anchorUserMessageId: userMessageIds.at(-1) ?? null,
    ...(queued.some((turn) => readSessionTurnReply(turn.meta)) ? { replies: true as const } : {}),
  };
}

async function claimQueuedTurns(tx: Transaction, queued: TurnRow[]): Promise<ClaimedTurnBatch | null> {
  const owner = queued.at(-1);
  if (!owner) throw new Error("queued turns are required");
  const merged = queued.slice(0, -1);
  const executionBatch = createExecutionBatch(queued);

  const ownerMeta = { ...asRecord(owner.meta), executionBatch, metrics: { ...asRecord(asRecord(owner.meta).metrics), version: 1, executionStartedAt: Date.now() } };
  const updatedRows = await tx.execute(sql`
    update v2.session_turns
    set status = 'running',
        started_at = coalesce(started_at, now()),
        updated_at = now(),
        meta = ${JSON.stringify(ownerMeta)}::jsonb
    where id = ${owner.id} and status = 'queued'
    returning id
  `);
  if (updatedRows.length === 0) return null;

  for (const turn of merged) {
    const mergedRows = await tx.execute(sql`
      update v2.session_turns
      set status = 'merged',
          stop_reason = 'merged',
          summary = ${JSON.stringify({ finishReason: "merged", reason: "merge", mergedIntoTurnId: owner.id })}::jsonb,
          meta = coalesce(meta, '{}'::jsonb) || ${JSON.stringify({ mergedIntoTurnId: owner.id, mergedAt: new Date().toISOString() })}::jsonb,
          completed_at = now(),
          updated_at = now()
      where id = ${turn.id} and status = 'queued'
      returning id
    `);
    if (mergedRows.length === 0) throw new Error(`failed to merge queued turn ${turn.id}`);
  }

  const updatedOwner = { ...owner, status: "running", meta: ownerMeta, updatedAt: new Date() };
  return {
    ownerTurn: updatedOwner,
    turns: [...merged, updatedOwner],
    mergedTurns: merged,
    executionBatch,
  };
}

function limitQueuedBatch(turns: TurnRow[]): TurnRow[] {
  if (turns.length <= 1) return turns;
  const compatible = limitBatchToCommands(limitBatchToExecutionSettings(turns));
  return limitBatchSize(compatible, (turn) => Buffer.byteLength(JSON.stringify(turn.userContent ?? []), "utf8"));
}

const TURN_COLUMNS = sql`id, session_id, user_uuid, sequence, status, intent, user_content, user_text, meta, updated_at`;

async function firstQueuedSteer(tx: Transaction, sessionId: string) {
  const [row] = await tx.execute(sql`
    select id from v2.session_turns
    where session_id = ${sessionId} and execution_kind = 'agent' and status = 'queued' and intent = 'steer'
    order by sequence asc limit 1
  `);
  return row ? String((row as Record<string, unknown>).id) : null;
}

async function claimSuspendedTurn(tx: Transaction, turn: TurnRow): Promise<ClaimResult> {
  const suspension = readTurnSuspension(turn.meta);
  if (!suspension) throw new Error(`Suspended turn ${turn.id} has no suspension record`);
  const [row] = await tx.select().from(sessionAsks).where(eq(sessionAsks.id, suspension.askId)).limit(1).for("update");
  let ask: TurnResume["ask"] = row ? toAsk(row, null) : { status: "cancelled", cancelReason: "dismissed", questions: {}, answers: null, subject: null, title: "" };
  let steeredByTurnId: string | null = null;
  if (asRecord(asRecord(turn.meta).suspension).stopRequested === true) {
    await cancelTurnAsks(tx, { turnId: turn.id, reason: "stopped", by: null });
    ask = { ...ask, status: "cancelled", cancelReason: "stopped" };
  } else if (ask.status === "pending") {
    steeredByTurnId = await firstQueuedSteer(tx, turn.sessionId);
    if (!steeredByTurnId) return { kind: "noop" };
    await cancelTurnAsks(tx, { turnId: turn.id, reason: "steered", by: null });
    ask = { ...ask, status: "cancelled", cancelReason: "steered" };
  } else if (ask.status === "cancelled" && ask.cancelReason === "steered") {
    steeredByTurnId = await firstQueuedSteer(tx, turn.sessionId);
  }
  const rows = await tx.execute(sql`
    update v2.session_turns
    set status = 'running',
        updated_at = now(),
        meta = (meta - 'suspension') || jsonb_build_object('pausedMs', coalesce((meta->>'pausedMs')::bigint, 0)
          + greatest(0, floor(extract(epoch from (now() - ${suspension.suspendedAt}::timestamptz)) * 1000))::bigint)
    where id = ${turn.id} and status = 'suspended'
    returning ${TURN_COLUMNS}
  `);
  const resumed = rows[0] ? normalizeTurn(rows[0] as Record<string, unknown>) : null;
  if (!resumed) return { kind: "noop" };
  return { kind: "claimed", batch: await loadClaimedTurnBatch(resumed, tx), resume: { suspension, ask, steeredByTurnId } };
}

async function resolveQueueConfig(tx: Transaction, userUuid: string | null) {
  if (!userUuid) return null;
  const [home] = await tx.select({ id: spaces.id }).from(spaces)
    .where(and(eq(spaces.userUuid, userUuid), eq(spaces.slug, HOME_SPACE_SLUG)))
    .limit(1);
  return home ? readMessageQueueConfig(home.id) : null;
}

export async function claimNextTurnBatch(input: Pick<AgentTurnJobData, "sessionId">): Promise<ClaimResult> {
  let recovered: SettledTurn | undefined;
  let closedAsks = false;
  const claim = await db.transaction(async (tx) => {
    await tx.execute(sql`select id from v2.space_sessions where id = ${input.sessionId} for update`);

    const activeRows = await tx.execute(sql`
      select id, session_id, user_uuid, sequence, status, intent, user_content, user_text, meta, updated_at
      from v2.session_turns
      where session_id = ${input.sessionId} and execution_kind = 'agent' and status in ('running', 'abort_requested')
      order by sequence asc
      limit 1
    `);
    const active = activeRows[0] ? normalizeTurn(activeRows[0] as Record<string, unknown>) : null;
    if (active) {
      if (resolveHarness(active.meta) === "cohub" && isStaleActiveTurn(active)) {
        recovered = await markStaleTurnInterrupted(tx, active);
        if (recovered) closedAsks = (await cancelTurnAsks(tx, { turnId: recovered.id, reason: "stopped", by: null })).length > 0;
      } else {
        return { kind: "busy" as const, activeTurnId: active.id, activeUpdatedAt: active.updatedAt, activeStatus: active.status };
      }
    }

    const [suspended] = await tx.execute(sql`
      select ${TURN_COLUMNS} from v2.session_turns
      where session_id = ${input.sessionId} and status = 'suspended'
      limit 1
      for update
    `);
    if (suspended) return claimSuspendedTurn(tx, normalizeTurn(suspended as Record<string, unknown>));

    const blockingRows = await tx.execute(sql`
      select sequence
      from v2.session_turns
      where session_id = ${input.sessionId}
        and execution_kind = 'direct_generation'
        and status not in ('completed', 'failed', 'cancelled', 'interrupted', 'merged')
      order by sequence asc
      limit 1
    `);
    const blockingSequenceValue = (blockingRows[0] as Record<string, unknown> | undefined)?.sequence;
    const parsedBlockingSequence = typeof blockingSequenceValue === "number" ? blockingSequenceValue : typeof blockingSequenceValue === "string" ? Number(blockingSequenceValue) : Number.NaN;
    const blockingSequence = Number.isFinite(parsedBlockingSequence) ? parsedBlockingSequence : null;
    const beforeGeneration = blockingSequence === null ? sql`true` : sql`sequence < ${blockingSequence}`;

    const steerRows = await tx.execute(sql`
      select id, session_id, user_uuid, sequence, status, intent, user_content, user_text, meta, updated_at
      from v2.session_turns
      where session_id = ${input.sessionId} and execution_kind = 'agent' and status = 'queued' and intent = 'steer' and ${beforeGeneration}
      order by sequence asc
    `);
    const steers = steerRows.map((row) => normalizeTurn(row as Record<string, unknown>));
    if (steers.length > 0) {
      const batch = await claimQueuedTurns(tx, limitQueuedBatch(steers));
      return batch ? { kind: "claimed" as const, batch } : { kind: "noop" as const };
    }

    const followupRows = await tx.execute(sql`
      select id, session_id, user_uuid, sequence, status, intent, user_content, user_text, meta, updated_at
      from v2.session_turns
      where session_id = ${input.sessionId} and execution_kind = 'agent' and status = 'queued' and intent = 'followup' and ${beforeGeneration}
      order by sequence asc limit ${RUNTIME_MAX_BATCH_MESSAGES}
    `);
    const followups = followupRows.map((row) => normalizeTurn(row as Record<string, unknown>));
    const first = followups[0];
    if (!first) return { kind: "noop" as const };

    const config = await resolveQueueConfig(tx, first.userUuid);
    const eligible = limitBatchToFollowupDelivery(followups, config);
    const batch = await claimQueuedTurns(tx, limitQueuedBatch(eligible));
    return batch ? { kind: "claimed" as const, batch } : { kind: "noop" as const };
  });
  if (recovered) void onTurnSettled(recovered);
  if (closedAsks) void publishSessionAwaitingInput(input.sessionId);
  return claim;
}

/** Recover the original claim, never collect newer queued follow-ups into a replay. */
export async function loadClaimedTurnBatch(owner: TurnRow, database: Pick<typeof db, "select"> = db): Promise<ClaimedTurnBatch> {
  const recorded = asRecord(asRecord(owner.meta).executionBatch);
  const ids = recorded.turnIds;
  let turns = [owner];
  if (ids !== undefined) {
    if (!Array.isArray(ids) || !ids.length || ids.some((id) => typeof id !== "string")
      || new Set(ids).size !== ids.length || ids.at(-1) !== owner.id || recorded.ownerTurnId !== owner.id) {
      throw new Error("Invalid execution batch");
    }
    if (ids.length > 1) {
      const rows = await database.select().from(sessionTurns)
        .where(and(eq(sessionTurns.sessionId, owner.sessionId), inArray(sessionTurns.id, ids)))
        .orderBy(asc(sessionTurns.sequence));
      if (rows.length !== ids.length || rows.some((row, index) => row.id !== ids[index])
        || rows.slice(0, -1).some((row) => row.status !== "merged" || asRecord(row.meta).mergedIntoTurnId !== owner.id)) {
        throw new Error("Execution batch history mismatch");
      }
      turns = [...rows.slice(0, -1).map((row) => ({ ...row, intent: row.intent ?? "followup" })), owner];
    }
  }
  return { ownerTurn: owner, turns, mergedTurns: turns.slice(0, -1), executionBatch: createExecutionBatch(turns) };
}

export async function hasPendingAgentTurn({ sessionId }: Pick<AgentTurnJobData, "sessionId">) {
  const [turn] = await db.execute(sql`
    select 1 from v2.session_turns
    where session_id = ${sessionId} and execution_kind = 'agent' and status in ('queued', 'running', 'abort_requested')
      and (status <> 'queued' or intent = 'steer' or (intent = 'followup' and not exists (
        select 1 from v2.session_turns where session_id = ${sessionId} and status = 'suspended'
      )))
    union all
    select 1 from v2.session_turns t
    where t.session_id = ${sessionId} and t.execution_kind = 'agent' and t.status = 'suspended'
      and (t.meta #>> '{suspension,stopRequested}' = 'true' or (
        select status from v2.session_asks where id = (t.meta #>> '{suspension,askId}')::uuid
      ) is distinct from 'pending')
    limit 1
  `);
  return Boolean(turn);
}

export async function nextQueuedTurnId(input: Pick<AgentTurnJobData, "sessionId">) {
  const [turn] = await db.execute<{ id: string }>(sql`
    select id
    from v2.session_turns
    where session_id = ${input.sessionId} and execution_kind = 'agent' and status = 'queued' and intent in ('steer', 'followup')
    order by case when intent = 'steer' then 0 else 1 end, updated_at asc, sequence asc
    limit 1
  `);
  return turn?.id;
}

export function resolveBatchAccessMode(batch: { turns: Array<{ meta: unknown }> }): "read_only" | "full_access" {
  return batch.turns.some((turn) => asRecord(turn.meta).accessMode === "read_only") ? "read_only" : "full_access";
}

export function buildUserMessagesForBatch(batch: ClaimedTurnBatch) {
  return batch.turns.map((turn) => {
    const meta = asRecord(turn.meta);
    const userMessageId = getUserMessageId(turn);
    return {
      turnId: turn.id,
      turnSeq: turn.sequence,
      userMessageId,
      content: turn.userContent,
      meta: {
        ...meta,
        userMessageId,
        messageId: typeof meta.messageId === "string" && meta.messageId.trim() ? meta.messageId : userMessageId,
        turnId: typeof meta.turnId === "string" && meta.turnId.trim() ? meta.turnId : turn.id,
      },
    };
  });
}
