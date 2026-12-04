import { createHash } from "node:crypto";
import { and, eq, inArray, like, lt, notInArray, or, sql, type SQL } from "drizzle-orm";
import { sessionTurns, spaceSessions, taskRuns } from "@cohub/db";
import { buildRunCommandToolContent, RUN_COMMAND_TASK_TYPE, RUN_COMMAND_TIMEOUT_SECONDS, type RunCommandTermination } from "@cohub/core/commands";
import { sanitizePostgresJsonValue } from "@cohub/core/content/sanitize";
import type { AgentRunCommandJobResult } from "@cohub/infra/agent-queue";
import { createLogger } from "@cohub/infra/logging";
import { taskRunStopKey, type NativeTask, type NativeTaskKey, type NativeTaskResult, type NativeTasksResult } from "@cohub/protocol";
import { db } from "./db/index.js";
import { assertSessionPromptPermission } from "./native-turns.js";
import { dispatchTaskCreated, dispatchTaskUpdated } from "./realtime-events.js";
import { redisCommandClient } from "./redis.js";

const logger = createLogger({ serviceName: "cohub-api" });
const UNREPORTED_AFTER_MS = (RUN_COMMAND_TIMEOUT_SECONDS + 10 * 60) * 1000;
const JOB_PREFIX = "runtime:";
const CHANGED = ["status", "result", "finishedAt"];
const inferred = sql`${taskRuns.result}->>'inferred' = 'true'`;

type TaskRun = typeof taskRuns.$inferSelect;
type End = NonNullable<NativeTask["end"]>;

export function nativeTaskJobId(spaceId: string, key: NativeTaskKey): string {
  const hex = createHash("sha256").update(JSON.stringify(["runtime-task", spaceId, key.harness, key.nativeSessionId, key.taskId])).digest("hex");
  return `${JOB_PREFIX}${hex.slice(0, 40)}`;
}

function commandResult(input: { toolCallId: string; command: string; cwd: string; startedAt: Date }, end: End) {
  const termination: RunCommandTermination = {
    reason: end.reason,
    exitCode: end.exitCode,
    ...(end.reason === "timed_out" ? { timeoutSecs: RUN_COMMAND_TIMEOUT_SECONDS } : {}),
    ...(end.message ? { message: end.message } : {}),
    ...(end.outputTruncated ? { outputTruncated: true } : {}),
  };
  const durationMs = Math.max(0, Date.parse(end.finishedAt) - input.startedAt.getTime());
  const content = buildRunCommandToolContent({ ...input, output: end.output, status: "done", exitCode: end.exitCode, termination, durationMs });
  return sanitizePostgresJsonValue({
    ok: true, exitCode: end.exitCode, termination, durationMs, output: end.output, truncated: end.outputTruncated, outputTruncated: end.outputTruncated, content,
  } satisfies AgentRunCommandJobResult);
}

export async function recordNativeTask(spaceId: string, ownerUserId: string, input: NativeTask): Promise<NativeTaskResult> {
  const [turn] = await db.select({ sessionId: sessionTurns.sessionId }).from(sessionTurns)
    .innerJoin(spaceSessions, eq(spaceSessions.id, sessionTurns.sessionId))
    .where(and(eq(spaceSessions.spaceId, spaceId), eq(sessionTurns.id, input.turnId))).limit(1);
  if (!turn) return { recorded: false };
  const { sessionId } = turn;
  await assertSessionPromptPermission(spaceId, ownerUserId, sessionId);
  const jobId = nativeTaskJobId(spaceId, input);
  const startedAt = new Date(input.startedAt);
  const call = { toolCallId: input.toolCallId, command: input.command, cwd: input.cwd, startedAt };
  const end = input.end ? { status: "completed", result: commandResult(call, input.end), finishedAt: new Date(input.end.finishedAt) } : null;
  const [created] = await db.insert(taskRuns).values({
    jobId, taskType: RUN_COMMAND_TASK_TYPE, status: end?.status ?? "running", attemptCount: 1,
    payload: sanitizePostgresJsonValue({
      type: RUN_COMMAND_TASK_TYPE, spaceId, sessionId, turnId: input.turnId, userId: ownerUserId,
      data: {
        command: input.command, cwd: input.cwd,
        origin: { kind: "bash_tool_call", sessionId, turnId: input.turnId, toolCallId: input.toolCallId },
        runtime: { harness: input.harness, nativeSessionId: input.nativeSessionId, taskId: input.taskId },
      },
    }),
    result: end?.result ?? null, spaceId, sessionId, turnId: input.turnId, userUuid: ownerUserId, startedAt, finishedAt: end?.finishedAt ?? null,
  }).onConflictDoNothing({ target: taskRuns.jobId }).returning();
  if (created) {
    await dispatchTaskCreated(created).catch((error) => logger.warn("[NativeTask] task.created dispatch failed", { spaceId, jobId, error }));
    return { recorded: true };
  }
  const owned = and(eq(taskRuns.jobId, jobId), eq(taskRuns.spaceId, spaceId), eq(taskRuns.turnId, input.turnId));
  const [updated] = end
    ? await db.update(taskRuns).set({ ...end, updatedAt: new Date() }).where(and(owned, or(eq(taskRuns.status, "running"), inferred))).returning()
    : await db.update(taskRuns).set({ status: "running", result: null, finishedAt: null, updatedAt: new Date() }).where(and(owned, inferred)).returning();
  if (updated) await dispatchTaskUpdated({ task: updated, changed: CHANGED }).catch((error) => logger.warn("[NativeTask] task.updated dispatch failed", { spaceId, jobId, error }));
  return { recorded: true };
}

async function abortNativeTasks(spaceId: string, where: SQL | undefined, message: string): Promise<number> {
  const rows = await db.select().from(taskRuns).where(and(
    eq(taskRuns.spaceId, spaceId), eq(taskRuns.taskType, RUN_COMMAND_TASK_TYPE), eq(taskRuns.status, "running"), like(taskRuns.jobId, `${JOB_PREFIX}%`), where,
  ));
  let settled = 0;
  for (const row of rows) {
    const updated = await abortNativeTask(row, message);
    if (!updated) continue;
    settled += 1;
    await dispatchTaskUpdated({ task: updated, changed: CHANGED }).catch((error) => logger.warn("[NativeTask] task.updated dispatch failed", { spaceId, jobId: row.jobId, error }));
  }
  return settled;
}

async function abortNativeTask(row: TaskRun, message: string) {
  const data = (row.payload.data ?? {}) as { command?: unknown; cwd?: unknown; origin?: { toolCallId?: unknown } };
  const finishedAt = new Date();
  const call = {
    toolCallId: typeof data.origin?.toolCallId === "string" ? data.origin.toolCallId : row.id,
    command: typeof data.command === "string" ? data.command : "",
    cwd: typeof data.cwd === "string" ? data.cwd : "",
    startedAt: row.startedAt ?? row.createdAt ?? finishedAt,
  };
  const result = { ...commandResult(call, { reason: "aborted", exitCode: null, message, output: "", outputTruncated: false, finishedAt: finishedAt.toISOString() }), inferred: true };
  const [updated] = await db.update(taskRuns).set({ status: "completed", result, finishedAt, updatedAt: finishedAt })
    .where(and(eq(taskRuns.id, row.id), eq(taskRuns.status, "running"))).returning();
  return updated ?? null;
}

async function pendingStops(spaceId: string, running: NativeTaskKey[], live: string[]): Promise<NativeTaskKey[]> {
  const rows = await db.select({ id: taskRuns.id, jobId: taskRuns.jobId }).from(taskRuns)
    .where(and(eq(taskRuns.spaceId, spaceId), inArray(taskRuns.jobId, live), eq(taskRuns.status, "running")));
  if (!rows.length) return [];
  const asked = await redisCommandClient.mget(rows.map((row) => taskRunStopKey(row.id)));
  const stopping = new Set(rows.filter((_, index) => asked[index] !== null).map((row) => row.jobId));
  return running.filter((_, index) => stopping.has(live[index] as string));
}

export async function reconcileNativeTasks(spaceId: string, running: NativeTaskKey[]): Promise<NativeTasksResult> {
  const live = running.map((key) => nativeTaskJobId(spaceId, key));
  let stop: NativeTaskKey[] = [];
  if (live.length) {
    const resumed = await db.update(taskRuns).set({ status: "running", result: null, finishedAt: null, updatedAt: new Date() })
      .where(and(eq(taskRuns.spaceId, spaceId), inArray(taskRuns.jobId, live), inferred)).returning();
    for (const task of resumed) await dispatchTaskUpdated({ task, changed: CHANGED }).catch((error) => logger.warn("[NativeTask] task.updated dispatch failed", { spaceId, jobId: task.jobId, error }));
    stop = await pendingStops(spaceId, running, live);
  }
  return { settled: await abortNativeTasks(spaceId, live.length ? notInArray(taskRuns.jobId, live) : undefined, "Command aborted: its Runtime stopped."), stop };
}

export async function settleUnreportedNativeTasks(spaceId: string): Promise<number> {
  return await abortNativeTasks(spaceId, lt(taskRuns.startedAt, new Date(Date.now() - UNREPORTED_AFTER_MS)), "Command aborted: its Runtime stopped reporting it.");
}
