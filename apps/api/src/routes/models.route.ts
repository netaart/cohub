import { createLogger } from "@cohub/infra/logging";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { Hono } from "hono";
import {
  createCachedModelsConfig,
  flattenModelsCatalog,
  getUserModelsRedisKey,
  MODELS_CACHE_TTL_SEC,
  parseCachedModelsConfig,
  parseModelsConfig,
  PLATFORM_MODELS_REDIS_KEY,
  DEFAULT_CONTEXT_WINDOW,
  resolveModelsConfigContext,
  type CachedModelsConfig,
  type ModelCatalogEntry,
  type ModelsConfig,
} from "@cohub/infra/config-runtime/models";
import { listByokRuntimeProviders } from "@cohub/core/byok";
import { loadSpaceModModelLayers } from "@cohub/core/space-mods";
import { withByokProviders } from "@cohub/model-runtime/byok";
import { COHUB_BILLING_USAGE_TYPES, resolveGenerationUsageType } from "@cohub/billing";
import type { ModelOffer } from "@cohub/protocol";
import { toPublicGenerationDeclaration } from "@cohub/infra/config-runtime/generation-declarations";
import { toPublicDecisionModels } from "@cohub/infra/config-runtime/decisions";
import { loadDecisionModels } from "../decisions/models.js";
import { loadGenerationDeclarations } from "../generations/declarations.js";
import { priceModelListing } from "../model-offers.js";
import { db } from "../db/index.js";
import { config } from "../config.js";
import { useAuth, authzDenied } from "../lib/middleware.js";
import { hasPermission } from "../permissions.js";
import { redisCommandClient } from "../redis.js";


const logger = createLogger({ serviceName: "cohub-api" });
const PLATFORM_MODELS_PATH = join(config.platformConfigRoot, "platform", ".cohub", "models.json");
const MULTIMODAL_MODEL_TYPE = "multimodal";
const DECISION_MODEL_TYPE = "decision";
const getUserModelsPath = (userId: string) => join(config.platformConfigRoot, "users", userId, ".cohub", "models.json");

const inflightByKey = new Map<string, Promise<ModelsConfig | null>>();

async function loadModelsFromFile(input: {
  modelsPath: string;
  redisKey: string;
  allowMissing: boolean;
}): Promise<CachedModelsConfig> {
  let rawText: string;
  try {
    rawText = await readFile(input.modelsPath, "utf-8");
  } catch (error) {
    const code = typeof error === "object" && error !== null && "code" in error
      ? String((error as { code?: unknown }).code)
      : undefined;
    if (code === "ENOENT" && input.allowMissing) {
      const cached = createCachedModelsConfig({ content: null });
      await redisCommandClient.set(input.redisKey, JSON.stringify(cached), "EX", MODELS_CACHE_TTL_SEC);
      return cached;
    }
    if (code === "ENOENT") {
      throw new Error("Models catalog file not found");
    }
    throw error;
  }

  let content: ModelsConfig;
  try {
    content = parseModelsConfig(rawText);
  } catch (error) {
    if (error instanceof SyntaxError) throw new Error("Models catalog file is invalid JSON");
    throw error;
  }

  const cached = createCachedModelsConfig({ rawText, content });
  await redisCommandClient.set(input.redisKey, JSON.stringify(cached), "EX", MODELS_CACHE_TTL_SEC);
  return cached;
}

async function loadCachedModels(input: {
  redisKey: string;
  modelsPath: string;
  allowMissing: boolean;
}): Promise<ModelsConfig | null> {
  const inflight = inflightByKey.get(input.redisKey);
  if (inflight) return inflight;

  const promise = (async () => {
    const cached = await redisCommandClient.get(input.redisKey);
    if (cached) {
      try {
        const parsed = parseCachedModelsConfig(cached);
        if (parsed) return parsed.content;
      } catch {
        // ignore cache parse errors and fall back to file
      }
    }

    return (await loadModelsFromFile(input)).content;
  })();

  inflightByKey.set(input.redisKey, promise);
  try {
    return await promise;
  } finally {
    inflightByKey.delete(input.redisKey);
  }
}

async function fetchModelsCatalog(userId: string, spaceId?: string | null): Promise<ModelCatalogEntry[]> {
  const modsPromise = loadSpaceModModelLayers(db, spaceId, {
    checkpointCacheRoot: config.checkpointCacheRoot,
    warn: (message) => logger.warn(`[models] ${message}`),
  });
  const platformModels = await loadCachedModels({
    redisKey: PLATFORM_MODELS_REDIS_KEY,
    modelsPath: PLATFORM_MODELS_PATH,
    allowMissing: false,
  });
  if (!platformModels) throw new Error("Models catalog file not found");

  const [userModels, byok, mods] = await Promise.all([
    loadCachedModels({
      redisKey: getUserModelsRedisKey(userId),
      modelsPath: getUserModelsPath(userId),
      allowMissing: true,
    }),
    listByokRuntimeProviders(db, userId),
    modsPromise,
  ]);

  const resolved = withByokProviders(
    resolveModelsConfigContext({ platform: platformModels, mods, user: userModels }),
    { platform: platformModels, providers: byok },
  );
  return flattenModelsCatalog(resolved).map((entry) => entry.model.contextWindow === undefined
    ? { ...entry, model: { ...entry.model, contextWindow: DEFAULT_CONTEXT_WINDOW, contextWindowSource: "default" } }
    : entry);
}

const router = new Hono();

router.get("/", async (c) => {
  // Auth check outside try/catch so UnauthorizedError propagates to
  // Hono's onError handler (returns 401) instead of being mis-reported
  // as a catalog loading failure.
  const user = useAuth(c);
  if (user instanceof Response) return user;

  try {
    const modelType = c.req.query("modelType");
    if (modelType === MULTIMODAL_MODEL_TYPE) {
      // Price full declarations: `providers` conditions match the adapter type the public view strips.
      const declarations = await loadGenerationDeclarations(user.uuid);
      const offers = await priceModelListing(user.uuid, declarations, (model) => ({
        usageType: resolveGenerationUsageType(model.category),
        model: model.model,
        provider: model.adapter?.type ?? null,
        modelDiscounts: true,
      }));
      return c.json({ models: declarations.map((model, index) => ({ ...toPublicGenerationDeclaration(model), ...offers[index] })) });
    }
    if (modelType === DECISION_MODEL_TYPE) {
      const models = toPublicDecisionModels(await loadDecisionModels(user.uuid));
      const offers = await priceModelListing(user.uuid, models, (model) => ({
        usageType: COHUB_BILLING_USAGE_TYPES.generationDecision,
        model: model.id,
        provider: model.provider,
      }));
      return c.json({ models: models.map((model, index) => ({ ...model, offer: offers[index]?.offer ?? null })) });
    }

    const spaceId = c.req.query("spaceId")?.trim() || null;
    if (spaceId && !(await hasPermission(user, "space.view", { spaceId }))) return authzDenied(c);

    const catalog = await fetchModelsCatalog(user.uuid, spaceId);
    const offers = await priceModelListing(user.uuid, catalog, (entry) => ({
      usageType: COHUB_BILLING_USAGE_TYPES.generationLlm,
      model: entry.id,
      provider: entry.provider,
    }));
    const grouped: Record<string, Array<ModelCatalogEntry & { offer?: ModelOffer }>> = {};
    for (const [index, item] of catalog.entries()) {
      const offer = offers[index]?.offer;
      const entry = offer ? { ...item, offer } : item;
      let list = grouped[entry.provider];
      if (!list) {
        list = [];
        grouped[entry.provider] = list;
      }
      list.push(entry);
    }
    return c.json(grouped);
  } catch (error) {
    logger.error("[models] failed to load catalog", error);
    return c.json({ message: "failed to load models catalog" }, 502);
  }
});

export default router;
