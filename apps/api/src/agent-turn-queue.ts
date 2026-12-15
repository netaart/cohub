import { COHUB_AGENT_TURNS_QUEUE, defaultJobRetention } from "@cohub/infra/bullmq";
import { AGENT_TURN_JOB_NAME, type AgentTurnJobData, agentWakeupOptions, createAgentTurnsQueue } from "@cohub/infra/agent-queue";
import type { JobsOptions } from "bullmq";
import { config } from "./config.js";

export const AGENT_TURN_QUEUE_NAME = COHUB_AGENT_TURNS_QUEUE;
export { AGENT_TURN_JOB_NAME, type AgentTurnJobData };
export const AGENT_SESSION_FORK_JOB_NAME = "agent_session_fork";

export type AgentSessionForkJobData = {
  spaceId: string;
  sessionId: string;
  parentSessionId: string;
  anchorTurnId: string;
  anchorSequence: number;
  anchorEntryId?: string | null;
  requestId?: string | null;
  trace?: Record<string, unknown>;
};

export type AgentJobData = AgentTurnJobData | AgentSessionForkJobData;

export const agentTurnQueue = createAgentTurnsQueue<AgentJobData>(config.bullmqRedisUrl, "cohub-api-agent-turns");

export async function enqueueAgentTurnJob(
  data: AgentTurnJobData,
  options: JobsOptions = {},
) {
  return agentTurnQueue.add(AGENT_TURN_JOB_NAME, data, {
    ...agentWakeupOptions(data.sessionId, options.jobId),
    ...options,
  });
}

export async function enqueueAgentSessionForkJob(
  data: AgentSessionForkJobData,
  options: JobsOptions = {},
) {
  return agentTurnQueue.add(AGENT_SESSION_FORK_JOB_NAME, data, {
    jobId: `agent-session-fork-${data.sessionId}-${data.anchorEntryId ?? data.anchorTurnId}`,
    attempts: 3,
    backoff: { type: "fixed", delay: 1000 },
    ...defaultJobRetention,
    ...options,
  });
}
