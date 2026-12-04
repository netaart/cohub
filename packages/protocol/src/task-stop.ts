import type { NativeTaskKey } from "./runtime/native.js";

export const TASK_RUN_STOP_CHANNEL = "pubsub:task:stop";
export const TASK_RUN_STOP_TTL_SECONDS = 7 * 60 * 60;
export const taskRunStopKey = (taskRunId: string) => `task:${taskRunId}:stop`;

export type TaskRunStopEvent = {
  taskRunId: string;
  spaceId: string;
  actorUserId: string;
  runtime?: NativeTaskKey;
  timestamp: number;
};
