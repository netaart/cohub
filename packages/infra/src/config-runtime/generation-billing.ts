import { join } from "node:path";
import { parse } from "yaml";
import { createPlatformConfigFile } from "./platform-config-file.js";

const CONFIG_PATH = join("platform", ".cohub", "billing", "generation-reserves.yaml");

type ReserveRule = { reserveUsd: number; usdPerSecond?: ReadonlyMap<string, number> };

export type GenerationBillingConfig = {
  reserves: ReadonlyMap<string, ReserveRule>;
};

const EMPTY_CONFIG: GenerationBillingConfig = { reserves: new Map() };

function isRecord(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === "object" && !Array.isArray(value);
}

export function parseGenerationBillingConfig(rawText: string): GenerationBillingConfig {
  const parsed = parse(rawText) as unknown;
  if (parsed === null || parsed === undefined) return EMPTY_CONFIG;
  if (!isRecord(parsed)) throw new Error("Generation billing config must be an object");
  if (parsed.schema !== undefined && parsed.schema !== "cohub.generation.billing.v1") {
    throw new Error(`Unsupported generation billing config schema: ${String(parsed.schema)}`);
  }
  const models = parsed.models;
  if (models === undefined) return EMPTY_CONFIG;
  if (!isRecord(models)) throw new Error("Generation billing config models must be an object");

  const reserves = new Map<string, ReserveRule>();
  for (const [model, value] of Object.entries(models)) {
    const id = model.trim();
    if (!id) throw new Error("Generation billing config contains an empty model id");
    if (!isRecord(value)) {
      throw new Error(`Generation billing config for ${id} must be an object`);
    }
    const reserveUsd = value.reserveUsd;
    if (typeof reserveUsd !== "number" || !Number.isFinite(reserveUsd) || reserveUsd <= 0) {
      throw new Error(`Generation billing config reserveUsd for ${id} must be a positive number`);
    }
    let usdPerSecond: Map<string, number> | undefined;
    if (value.usdPerSecond !== undefined) {
      if (!isRecord(value.usdPerSecond) || !Object.keys(value.usdPerSecond).length) {
        throw new Error(`Expected a resolution to USD per second map for ${id}`);
      }
      usdPerSecond = new Map();
      for (const [resolution, rate] of Object.entries(value.usdPerSecond)) {
        if (!resolution.trim() || typeof rate !== "number" || !Number.isFinite(rate) || rate <= 0) {
          throw new Error(`Invalid resolution or USD per second for ${id}`);
        }
        usdPerSecond.set(resolution.trim().toLowerCase(), rate);
      }
    }
    reserves.set(id, { reserveUsd: Number(reserveUsd.toFixed(8)), usdPerSecond });
  }
  return { reserves };
}

export function resolveGenerationBillingReserve(
  config: GenerationBillingConfig,
  model: string,
  parameters?: Record<string, unknown>,
  referenceSeconds?: number,
): number | null {
  const rule = config.reserves.get(model.trim());
  if (!rule) return null;
  const { resolution, duration } = parameters ?? {};
  const rate = typeof resolution === "string" && rule.usdPerSecond?.get(resolution.trim().toLowerCase());
  const seconds = duration === -1 ? referenceSeconds : duration;
  return rate && typeof seconds === "number" && Number.isFinite(seconds) && seconds > 0
    ? Number((rate * seconds).toFixed(8))
    : rule.reserveUsd;
}

const file = createPlatformConfigFile({ path: CONFIG_PATH, parse: parseGenerationBillingConfig, empty: EMPTY_CONFIG });

/**
 * Never throws: a broken config must not block non-whitelisted models. On error it reports and keeps the
 * last valid config, or no whitelist (the original post-success charge path) if none was loaded yet.
 */
export const loadGenerationBillingConfig = file.load;
export const clearGenerationBillingConfigCache = file.clear;
