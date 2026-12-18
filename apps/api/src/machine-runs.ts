import { randomUUID } from "node:crypto";
import { machineGrants, machineRuns, machines, taskRuns } from "@cohub/db";
import { formatCommandEndedMessage, RUN_COMMAND_TASK_TYPE } from "@cohub/core/commands";
import { sanitizePostgresJsonValue } from "@cohub/core/content/sanitize";
import type { AgentRunCommandJobResult } from "@cohub/infra/agent-queue";
import { createLogger } from "@cohub/infra/logging";
import type { MachineRunOutputLink, MachineRunsOrders, MachineRunsReport, MachineRunStarted } from "@cohub/protocol";
import { relayRunOutputUrl, signRelayToken } from "@cohub/sandbox-client";
import { and, eq, inArray } from "drizzle-orm";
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
import { submitSessionPrompt } from "./session-prompts.js";

const logger = createLogger({ serviceName: "cohub-api" });

/** A run the machine has not picked up by then is not started at all, rather than long after it was asked for. */
const PICKUP_MS = 10 * 60_000;
const OUTPUT_LINK_TTL_SECONDS = 10 * 60;
const WAKE_SOURCE = "background_bash_task";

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
  const active = await activeRuns(db, machine.id);
  const pickupAfter = Date.now() - PICKUP_MS;
  const fresh = (run: TaskRun) => (run.createdAt?.getTime() ?? 0) >= pickupAfter;
  const stopped = new Set(active.filter(({ stopRequestedAt }) => stopRequestedAt).map(({ run }) => run.id));
  const wanted = active.filter(({ run }) => run.status === "pending" && fresh(run) && !stopped.has(run.id)).map(({ run }) => run);
  const finished = await endRuns(db, active.filter(({ run }) => reported.has(run.id)).map(({ run }) => run), ["running"], (run) => {
    const end = reported.get(run.id) as MachineRunsReport["ended"][number];
    const startedAt = run.startedAt ?? new Date();
    return { ...end, finishedAt: new Date(startedAt.getTime() + end.durationMs).toISOString() };
  });
  const lost = await endRuns(
    db,
    active.filter(({ run }) => run.status === "running" && !running.has(run.id) && !reported.has(run.id)).map(({ run }) => run),
    ["running"],
    aborted("The machine lost this command, as when its sandboxd restarts"),
  );
  const missed = await endRuns(
    db,
    active.filter(({ run }) => run.status === "pending" && (!fresh(run) || stopped.has(run.id))).map(({ run }) => run),
    ["pending"],
    (run) => aborted(stopped.has(run.id) ? "Stopped before it started" : "The machine did not pick up this command in time")(),
  );
  const started = wanted.length
    ? await db.update(taskRuns).set({ status: "running", startedAt: new Date(), updatedAt: new Date() })
      .where(and(inArray(taskRuns.id, wanted.map((run) => run.id)), eq(taskRuns.status, "pending")))
      .returning()
    : [];
  // Anything else it runs was stopped, or ended here without it.
  const live = new Set(active.filter(({ run }) => !stopped.has(run.id)).map(({ run }) => run.id));
  const stop = report.running.filter((id) => !live.has(id));

  const ended = [...finished, ...lost, ...missed];
  if (ended.length || started.length) {
    await publishRunsUpdated([...ended, ...started]);
    await publishMachinesChanged(await machineAudience(machine.id, machine.userId));
  }
  await Promise.all(ended.filter((run) => !stopped.has(run.id)).map((run) => wakeChat(run)
    .catch((error) => logger.warn("[Machines] failed to tell the Chat a run ended", { taskRunId: run.id, error }))));
  return { start: started.map((run) => ({ id: run.id, command: runCommand(run) })), stop };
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

/** Stop a run; a run not started yet ends at once, a running one when its machine next syncs. */
export async function stopMachineRun(userId: string, taskRunId: string): Promise<void> {
  const { run, machineId, ownerId } = await visibleRun(userId, taskRunId);
  if (run.status !== "pending" && run.status !== "running") throw new MachineRequestError(409, "The command has already ended");
  const ended = await stopRuns(db, [run], "Stopped before it started");
  await Promise.all([controlMachine(machineId, "runs"), publishRunsUpdated(ended)]);
  if (ended.length) await publishMachinesChanged(await machineAudience(machineId, ownerId));
}

/** A short-lived link to a run's whole output, which only its machine keeps. */
export async function machineRunOutputLink(userId: string, taskRunId: string): Promise<MachineRunOutputLink> {
  const relay = requireRelay();
  const { machineId } = await visibleRun(userId, taskRunId);
  const { token, expiresAt } = signRelayToken(relay.secret, { kind: "peer", sub: userId, mid: machineId, space: "", scope: ["runs:read"], run: taskRunId }, OUTPUT_LINK_TTL_SECONDS);
  return { url: relayRunOutputUrl(relay.url, machineId, taskRunId), token, expiresAt: new Date(expiresAt).toISOString() };
}

/** Tell the Chat a run was left running in that it ended, as it is told of its own background commands. */
async function wakeChat(run: TaskRun): Promise<void> {
  const data = run.payload.data ?? {};
  const notify = data.notify as { kind?: unknown; sessionId?: unknown } | undefined;
  if (notify?.kind !== "session_prompt" || typeof notify.sessionId !== "string" || !run.spaceId || !run.userUuid) return;
  const result = run.result as AgentRunCommandJobResult;
  const machine = (data.machine as { name?: unknown } | undefined)?.name;
  await submitSessionPrompt({
    spaceId: run.spaceId,
    sessionId: notify.sessionId,
    userId: run.userUuid,
    clientMessageId: `machine-run:${run.id}:completion`,
    content: [{
      type: "text",
      text: formatCommandEndedMessage({
        subject: typeof machine === "string" ? `Command on ${machine}` : "Command on a machine",
        command: runCommand(run),
        exitCode: result.exitCode,
        output: result.output,
        truncated: result.truncated,
        termination: result.termination,
      }),
    }],
    source: WAKE_SOURCE,
    intent: "steer",
    context: { kind: "background_bash_task", taskRunId: run.id },
    accessMode: "full_access",
  });
}
