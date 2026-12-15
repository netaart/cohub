import { parse } from "yaml";
import { createPlatformConfigFile } from "./platform-config-file.js";

export type AgentConcurrency = { perSpace: number; global: number };

function parseConfig(text: string): Partial<AgentConcurrency> {
  const value: unknown = parse(text);
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new Error("Agent concurrency config must be a mapping");
  }
  const limits: Partial<AgentConcurrency> = {};
  for (const [key, limit] of Object.entries(value)) {
    if (key !== "perSpace" && key !== "global") throw new Error(`Unknown agent concurrency setting: ${key}`);
    if (!Number.isSafeInteger(limit) || limit < 1) throw new Error(`Agent concurrency ${key} must be a positive integer`);
    limits[key] = limit;
  }
  if (!Object.keys(limits).length) throw new Error("Agent concurrency config is empty");
  return limits;
}

const file = createPlatformConfigFile({
  path: "platform/.cohub/agent/concurrency.yaml",
  parse: parseConfig,
  empty: {},
});

export const loadAgentConcurrency = file.load;
