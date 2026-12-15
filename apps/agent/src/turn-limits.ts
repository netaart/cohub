import { loadAgentConcurrency, type AgentConcurrency } from "@cohub/infra/config-runtime";
import { env } from "./env.js";
import { logger } from "./logger.js";

const defaults = { perSpace: env.AGENT_SPACE_CONCURRENCY, global: env.AGENT_GLOBAL_CONCURRENCY };
let current: AgentConcurrency | undefined;

export function getTurnLimits(): Readonly<AgentConcurrency> {
  return current ?? defaults;
}

// Read the published file outside the job path, before the Worker starts and on changes.
export async function refreshTurnLimits() {
  const overrides = await loadAgentConcurrency(env.PLATFORM_CONFIG_ROOT, (error) => {
    logger.warn("[AgentWorker] Failed to load platform Agent concurrency", error);
  });
  const limits = { ...defaults, ...overrides };
  if (current?.perSpace === limits.perSpace && current.global === limits.global) return;
  current = limits;
  logger.info("[AgentWorker] Turn limits", limits);
}
