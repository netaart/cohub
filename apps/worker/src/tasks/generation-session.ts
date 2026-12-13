import { and, eq, sql } from "drizzle-orm";
import { sessionTurns, taskRuns } from "@cohub/db";
import type { GenerationTaskResult, GenerationUsageBilling } from "@cohub/protocol/generation";
import type { TaskPayload } from "@cohub/protocol/task";
import type { SessionTurnRecord } from "@cohub/protocol/model";
import { recordGenerationTurnTaskBilling, settleGenerationTurnTask, type GenerationTaskOutcome } from "@cohub/core/sessions";
import { db } from "../db.js";
import { wakeAgentSession } from "../session-services.js";
import { dispatchTurnUpdated } from "../realtime-events.js";
import { onTurnSettled } from "../turn-settled.js";

const toIso = (value: Date | null | undefined) => value?.toISOString() ?? null;

export function toTurnRecord(row: typeof sessionTurns.$inferSelect): SessionTurnRecord {
  return {
    id: row.id, sessionId: row.sessionId, userUuid: row.userUuid ?? null, sequence: row.sequence,
    executionKind: row.executionKind, status: row.status, intent: row.intent,
    userContent: row.userContent, userText: row.userText ?? null,
    assistantContent: row.assistantContent ?? null, assistantText: row.assistantText ?? null,
    provider: row.provider ?? null, model: row.model ?? null, stopReason: row.stopReason ?? null,
    errorMessage: row.errorMessage ?? null, finalUsage: row.finalUsage ?? row.totalUsage ?? null,
    finalUsageIsTotal: row.finalUsage == null && row.totalUsage != null, totalUsage: row.totalUsage ?? row.finalUsage ?? null,
    summary: row.summary ?? null, intermediateIndex: row.intermediateIndex ?? null,
    intermediateSummary: row.intermediateSummary ?? null,
    meta: row.meta && typeof row.meta === "object" && !Array.isArray(row.meta) ? row.meta as Record<string, unknown> : null,
    startedAt: toIso(row.startedAt), completedAt: toIso(row.completedAt), durationMs: row.durationMs ?? null,
    createdAt: toIso(row.createdAt) ?? new Date().toISOString(), updatedAt: toIso(row.updatedAt) ?? new Date().toISOString(),
  };
}

function generationInput(payload: TaskPayload) {
  const data = payload.data ?? {};
  return {
    model: typeof data.model === "string" ? data.model : "unknown",
    parameters: data.parameters && typeof data.parameters === "object" && !Array.isArray(data.parameters)
      ? data.parameters as Record<string, unknown>
      : {},
  };
}

/**
 * Moves the task's direct-generation turn to running. Returns false when that turn is cancelled,
 * finished, or missing; tasks without a turn, or attached to an agent turn they do not own, are runnable.
 */
export async function markGenerationSessionRunning(taskRunId: string): Promise<boolean> {
  const [task] = await db.select({ spaceId: taskRuns.spaceId, sessionId: taskRuns.sessionId, turnId: taskRuns.turnId }).from(taskRuns).where(eq(taskRuns.id, taskRunId)).limit(1);
  if (!task) return false;
  if (!task.spaceId || !task.sessionId || !task.turnId) return true;
  const [turn] = await db.update(sessionTurns).set({ status: "running", startedAt: new Date(), updatedAt: new Date() }).where(and(eq(sessionTurns.id, task.turnId), eq(sessionTurns.sessionId, task.sessionId), eq(sessionTurns.executionKind, "direct_generation"), eq(sessionTurns.status, "queued"))).returning();
  if (turn) {
    await dispatchTurnUpdated({ spaceId: task.spaceId, turn: toTurnRecord(turn) }).catch((error) => {
      console.warn("[GenerationSession] failed to dispatch running turn", error);
    });
    return true;
  }
  const [current] = await db.select({ executionKind: sessionTurns.executionKind, status: sessionTurns.status }).from(sessionTurns).where(and(eq(sessionTurns.id, task.turnId), eq(sessionTurns.sessionId, task.sessionId))).limit(1);
  return !!current && (current.executionKind !== "direct_generation" || current.status === "running");
}

async function settleTask(payload: TaskPayload, outcome: GenerationTaskOutcome, wakeReason: "generation_complete" | "generation_failed") {
  const { sessionId, turnId, spaceId } = payload;
  if (!sessionId || !turnId) return;
  const settled = await settleGenerationTurnTask(db, { sessionId, turnId, outcome });
  if (settled?.settled) void onTurnSettled(settled.turn);
  if (settled && spaceId) await dispatchTurnUpdated({ spaceId, turn: toTurnRecord(settled.turn) }).catch(() => undefined);
  if (!settled || settled.settled) await wakeAgentSession(spaceId ?? "", sessionId, wakeReason).catch(() => undefined);
}

export async function finalizeGenerationSession(input: { taskRunId: string; payload: TaskPayload; result: GenerationTaskResult }) {
  const request = generationInput(input.payload);
  const { result } = input;
  await settleTask(input.payload, {
    taskRunId: input.taskRunId,
    status: "completed",
    model: result.model || request.model,
    provider: result.provider ?? null,
    parameters: request.parameters,
    output: result.output,
    facts: {
      ...(result.requestId ? { requestId: result.requestId } : {}),
      ...(typeof result.cost === "number" ? { officialCostUsd: result.cost } : {}),
      ...(result.billing ? { billing: result.billing } : {}),
    },
  }, "generation_complete");
}

export async function updateGenerationTurnBilling(taskRunId: string, billing: GenerationUsageBilling) {
  const [task] = await db.select({ spaceId: taskRuns.spaceId, sessionId: taskRuns.sessionId, turnId: taskRuns.turnId })
    .from(taskRuns)
    .where(eq(taskRuns.id, taskRunId))
    .limit(1);
  if (!task?.spaceId || !task.sessionId || !task.turnId) return null;
  const turn = await recordGenerationTurnTaskBilling(db, { sessionId: task.sessionId, turnId: task.turnId, taskRunId, billing });
  if (turn) await dispatchTurnUpdated({ spaceId: task.spaceId, turn: toTurnRecord(turn) });
  return turn;
}

/** Writes a held task's retried billing to both the turn and the task result. */
export async function recordGenerationTaskBilling(taskRunId: string, billing: GenerationUsageBilling) {
  await updateGenerationTurnBilling(taskRunId, billing);
  await db.update(taskRuns).set({
    result: sql`coalesce(${taskRuns.result}, '{}'::jsonb) || jsonb_build_object('billing', ${JSON.stringify(billing)}::jsonb)`,
    updatedAt: new Date(),
  }).where(eq(taskRuns.id, taskRunId)).catch(() => undefined);
}

export async function failGenerationSession(input: { taskRunId: string; payload: TaskPayload; error: unknown }) {
  const request = generationInput(input.payload);
  await settleTask(input.payload, {
    taskRunId: input.taskRunId,
    status: "failed",
    model: request.model,
    parameters: request.parameters,
    error: input.error instanceof Error ? input.error.message : String(input.error),
  }, "generation_failed");
}
