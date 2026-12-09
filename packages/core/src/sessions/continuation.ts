import { sessionTurnSegments, sessionTurns } from "@cohub/db";
import { isApprovalMode, isLocalHarness, resolveHarness, type ApprovalMode, type HarnessKind } from "@cohub/protocol/runtime";
import type { PromptMode } from "@cohub/protocol/model";
import { and, desc, eq, gte, lte, ne, sql, type SQL } from "drizzle-orm";
import type { PostgresJsDatabase } from "drizzle-orm/postgres-js";

export type TurnRequest = {
  harness: HarnessKind;
  model: string | null;
  provider: string | null;
  thinkingLevel: string | null;
  serviceTier: string | null;
  approvalMode: ApprovalMode | null;
};

type Database = Pick<PostgresJsDatabase<Record<string, unknown>>, "select">;
type TurnRange = { sourceSessionId: string; fromSequence: number; toSequence: number | null };
type TurnRow = Awaited<ReturnType<typeof findNewestTurns>>[number];

const RECENT_TURNS = 20;

const metaText = (key: string) => sql<string | null>`${sessionTurns.meta}->>${sql.raw(`'${key}'`)}`;

const columns = {
  provider: sessionTurns.provider,
  model: sessionTurns.model,
  harness: metaText("harness"),
  mode: metaText("mode"),
  requestedModel: metaText("model"),
  requestedProvider: metaText("provider"),
  thinkingLevel: metaText("requestedThinkingLevel"),
  serviceTier: metaText("requestedServiceTier"),
  approvalMode: metaText("approvalMode"),
  hookRequested: sql<{ model?: string | null; provider?: string | null; thinkingLevel?: string | null } | null>`${sessionTurns.meta}->'hooks'->'requested'`,
};

const onHarness = (harness: HarnessKind) => sql`coalesce(${metaText("harness")}, 'cohub') = ${harness}`;
const hasCloudModel = sql`${sessionTurns.model} is not null`;
const isChat = sql`coalesce(${metaText("mode")}, '') = 'chat'`;

export async function readSessionContinuation(db: Database, sessionId: string, harness: HarnessKind | null, mode: PromptMode = "agent"): Promise<TurnRequest | null> {
  const segments = await db.select({
    sourceSessionId: sessionTurnSegments.sourceSessionId,
    fromSequence: sessionTurnSegments.fromSequence,
    toSequence: sessionTurnSegments.toSequence,
  }).from(sessionTurnSegments).where(eq(sessionTurnSegments.sessionId, sessionId)).orderBy(desc(sessionTurnSegments.ordinal));
  const ranges = segments.length ? segments : [{ sourceSessionId: sessionId, fromSequence: 1, toSequence: null }];

  const recent = await findNewestTurns(db, ranges, RECENT_TURNS);
  const harnessSource = recent.find((row) => row.mode !== "chat")
    ?? (recent.length < RECENT_TURNS ? undefined : (await findNewestTurns(db, ranges, 1, sql`not ${isChat}`))[0])
    ?? recent[0];
  const target = harness ?? (harnessSource ? resolveHarness(harnessSource) : null);
  if (!target) return null;
  const local = isLocalHarness(target);
  const onTarget = (row: TurnRow) => resolveHarness(row) === target;
  const usable = (row: TurnRow) => onTarget(row) && Boolean(local || row.model);
  const sameMode = (row: TurnRow) => (row.mode === "chat") === (mode === "chat");
  const full = recent.length >= RECENT_TURNS;
  const onSource = local ? onHarness(target) : and(onHarness("cohub"), hasCloudModel);
  const source = recent.find((row) => usable(row) && sameMode(row))
    ?? (full ? (await findNewestTurns(db, ranges, 1, and(onSource, mode === "chat" ? isChat : sql`not ${isChat}`)))[0] : undefined)
    ?? recent.find(usable)
    ?? (full ? (await findNewestTurns(db, ranges, 1, onSource))[0] : undefined);
  const request = toRequest(target, source);
  if (local && !request.approvalMode) {
    const chosen = recent.find((row) => onTarget(row) && isApprovalMode(row.approvalMode))?.approvalMode;
    request.approvalMode = isApprovalMode(chosen) ? chosen : null;
  }
  return request;
}

async function findNewestTurns(db: Database, ranges: TurnRange[], limit: number, where?: SQL) {
  const rows = [];
  for (const range of ranges) {
    if (rows.length >= limit) break;
    rows.push(...await db.select(columns).from(sessionTurns).where(and(
      eq(sessionTurns.sessionId, range.sourceSessionId),
      gte(sessionTurns.sequence, range.fromSequence),
      range.toSequence == null ? undefined : lte(sessionTurns.sequence, range.toSequence),
      eq(sessionTurns.executionKind, "agent"),
      ne(sessionTurns.status, "cancelled"),
      sql`${sessionTurns.intent} <> 'compact'`,
      where,
    )).orderBy(desc(sessionTurns.sequence)).limit(limit - rows.length));
  }
  return rows;
}

function toRequest(harness: HarnessKind, found: TurnRow | undefined): TurnRequest {
  const request: TurnRequest = { harness, model: null, provider: null, thinkingLevel: null, serviceTier: null, approvalMode: null };
  if (!found) return request;
  // A prompt hook's model or thinking switch applies to its own Turn; the next Turn continues the user's choice.
  const hooked = found.hookRequested;
  const row = hooked ? {
    ...found,
    provider: hooked.provider ?? null,
    model: hooked.model ?? null,
    requestedProvider: hooked.provider ?? null,
    requestedModel: hooked.model ?? null,
    thinkingLevel: hooked.thinkingLevel ?? null,
  } : found;
  if (!isLocalHarness(harness)) {
    return row.provider && row.model ? { ...request, provider: row.provider, model: row.model } : request;
  }
  return {
    harness,
    model: row.requestedModel,
    provider: row.requestedProvider,
    thinkingLevel: row.thinkingLevel,
    serviceTier: row.serviceTier,
    approvalMode: isApprovalMode(row.approvalMode) ? row.approvalMode : null,
  };
}
