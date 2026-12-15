import { loadAgentConcurrency, type AgentConcurrency } from "@cohub/infra/config-runtime";
import { env } from "./env.js";
import { logger } from "./logger.js";

let current: AgentConcurrency | undefined;

export function getTurnLimits(): Readonly<AgentConcurrency> {
  return current ?? {};
}

// Read the published file outside the job path, before the Worker starts and on changes.
export async function refreshTurnLimits() {
  const limits = await loadAgentConcurrency(env.PLATFORM_CONFIG_ROOT, (error) => {
    logger.warn("[AgentWorker] Failed to load platform Agent concurrency", error);
  });
  if (current && current.perSpace === limits.perSpace && current.global === limits.global) return;
  current = limits;
  logger.info("[AgentWorker] Turn limits", {
    perSpace: limits.perSpace ?? "unlimited",
    global: limits.global ?? "unlimited",
  });
}
