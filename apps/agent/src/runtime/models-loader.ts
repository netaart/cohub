import { readFile } from "node:fs/promises";
import {
  createCachedModelsConfig,
  getUserModelsRedisKey,
  MODELS_CACHE_TTL_SEC,
  parseCachedModelsConfig,
  parseModelsConfig,
  PLATFORM_MODELS_REDIS_KEY,
  resolveRuntimeModelsConfig,
  type CachedModelsConfig,
  type ModelsConfig,
} from "@cohub/infra/config-runtime/models";
import { listByokRuntimeProviders } from "@cohub/core/byok";
import { loadSpaceModModelLayers } from "@cohub/core/space-mods";
import { withByokProviders } from "@cohub/model-runtime/byok";
import { db } from "../db.js";
import { logger } from "../logger.js";
import { redis } from "../redis.js";
import { getAgentCheckpointCacheRoot, getAgentPlatformModelsPath, getAgentUserModelsPath } from "./paths.js";

async function loadModelsFromFile(input: {
  modelsPath: string;
  redisKey: string;
  allowMissing: boolean;
}): Promise<CachedModelsConfig> {
  try {
    const rawText = await readFile(input.modelsPath, "utf-8");
    const content = parseModelsConfig(rawText);
    const cached = createCachedModelsConfig({ rawText, content });
    await redis.set(input.redisKey, JSON.stringify(cached), "EX", MODELS_CACHE_TTL_SEC);
    return cached;
  } catch (error) {
    const code = typeof error === "object" && error !== null && "code" in error
      ? String((error as { code?: unknown }).code)
      : undefined;
    if (code !== "ENOENT" || !input.allowMissing) throw error;
    const cached = createCachedModelsConfig({ content: null });
    await redis.set(input.redisKey, JSON.stringify(cached), "EX", MODELS_CACHE_TTL_SEC);
    return cached;
  }
}

async function loadCachedModels(input: {
  redisKey: string;
  modelsPath: string;
  allowMissing: boolean;
}): Promise<ModelsConfig | null> {
  const cached = await redis.get(input.redisKey);
  if (cached) {
    try {
      const parsed = parseCachedModelsConfig(cached);
      if (parsed) return parsed.content;
    } catch {
      // ignore cache parse errors and fall back to file
    }
  }

  return (await loadModelsFromFile(input)).content;
}

export async function loadPlatformModelsConfig(): Promise<ModelsConfig | null> {
  return loadCachedModels({ redisKey: PLATFORM_MODELS_REDIS_KEY, modelsPath: getAgentPlatformModelsPath(), allowMissing: false });
}

export async function loadRuntimeModelsConfigs(
  userId?: string | null,
  spaceId?: string | null,
): Promise<ModelsConfig[]> {
  const modsPromise = loadSpaceModModelLayers(db, spaceId, {
    checkpointCacheRoot: getAgentCheckpointCacheRoot(),
    warn: (message) => logger.warn(`[Models] ${message}`),
  });
  const platform = await loadPlatformModelsConfig();

  const trimmedUserId = userId?.trim();
  const [user, byok, mods] = await Promise.all([
    trimmedUserId
      ? loadCachedModels({
          redisKey: getUserModelsRedisKey(trimmedUserId),
          modelsPath: getAgentUserModelsPath(trimmedUserId),
          allowMissing: true,
        })
      : null,
    trimmedUserId ? listByokRuntimeProviders(db, trimmedUserId) : [],
    modsPromise,
  ]);

  const resolved = resolveRuntimeModelsConfig({ platform, mods, user });
  return [withByokProviders(resolved, { platform, providers: byok })];
}
