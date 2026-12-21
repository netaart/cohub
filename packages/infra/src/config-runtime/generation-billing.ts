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
        throw new Error(`Expected a non-empty USD per second map for ${id}`);
      }
      usdPerSecond = new Map();
      for (const [key, rate] of Object.entries(value.usdPerSecond)) {
        if (!key.trim() || typeof rate !== "number" || !Number.isFinite(rate) || rate <= 0) {
          throw new Error(`Invalid output pricing key or USD per second for ${id}`);
        }
        usdPerSecond.set(key.trim().toLowerCase(), rate);
      }
    }
    reserves.set(id, { reserveUsd: Number(reserveUsd.toFixed(8)), usdPerSecond });
  }
  return { reserves };
}

export function resolveGenerationBillingReserve(
  config: GenerationBillingConfig,
  model: string,
  videoParameters?: Record<string, unknown>,
): number | null {
  const rule = config.reserves.get(model.trim());
  if (!rule) return null;
  const { resolution, mode, duration } = videoParameters ?? {};
  const rates = rule.usdPerSecond;
  if (!rates || typeof duration !== "number" || !Number.isFinite(duration) || duration <= 0) return rule.reserveUsd;

  const lookup = (key: unknown) => typeof key === "string" ? rates.get(key.trim().toLowerCase()) : undefined;
  const rate = lookup(resolution) ?? lookup(mode) ?? rates.get("default");
  return rate === undefined ? rule.reserveUsd : Number((rate * duration).toFixed(8));
}

const file = createPlatformConfigFile({ path: CONFIG_PATH, parse: parseGenerationBillingConfig, empty: EMPTY_CONFIG });

/** Keep the last valid rules on a parse error. Missing rules use the standard admission policy. */
export const loadGenerationBillingConfig = file.load;
export const clearGenerationBillingConfigCache = file.clear;
