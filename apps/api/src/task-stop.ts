import type { taskRuns } from "@cohub/db";
import { RUN_COMMAND_TASK_TYPE } from "@cohub/core/commands";
import { isLocalHarness, TASK_RUN_STOP_CHANNEL, TASK_RUN_STOP_TTL_SECONDS, taskRunStopKey, type NativeTaskKey, type TaskRunStopEvent } from "@cohub/protocol";
import { redisCommandClient } from "./redis.js";
import { getRuntimeRegistration } from "./runtime.js";

type TaskRun = typeof taskRuns.$inferSelect;

export class TaskStopError extends Error {
  constructor(readonly status: 409, message: string) { super(message); }
}

const record = (value: unknown): Record<string, unknown> => value && typeof value === "object" ? value as Record<string, unknown> : {};

function runtimeCommand(run: TaskRun): NativeTaskKey | null {
  const runtime = record(record(run.payload.data).runtime);
  const { harness, nativeSessionId, taskId } = runtime;
  return isLocalHarness(harness) && typeof nativeSessionId === "string" && typeof taskId === "string" ? { harness, nativeSessionId, taskId } : null;
}

export function backgroundCommandSession(run: TaskRun): string | null {
  const origin = record(record(run.payload.data).origin);
  return run.taskType === RUN_COMMAND_TASK_TYPE && origin.kind === "bash_tool_call" && run.spaceId && run.sessionId ? run.sessionId : null;
}

export async function stopBackgroundCommand(run: TaskRun, actorUserId: string): Promise<void> {
  if (run.status !== "pending" && run.status !== "running") throw new TaskStopError(409, "The command has already ended");
  const runtime = runtimeCommand(run);
  if (runtime) {
    const registration = await getRuntimeRegistration(run.spaceId ?? "");
    if (!registration) throw new TaskStopError(409, "The Runtime running this command is offline; reconnect it to stop the command");
    if (!registration.client?.taskStop) throw new TaskStopError(409, "The Runtime running this command cannot stop it; update the Cohub CLI");
  }
  const event: TaskRunStopEvent = { taskRunId: run.id, spaceId: run.spaceId ?? "", actorUserId, ...(runtime ? { runtime } : {}), timestamp: Date.now() };
  const raw = JSON.stringify(event);
  // Kept, so a command still queued stops as it starts.
  await redisCommandClient.set(taskRunStopKey(run.id), raw, "EX", TASK_RUN_STOP_TTL_SECONDS);
  await redisCommandClient.publish(TASK_RUN_STOP_CHANNEL, raw);
}
