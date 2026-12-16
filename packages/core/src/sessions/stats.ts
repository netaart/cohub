import { and, asc, eq, gte, inArray, lte, or, sql } from "drizzle-orm";
import type { PostgresJsDatabase } from "drizzle-orm/postgres-js";
import { sessionTurnSegments, sessionTurns, spaceSessions, taskRuns } from "@cohub/db";
import { addGenerationReceipts, emptyExecutionStats, isSettledStatsTurn, mergeExecutionStats, metricsRecord, readSessionStats, readStatsUsage, readTurnMetrics, readTurnStats, sumStatsUsage, TURN_STATS_VERSION, type ExecutionStats, type SessionStats, type TurnStatsRecord } from "@cohub/protocol/model";
import type { Usage } from "@cohub/protocol/core";
import { SPACE_HOOK_TASK_TYPE } from "@cohub/protocol";
import { GENERATION_TASK_TYPE, TURN_SPEECH_TASK_TYPE } from "@cohub/protocol/generation";
import { generationTurnTaskIds } from "./generation-turn.js";

type Database = PostgresJsDatabase<Record<string, unknown>>;
type Transaction = Parameters<Parameters<Database["transaction"]>[0]>[0];

const WRITE_CHUNK = 500;

/** Rebuildable projection from per-Turn `stats`, re-derived when missing, outdated, or at/after `fromSequence`. */
export async function refreshSessionStats(db: Database, sessionId: string, fromSequence?: number) {
  return db.transaction(async (tx) => {
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${`session-stats:${sessionId}`}))`);
    const [session] = await tx.select().from(spaceSessions).where(eq(spaceSessions.id, sessionId));
    if (!session) return null;
    const segments = await tx.select().from(sessionTurnSegments).where(eq(sessionTurnSegments.sessionId, sessionId));
    const visible = segments.length ? or(...segments.map((segment) => and(
      eq(sessionTurns.sessionId, segment.sourceSessionId),
      gte(sessionTurns.sequence, segment.fromSequence),
      segment.toSequence == null ? undefined : lte(sessionTurns.sequence, segment.toSequence),
    ))) : eq(sessionTurns.sessionId, sessionId);
    const sourceSessionIds = [...new Set([sessionId, ...segments.map((segment) => segment.sourceSessionId)])];
    const turns = await tx.select({
      id: sessionTurns.id, sessionId: sessionTurns.sessionId, sequence: sessionTurns.sequence,
      status: sessionTurns.status, stats: sessionTurns.stats,
      generationTasks: sql<unknown>`case when ${sessionTurns.executionKind} = 'direct_generation' then jsonb_build_object('generationTaskId', ${sessionTurns.meta}->'generationTaskId', 'generationTaskIds', ${sessionTurns.meta}->'generationTaskIds') end`,
      receiptTaskIds: sql<string[] | null>`case when jsonb_typeof(${sessionTurns.meta}->'metrics'->'generations') = 'object' then array(select jsonb_object_keys(${sessionTurns.meta}->'metrics'->'generations')) end`,
    }).from(sessionTurns).where(visible);
    const settled = turns.filter(isSettledStatsTurn);
    const stale = settled.filter((turn) => turn.stats?.version !== TURN_STATS_VERSION
      || (fromSequence != null && turn.sessionId === sessionId && turn.sequence >= fromSequence)
      || (!!turn.stats?.stats.turns && turn.generationTasks == null && (turn.receiptTaskIds?.length ?? 0) !== turn.stats.stats.generations));
    const { derived, receipts: derivedReceipts } = await deriveTurnStats(tx, stale.map((turn) => turn.id).sort());

    const stats: SessionStats = { version: 1, revision: (readSessionStats(session.meta)?.revision ?? 0) + 1, updatedAt: new Date().toISOString(), own: emptyExecutionStats(), inherited: emptyExecutionStats(), auxiliaryUsage: null };
    // Count each task once: from its direct-generation Turn, from the counted Turn holding its receipt, or else itself.
    const representedTasks = new Set(turns.flatMap((turn) => generationTurnTaskIds(turn.generationTasks)));
    const directTasks = new Set<string>();
    for (const turn of settled) {
      const own = derived.get(turn.id) ?? turn.stats?.stats;
      if (!own) continue;
      const key = turn.sessionId === sessionId ? "own" : "inherited";
      stats[key] = mergeExecutionStats(stats[key], own);
      if (own.generations) for (const id of generationTurnTaskIds(turn.generationTasks)) directTasks.add(id);
      const receipts = turn.generationTasks == null ? derivedReceipts.get(turn.id) ?? turn.receiptTaskIds ?? [] : [];
      if (receipts.length && own.generations === receipts.length) for (const id of receipts) representedTasks.add(id);
    }
    const generations = await tx.select({ id: taskRuns.id, sessionId: taskRuns.sessionId, status: taskRuns.status,
      cost: sql<unknown>`${taskRuns.result}->'cost'`,
    }).from(taskRuns).leftJoin(sessionTurns, and(
      eq(taskRuns.turnId, sessionTurns.id), eq(taskRuns.sessionId, sessionTurns.sessionId),
      inArray(sessionTurns.sessionId, sourceSessionIds),
    )).where(and(
      inArray(taskRuns.sessionId, sourceSessionIds),
      inArray(taskRuns.taskType, [GENERATION_TASK_TYPE, TURN_SPEECH_TASK_TYPE]), inArray(taskRuns.status, ["completed", "failed"]),
      or(eq(taskRuns.sessionId, sessionId), visible),
    ));
    for (const task of generations) {
      const key = task.sessionId === sessionId ? "own" : "inherited";
      if (directTasks.has(task.id) && task.status === "failed") stats[key].generationFailures += 1;
      if (representedTasks.has(task.id)) continue;
      const contribution = emptyExecutionStats();
      addGenerationReceipts(contribution, [{ status: task.status === "completed" ? "completed" : "failed", costUsd: typeof task.cost === "number" && task.cost >= 0 ? task.cost : undefined }]);
      stats[key] = mergeExecutionStats(stats[key], contribution);
    }
    const blockedPrompts = await tx.select({ result: taskRuns.result }).from(taskRuns).where(and(
      eq(taskRuns.sessionId, sessionId), eq(taskRuns.taskType, SPACE_HOOK_TASK_TYPE),
      sql`${taskRuns.result}->'blocked' is not null and jsonb_typeof(${taskRuns.result}->'blocked') = 'object'`,
    ));
    for (const { result } of blockedPrompts) {
      const record = metricsRecord(result);
      const hooks = Array.isArray(record.hooks) ? record.hooks.map(metricsRecord) : [];
      stats.own.hookBlocks += 1;
      stats.own.hookRuns += hooks.length;
      stats.own.hookFailures += hooks.filter((hook) => hook.status === "failed").length;
      if (typeof record.durationMs === "number") stats.own.hookMs = (stats.own.hookMs ?? 0) + record.durationMs;
    }
    const meta = metricsRecord(session.meta);
    const title = metricsRecord(meta.title);
    const ownTitle = !meta.fork || (typeof title.generatedAt === "string" && session.createdAt && Date.parse(title.generatedAt) >= session.createdAt.getTime());
    const titleUsage = ownTitle ? metricsRecord(title.usage) : {};
    // Legacy title tasks already retain these usages; do not count them as replies.
    for (const value of Object.values(titleUsage)) {
      stats.auxiliaryUsage = sumStatsUsage(stats.auxiliaryUsage, readStatsUsage(value));
    }
    const [updated] = await tx.update(spaceSessions).set({
      meta: sql`coalesce(${spaceSessions.meta}, '{}'::jsonb) || jsonb_build_object('stats', ${JSON.stringify(stats)}::jsonb)`,
    }).where(eq(spaceSessions.id, sessionId)).returning();
    return updated ? { session: updated, stats } : null;
  });
}

async function deriveTurnStats(tx: Transaction, turnIds: string[]) {
  const derived = new Map<string, ExecutionStats>();
  const receipts = new Map<string, string[]>();
  for (let offset = 0; offset < turnIds.length; offset += WRITE_CHUNK) {
    const rows = await tx.select({
      id: sessionTurns.id, status: sessionTurns.status, intent: sessionTurns.intent,
      executionKind: sessionTurns.executionKind,
      totalUsage: sql<Usage | null>`case when ${sessionTurns.executionKind} = 'direct_generation' then null else ${sessionTurns.totalUsage} end`,
      finalUsage: sql<Usage | null>`case when ${sessionTurns.executionKind} = 'direct_generation' then null else ${sessionTurns.finalUsage} end`,
      durationMs: sessionTurns.durationMs, createdAt: sessionTurns.createdAt, completedAt: sessionTurns.completedAt,
      intermediateSummary: sessionTurns.intermediateSummary,
      meta: sql<Record<string, unknown>>`jsonb_build_object('llm', ${sessionTurns.meta}->'llm', 'metrics', ${sessionTurns.meta}->'metrics', 'generation', jsonb_build_object('officialCostUsd', ${sessionTurns.meta}->'generation'->'officialCostUsd'), 'generationTaskId', ${sessionTurns.meta}->'generationTaskId', 'generationTaskIds', ${sessionTurns.meta}->'generationTaskIds', 'imageToText', ${sessionTurns.meta}->'imageToText', 'hooks', jsonb_build_object('durationMs', ${sessionTurns.meta}->'hooks'->'durationMs', 'runs', ${sessionTurns.meta}->'hooks'->'runs'))`,
    }).from(sessionTurns).where(inArray(sessionTurns.id, turnIds.slice(offset, offset + WRITE_CHUNK))).orderBy(asc(sessionTurns.id));
    if (rows.length === 0) continue;
    const records = rows.map((row) => {
      const stats = readTurnStats(row);
      derived.set(row.id, stats);
      receipts.set(row.id, Object.keys(readTurnMetrics(row.meta)?.generations ?? {}));
      return sql`(${row.id}::uuid, ${JSON.stringify({ version: TURN_STATS_VERSION, stats } satisfies TurnStatsRecord)}::jsonb)`;
    });
    await tx.execute(sql`update ${sessionTurns} set stats = derived.stats
      from (values ${sql.join(records, sql`, `)}) as derived(id, stats)
      where ${sessionTurns.id} = derived.id`);
  }
  return { derived, receipts };
}
