import { DelayedError, type Job } from "bullmq";
import type { Span } from "@opentelemetry/api";
import { hasPendingAgentTurn, type ClaimResult } from "./batch.js";
import { env } from "./env.js";
import { logger } from "./logger.js";
import { enqueueAgentTurnJob, type AgentTurnJobData } from "./queue.js";
import type { CapacityLimit } from "./turn-capacity.js";

const busyAttempts = new Map<string, number>();

export function clearRetryState(data: AgentTurnJobData) {
  busyAttempts.delete(data.sessionId);
}

export async function deferTurnJob(job: Job<AgentTurnJobData>, scope: CapacityLimit | "session", span: Span) {
  // A stalled worker can leave only a running turn for claimNextTurnBatch to reconcile.
  if (job.attemptsStarted > 1) {
    try {
      if (!await hasPendingAgentTurn(job.data)) {
        clearRetryState(job.data);
        return { skipped: "noop" };
      }
    } catch (error) {
      logger.warn(`[Agent] failed to check queued turns sessionId=${job.data.sessionId}:`, error);
    }
  }
  const backoff = Math.min(10_000, 1000 * 2 ** (job.attemptsStarted - 1));
  const delayMs = Math.round(backoff * (0.5 + Math.random() * 0.5));
  span.addEvent(scope === "session" ? "agent.session_locked.deferred" : "agent.capacity.deferred", { scope, delayMs });
  await job.moveToDelayed(Date.now() + delayMs, job.token);
  return new DelayedError();
}

export async function retryBusyTurn(job: Job<AgentTurnJobData>, claim: Extract<ClaimResult, { kind: "busy" }>) {
  const { sessionId } = job.data;
  const attempt = busyAttempts.get(sessionId) ?? 0;
  busyAttempts.set(sessionId, attempt + 1);
  const delay = Math.min(env.AGENT_BUSY_RETRY_MAX_DELAY_MS, env.AGENT_BUSY_RETRY_BASE_DELAY_MS * 2 ** Math.min(attempt, 12));
  await enqueueAgentTurnJob({ ...job.data, reason: "retry" }, {
    jobId: `agent-session-retry-session_busy-${sessionId}-${Math.max(1, Math.ceil(Date.now() / delay))}`,
    delay,
  });
  if (delay >= env.AGENT_BUSY_RETRY_MAX_DELAY_MS) {
    logger.warn(`[Agent] session busy retry delayed sessionId=${sessionId} activeTurnId=${claim.activeTurnId} delayMs=${delay}`);
  }
  return {
    skipped: "session_busy", retryInMs: delay, jobId: job.id ?? null,
    activeTurnId: claim.activeTurnId, activeStatus: claim.activeStatus, activeUpdatedAt: claim.activeUpdatedAt?.toISOString() ?? null,
  };
}
