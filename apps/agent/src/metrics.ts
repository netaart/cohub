import { randomUUID } from "node:crypto";
import { eq, sql, type SQL } from "drizzle-orm";
import { sessionTurns } from "@cohub/db";
import { isSettledStatsTurn, type RequestMetric } from "@cohub/protocol/model";
import { db } from "./db.js";
import { logger } from "./logger.js";
import { scheduleSessionSnapshot } from "./session-snapshot.js";

async function updateTurnMetrics(turnId: string, meta: SQL) {
  const [turn] = await db.update(sessionTurns).set({ meta }).where(eq(sessionTurns.id, turnId))
    .returning({ sessionId: sessionTurns.sessionId, sequence: sessionTurns.sequence, status: sessionTurns.status });
  if (turn && isSettledStatsTurn(turn)) void scheduleSessionSnapshot(turn.sessionId, turn.sequence);
}

/** Namespaced, idempotent receipts: retries and replies share no accounting identity.
 * This is observational only; an unavailable metrics write never fails execution. */
export async function persistRequestMetric(turnId: string | undefined, request: RequestMetric) {
  if (!turnId) return;
  try {
    await updateTurnMetrics(turnId, sql`coalesce(${sessionTurns.meta}, '{}'::jsonb) || jsonb_build_object('metrics',
      coalesce(${sessionTurns.meta}->'metrics', '{}'::jsonb) || jsonb_build_object('version', 1, 'requests',
        coalesce(${sessionTurns.meta}->'metrics'->'requests', '{}'::jsonb) || jsonb_build_object(${request.id}::text, ${JSON.stringify(request)}::jsonb)))`);
  } catch (error) {
    logger.warn("[Metrics] failed to persist request receipt", { turnId, requestId: request.id, error });
  }
}

export async function persistTurnRequests(turnId: string, requests: readonly RequestMetric[]) {
  try {
    const receipts = Object.fromEntries(requests.map((request) => [request.id, request]));
    await updateTurnMetrics(turnId, sql`coalesce(${sessionTurns.meta}, '{}'::jsonb) || jsonb_build_object('metrics',
      coalesce(${sessionTurns.meta}->'metrics', '{}'::jsonb) || jsonb_build_object('version', 1, 'requests', ${JSON.stringify(receipts)}::jsonb))`);
  } catch (error) {
    logger.warn("[Metrics] failed to persist harness requests", { turnId, count: requests.length, error });
  }
}

export function createRequestMetric(provider: string, model: string): RequestMetric {
  return { id: randomUUID(), provider, model, startedAt: Date.now(), status: "running" };
}

export async function recordRetryWait(turnId: string | undefined, durationMs: number) {
  if (!turnId) return;
  try {
    await updateTurnMetrics(turnId, sql`coalesce(${sessionTurns.meta}, '{}'::jsonb) || jsonb_build_object('metrics',
      coalesce(${sessionTurns.meta}->'metrics', '{}'::jsonb) || jsonb_build_object('version', 1,
        'retryCount', coalesce((${sessionTurns.meta}->'metrics'->>'retryCount')::int, 0) + 1,
        'retryWaitMs', coalesce((${sessionTurns.meta}->'metrics'->>'retryWaitMs')::double precision, 0) + ${durationMs}))`);
  } catch (error) {
    logger.warn("[Metrics] failed to persist retry wait", { turnId, error });
  }
}
