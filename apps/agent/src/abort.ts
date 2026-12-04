import { Redis } from "ioredis";
import { env } from "./env.js";
import { redis } from "./redis.js";
import { createLogger } from "@cohub/infra/logging";
import { AGENT_TURN_ABORT_CHANNEL, TASK_RUN_STOP_CHANNEL, agentTurnAbortKey, taskRunStopKey, type AgentTurnAbortEvent, type TaskRunStopEvent } from "@cohub/protocol";

const logger = createLogger({ serviceName: "cohub-agent" });

const subscriber = new Redis(env.REDIS_URL, { disableClientInfo: true });

const commands = new Map<string, Set<AbortController>>();

export async function watchTaskStop(taskRunId: string, controller: AbortController): Promise<() => void> {
  const controllers = commands.get(taskRunId) ?? new Set<AbortController>();
  controllers.add(controller);
  commands.set(taskRunId, controllers);
  if (await redis.get(taskRunStopKey(taskRunId)).catch(() => null)) controller.abort();
  return () => {
    controllers.delete(controller);
    if (!controllers.size && commands.get(taskRunId) === controllers) commands.delete(taskRunId);
  };
}

function stopTask(raw: string) {
  try {
    const event = JSON.parse(raw) as TaskRunStopEvent;
    for (const controller of commands.get(event?.taskRunId) ?? []) controller.abort();
  } catch (error) {
    logger.warn("[AgentAbort] invalid task stop event", error);
  }
}

export async function subscribeAbortEvents(handler: (event: AgentTurnAbortEvent) => void) {
  await subscriber.subscribe(AGENT_TURN_ABORT_CHANNEL, TASK_RUN_STOP_CHANNEL);
  subscriber.on("message", (channel, raw) => {
    if (channel === TASK_RUN_STOP_CHANNEL) { stopTask(raw); return; }
    if (channel !== AGENT_TURN_ABORT_CHANNEL) return;
    try {
      const event = JSON.parse(raw) as AgentTurnAbortEvent;
      if (event?.turnId) handler(event);
    } catch (error) {
      logger.warn("[AgentAbort] invalid abort event", error);
    }
  });
}

export async function getAbortEvent(turnId: string): Promise<AgentTurnAbortEvent | null> {
  const raw = await redis.get(agentTurnAbortKey(turnId)).catch(() => null);
  if (!raw) return null;
  try {
    const event = JSON.parse(raw) as AgentTurnAbortEvent;
    return event?.turnId === turnId ? event : null;
  } catch {
    return null;
  }
}

export async function closeAbortSubscriber() {
  await subscriber.quit();
}
