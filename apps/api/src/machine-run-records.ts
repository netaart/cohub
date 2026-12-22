import { machineRuns, taskRuns } from "@cohub/db";
import type { MachineRun, MachineUser } from "@cohub/protocol";
import { createLogger } from "@cohub/infra/logging";
import { and, desc, eq, inArray, notInArray, sql } from "drizzle-orm";
import { commandResult, type CommandEnd } from "./command-result.js";
import { db } from "./db/index.js";
import { dispatchTaskUpdated } from "./realtime-events.js";

const logger = createLogger({ serviceName: "cohub-api" });

type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];
export type TaskRun = typeof taskRuns.$inferSelect;
type Status = "pending" | "running";

/** Machine runs are Task Runs the API records itself rather than queues; their job ids say so. */
export const MACHINE_RUN_JOB_PREFIX = "machine:";
/** A run starts in the home folder of the user its machine runs as. */
export const MACHINE_RUN_CWD = "~";
const RECENT_RUNS = 10;

export const isMachineRun = (run: Pick<TaskRun, "jobId">) => run.jobId.startsWith(MACHINE_RUN_JOB_PREFIX);

export function runCommand(run: TaskRun): string {
  const command = run.payload.data?.command;
  return typeof command === "string" ? command : "";
}

/** How a run ended without the machine saying so. */
export const aborted = (message: string) => (): CommandEnd => ({
  reason: "aborted", exitCode: null, message, output: "", outputTruncated: false, finishedAt: new Date().toISOString(),
});

/** A machine's runs that have not ended, or only one user's. */
export function activeRuns(tx: Tx | typeof db, machineId: string, userId?: string) {
  return tx
    .select({ run: taskRuns, stopRequestedAt: machineRuns.stopRequestedAt })
    .from(machineRuns)
    .innerJoin(taskRuns, eq(taskRuns.id, machineRuns.taskRunId))
    .where(and(eq(machineRuns.machineId, machineId), inArray(taskRuns.status, ["pending", "running"]), userId ? eq(taskRuns.userUuid, userId) : undefined))
    .orderBy(machineRuns.createdAt);
}

/** Ends the runs still in one of `from`, each as `end` says; answers those it ended. */
export async function endRuns(tx: Tx | typeof db, runs: TaskRun[], from: Status[], end: (run: TaskRun) => CommandEnd): Promise<TaskRun[]> {
  const ended: TaskRun[] = [];
  for (const run of runs) {
    const outcome = end(run);
    const finishedAt = new Date(outcome.finishedAt);
    const startedAt = run.startedAt ?? finishedAt;
    const [updated] = await tx
      .update(taskRuns)
      .set({
        status: "completed",
        result: commandResult({ toolCallId: `machine-run-${run.id}`, command: runCommand(run), cwd: MACHINE_RUN_CWD, startedAt }, outcome),
        finishedAt,
        updatedAt: new Date(),
      })
      .where(and(eq(taskRuns.id, run.id), inArray(taskRuns.status, from)))
      .returning();
    if (updated) ended.push(updated);
  }
  return ended;
}

/**
 * Asks to stop runs: those not started end now, with `message`, and their machine stops the others when it
 * next syncs. Answers the runs that ended now.
 */
export async function stopRuns(tx: Tx | typeof db, runs: TaskRun[], message: string): Promise<TaskRun[]> {
  if (!runs.length) return [];
  await tx.update(machineRuns).set({ stopRequestedAt: new Date() }).where(inArray(machineRuns.taskRunId, runs.map((run) => run.id)));
  return endRuns(tx, runs, ["pending"], aborted(message));
}

export async function publishRunsUpdated(runs: TaskRun[]): Promise<void> {
  await Promise.all(runs.map((task) => dispatchTaskUpdated({ task, changed: ["status", "result", "startedAt", "finishedAt"] })
    .catch((error) => logger.warn("[Machines] task.updated dispatch failed", { taskRunId: task.id, error }))));
}

export type RecentRun = Awaited<ReturnType<typeof recentRuns>>[number];

/** The latest runs on a machine, or only one user's, with every active one; without their output. */
export async function recentRuns(machineId: string, userId: string | null) {
  const scope = and(eq(machineRuns.machineId, machineId), userId ? eq(taskRuns.userUuid, userId) : undefined);
  const columns = {
    id: taskRuns.id,
    userId: taskRuns.userUuid,
    status: taskRuns.status,
    command: sql<string | null>`${taskRuns.payload}->'data'->>'command'`,
    exitCode: sql<number | null>`(${taskRuns.result}->>'exitCode')::int`,
    reason: sql<string | null>`${taskRuns.result}->'termination'->>'reason'`,
    createdAt: machineRuns.createdAt,
    finishedAt: taskRuns.finishedAt,
  };
  const [active, finished] = await Promise.all([
    db.select(columns).from(machineRuns).innerJoin(taskRuns, eq(taskRuns.id, machineRuns.taskRunId))
      .where(and(scope, inArray(taskRuns.status, ["pending", "running"]))),
    db.select(columns).from(machineRuns).innerJoin(taskRuns, eq(taskRuns.id, machineRuns.taskRunId))
      .where(and(scope, notInArray(taskRuns.status, ["pending", "running"])))
      .orderBy(desc(machineRuns.createdAt))
      .limit(RECENT_RUNS),
  ]);
  return [...active, ...finished].sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime());
}

export function describeRun(run: RecentRun, user: MachineUser): MachineRun {
  const status = run.status === "pending" || run.status === "running" ? run.status : run.reason === "exited" ? "exited" : "aborted";
  return {
    id: run.id,
    command: run.command ?? "",
    user,
    status,
    exitCode: run.exitCode,
    createdAt: run.createdAt.toISOString(),
    finishedAt: run.finishedAt?.toISOString() ?? null,
  };
}
