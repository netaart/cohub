import { parse } from "yaml";
import { createPlatformConfigFile } from "./platform-config-file.js";

export type AgentConcurrency = { perSpace?: number; global?: number };

export const AGENT_CONCURRENCY_PATH = ".cohub/agent/concurrency.yaml";

export function parseAgentConcurrency(text: string): AgentConcurrency {
  const value: unknown = parse(text);
  if (value === null && text.split(/\r?\n/).every((line) => /^\s*(#.*)?$/.test(line))) return {};
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new Error("Agent concurrency config must be a mapping");
  }
  const limits: AgentConcurrency = {};
  for (const [key, limit] of Object.entries(value)) {
    if (key !== "perSpace" && key !== "global") throw new Error(`Unknown agent concurrency setting: ${key}`);
    if (!Number.isSafeInteger(limit) || limit < 1) throw new Error(`Agent concurrency ${key} must be a positive integer`);
    limits[key] = limit;
  }
  return limits;
}

const file = createPlatformConfigFile({
  path: `platform/${AGENT_CONCURRENCY_PATH}`,
  parse: parseAgentConcurrency,
  empty: {},
});

export const loadAgentConcurrency = file.load;
