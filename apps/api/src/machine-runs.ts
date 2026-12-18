import { randomUUID } from "node:crypto";
import { machineGrants, machineRuns, machines, taskRuns, userProfiles } from "@cohub/db";
import { RUN_COMMAND_TASK_TYPE } from "@cohub/core/commands";
import { sanitizePostgresJsonValue } from "@cohub/core/content/sanitize";
import { createLogger } from "@cohub/infra/logging";
import { MACHINE_RUNS_MAX_RUNNING, MACHINE_RUNS_START_BUDGET_BYTES, type MachineRunOutputLink, type MachineRunsOrders, type MachineRunsReport, type MachineRunStarted } from "@cohub/protocol";
import { relayRunOutputUrl, signRelayToken } from "@cohub/sandbox-client";
import { and, eq, inArray, lt } from "drizzle-orm";
import { db } from "./db/index.js";
import { inheritedSource, mayUseMachines } from "./lib/connection-authority.js";
import type { RequestPrincipal } from "./lib/middleware.js";
import {
  aborted,
  activeRuns,
  endRuns,
  MACHINE_RUN_CWD,
  MACHINE_RUN_JOB_PREFIX,
  publishRunsUpdated,
  runCommand,
  stopRuns,
  type TaskRun,
} from "./machine-run-records.js";
import { wakeChat } from "./machine-run-notify.js";
import {
  controlMachine,
  findMachine,
  holdMachineAccess,
  machineAudience,
  MachineRequestError,
  publishMachinesChanged,
  requireRelay,
  type MachineRow,
} from "./machines.js";
import { dispatchTaskCreated } from "./realtime-events.js";

const logger = createLogger({ serviceName: "cohub-api" });

/** A run the machine has not picked up by then is not started at all, rather than long after it was asked for. */
const PICKUP_MS = 10 * 60_000;
const OUTPUT_LINK_TTL_SECONDS = 10 * 60;

/** The Chat a command was run from, when an agent acting for its user ran it there. */
export type RunChat = { spaceId: string; sessionId: string | null; turnId: string | null };

/** Who may run and stop commands on machines: the user, or an agent acting for them alone in a Chat, which the run then belongs to. */
export function machineCaller(principal: RequestPrincipal | null | undefined): { userId: string; chat: RunChat | null; source: string } | null {
  if (principal?.type === "user") return { userId: principal.user.uuid, chat: null, source: "cli" };
  const execution = principal?.type === "execution" ? principal.execution : null;
  if (!execution?.actorUserId || !mayUseMachines(execution)) return null;
  return {
    userId: execution.actorUserId,
    chat: { spaceId: execution.spaceId, sessionId: execution.sessionId, turnId: execution.turnId },
    source: inheritedSource(execution) ?? execution.source,
  };
}

/**
 * Run a command on a machine the user owns or was shared. It runs until it ends, whoever waits for it.
 * From a Chat, it is that Chat's Task Run, and with `wake` the Chat hears when it ends.
 */
export async function runOnMachine(input: { userId: string; name: string; command: string; source: string; chat: RunChat | null; wake: boolean }): Promise<MachineRunStarted> {
  const { machine, owned } = await findMachine(input.userId, input.name);
  if (!machine.connectionId) throw new MachineRequestError(409, `${input.name} is offline`);
  const id = randomUUID();
  const { chat } = input;
  const notify = input.wake && chat?.sessionId ? { notify: { kind: "session_prompt", sessionId: chat.sessionId } } : {};
  const task = await db.transaction(async (tx) => {
    // Lock the caller's account first, as deactivation does, so a run cannot be
    // added after deactivation has already swept the machine's runs.
    const [profile] = await tx
      .select({ deactivatedAt: userProfiles.deactivatedAt })
      .from(userProfiles)
      .where(eq(userProfiles.userUuid, input.userId))
      .for("update")
      .limit(1);
    if (profile?.deactivatedAt) throw new MachineRequestError(403, "This account has been deactivated");
    await holdMachineAccess(tx, machine, owned, input.userId, input.name);
    const [row] = await tx.insert(taskRuns).values({
      id,
      jobId: `${MACHINE_RUN_JOB_PREFIX}${id}`,
      taskType: RUN_COMMAND_TASK_TYPE,
      status: "pending",
      payload: sanitizePostgresJsonValue({
        type: RUN_COMMAND_TASK_TYPE,
        ...(chat ? { spaceId: chat.spaceId } : {}),
        ...(chat?.sessionId ? { sessionId: chat.sessionId } : {}),
        ...(chat?.turnId ? { turnId: chat.turnId } : {}),
        userId: input.userId,
        data: { command: input.command, cwd: MACHINE_RUN_CWD, source: input.source, machine: { id: machine.id, name: input.name }, ...notify },
      }),
      spaceId: chat?.spaceId ?? null,
      sessionId: chat?.sessionId ?? null,
      turnId: chat?.turnId ?? null,
      userUuid: input.userId,
    }).returning();
    await tx.insert(machineRuns).values({ taskRunId: id, machineId: machine.id });
    return row as TaskRun;
  });
  await dispatchTaskCreated(task).catch((error) => logger.warn("[Machines] task.created dispatch failed", { taskRunId: id, error }));
  await controlMachine(machine.id, "runs");
  await publishMachinesChanged(await machineAudience(machine.id, machine.userId));
  return { taskRunId: id };
}

/**
 * The machine reports what it runs and what ended, and learns what to start and stop. Runs it should
 * be running but does not know of were lost, as when its sandboxd restarted.
 */
export async function syncMachineRuns(machine: MachineRow, report: MachineRunsReport): Promise<MachineRunsOrders> {
  const reported = new Map(report.ended.map((end) => [end.id, end]));
  const running = new Set(report.running);
  const ending = new Set(report.ending ?? []);
  const stopping = Boolean(report.stopping);
  const change = await db.transaction(async (tx) => {
    // Lock the machine so a handover cannot land between the instance check and the claim.
    const [current] = await tx.select({ instanceId: machines.instanceId }).from(machines).where(eq(machines.id, machine.id)).for("update");
    if (!current) return null;
    const pickupAfter = Date.now() - PICKUP_MS;
    const active = await activeRuns(tx, machine.id);
    const fresh = (run: TaskRun) => (run.createdAt?.getTime() ?? 0) >= pickupAfter;
    const stopped = new Set(active.filter(({ stopRequestedAt }) => stopRequestedAt).map(({ run }) => run.id));
    const finished = await endRuns(tx, active.filter(({ run }) => reported.has(run.id)).map(({ run }) => run), ["running"], (run) => {
      const end = reported.get(run.id) as MachineRunsReport["ended"][number];
      const startedAt = run.startedAt ?? new Date();
      return { ...end, finishedAt: new Date(startedAt.getTime() + end.durationMs).toISOString() };
    });
    // An end is what happened to a run, whichever sandboxd saw it; only the current instance claims or loses runs.
    if (current.instanceId && report.instance && report.instance !== current.instanceId) {
      return { orders: { start: [], stop: [] }, ended: finished, started: [], stopped };
    }
    const lost = await endRuns(
      tx,
      active.filter(({ run }) => run.status === "running" && !reported.has(run.id) && !ending.has(run.id) && (stopping || !running.has(run.id))).map(({ run }) => run),
      ["running"],
      aborted(stopping ? "The machine's sandboxd stopped while this ran" : "The machine lost this command, as when its sandboxd restarts"),
    );
    const missed = await endRuns(
      tx,
      active.filter(({ run }) => run.status === "pending" && (stopping || !fresh(run) || stopped.has(run.id))).map(({ run }) => run),
      ["pending"],
      (run) => aborted(stopping ? "The machine stopped before this command started" : stopped.has(run.id) ? "Stopped before it started" : "The machine did not pick up this command in time")(),
    );
    const slots = Math.max(0, MACHINE_RUNS_MAX_RUNNING - report.running.length);
    const candidates: MachineRunsOrders["start"] = [];
    let startBytes = 2;
    if (!stopping) {
      for (const { run } of active) {
        if (candidates.length >= slots) break;
        if (run.status !== "pending" || !fresh(run) || stopped.has(run.id)) continue;
        const order = { id: run.id, command: runCommand(run) };
        const bytes = Buffer.byteLength(JSON.stringify(order)) + 1;
        if (startBytes + bytes > MACHINE_RUNS_START_BUDGET_BYTES) break;
        candidates.push(order);
        startBytes += bytes;
      }
    }
    const started = candidates.length
      ? await tx.update(taskRuns).set({ status: "running", startedAt: new Date(), updatedAt: new Date() })
        .where(and(inArray(taskRuns.id, candidates.map((order) => order.id)), eq(taskRuns.status, "pending")))
        .returning()
      : [];
    // A run stopped or expired as this claimed it was not claimed, and must not be sent to run.
    const startedIds = new Set(started.map((run) => run.id));
    const start = candidates.filter((order) => startedIds.has(order.id));
    // Anything else it runs was stopped, or ended here without it.
    const live = new Set(active.filter(({ run }) => !stopped.has(run.id)).map(({ run }) => run.id));
    const stop = stopping ? [] : report.running.filter((id) => !live.has(id));
    return { orders: { start, stop }, ended: [...finished, ...lost, ...missed], started, stopped };
  });
  if (!change) return { start: [], stop: [] };
  const { orders, ended, started, stopped } = change;
  if (ended.length || started.length) {
    await publishRunsUpdated([...ended, ...started]);
    await publishMachinesChanged(await machineAudience(machine.id, machine.userId));
  }
  await Promise.all(ended.filter((run) => !stopped.has(run.id)).map((run) => wakeChat(run)
    .catch((error) => logger.warn("[Machines] failed to tell the Chat a run ended", { taskRunId: run.id, error }))));
  return orders;
}

/** A machine run, when the user may see it: theirs while they may use its machine, or any on a machine they own. */
async function visibleRun(userId: string, taskRunId: string) {
  const [row] = await db
    .select({ run: taskRuns, machineId: machineRuns.machineId, ownerId: machines.userId, grantee: machineGrants.granteeId })
    .from(machineRuns)
    .innerJoin(taskRuns, eq(taskRuns.id, machineRuns.taskRunId))
    .innerJoin(machines, eq(machines.id, machineRuns.machineId))
    .leftJoin(machineGrants, and(eq(machineGrants.machineId, machineRuns.machineId), eq(machineGrants.granteeId, userId)))
    .where(eq(machineRuns.taskRunId, taskRunId))
    .limit(1);
  const allowed = row && (row.ownerId === userId || (row.run.userUuid === userId && row.grantee));
  if (!allowed) throw new MachineRequestError(404, "No run like that on your machines");
  return row;
}

/**
 * Stop a run. A run not started yet ends at once. A running one keeps its stop request until its
 * machine confirms it ended, even when the machine is offline: sandboxd's command does not depend on
 * the relay connection, so ending it here would report a state it may not be in.
 */
export async function stopMachineRun(userId: string, taskRunId: string): Promise<void> {
  const { run, machineId, ownerId } = await visibleRun(userId, taskRunId);
  if (run.status !== "pending" && run.status !== "running") throw new MachineRequestError(409, "The command has already ended");
  let ended: TaskRun[] = [];
  if (run.status === "running") {
    await db.update(machineRuns).set({ stopRequestedAt: new Date() }).where(eq(machineRuns.taskRunId, run.id));
  } else {
    ended = await stopRuns(db, [run], "Stopped before it started");
  }
  await Promise.all([controlMachine(machineId, "runs"), publishRunsUpdated(ended)]);
  if (ended.length) await publishMachinesChanged(await machineAudience(machineId, ownerId));
}

/** Ends a machine's pending runs, as when it goes offline before picking them up. */
export async function endPendingRuns(machineId: string, message: string): Promise<void> {
  const active = await activeRuns(db, machineId);
  const ended = await endRuns(db, active.filter(({ run }) => run.status === "pending").map(({ run }) => run), ["pending"], aborted(message));
  if (!ended.length) return;
  await publishRunsUpdated(ended);
  await Promise.all(ended.map((run) => wakeChat(run).catch((error) => logger.warn("[Machines] failed to tell the Chat a run ended", { taskRunId: run.id, error }))));
  const [machine] = await db.select({ userId: machines.userId }).from(machines).where(eq(machines.id, machineId)).limit(1);
  if (machine) await publishMachinesChanged(await machineAudience(machineId, machine.userId));
}

/** Ends runs a machine did not pick up within PICKUP_MS, whether or not it ever syncs again. */
export async function expireMachineRuns(now = Date.now()): Promise<void> {
  const stale = await db
    .select({ run: taskRuns, machineId: machineRuns.machineId })
    .from(machineRuns)
    .innerJoin(taskRuns, eq(taskRuns.id, machineRuns.taskRunId))
    .where(and(eq(taskRuns.status, "pending"), lt(taskRuns.createdAt, new Date(now - PICKUP_MS))));
  if (!stale.length) return;
  const ended = await endRuns(db, stale.map(({ run }) => run), ["pending"], aborted("The machine did not pick up this command in time"));
  if (!ended.length) return;
  await publishRunsUpdated(ended);
  await Promise.all(ended.map((run) => wakeChat(run).catch((error) => logger.warn("[Machines] failed to tell the Chat a run ended", { taskRunId: run.id, error }))));
  const endedIds = new Set(ended.map((run) => run.id));
  const machineIds = [...new Set(stale.filter(({ run }) => endedIds.has(run.id)).map(({ machineId }) => machineId))];
  const rows = await db.select({ id: machines.id, userId: machines.userId }).from(machines).where(inArray(machines.id, machineIds));
  await Promise.all(rows.map(async (row) => publishMachinesChanged(await machineAudience(row.id, row.userId))));
}

/** A short-lived link to a run's whole output, which only its machine keeps. */
export async function machineRunOutputLink(userId: string, taskRunId: string): Promise<MachineRunOutputLink> {
  const relay = requireRelay();
  const { machineId, run } = await visibleRun(userId, taskRunId);
  const { token, expiresAt } = signRelayToken(relay.secret, { kind: "peer", sub: userId, mid: machineId, space: "", scope: ["runs:read"], run: taskRunId }, OUTPUT_LINK_TTL_SECONDS);
  const ended = run.status === "completed" || run.status === "failed";
  const output = ended ? ((run.result as { output?: unknown } | null)?.output as string | undefined) ?? "" : "";
  return {
    url: relayRunOutputUrl(relay.url, machineId, taskRunId),
    token,
    expiresAt: new Date(expiresAt).toISOString(),
    state: run.status === "pending" ? "pending" : ended ? "ended" : "running",
    output,
  };
}
