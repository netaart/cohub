import { createLogger } from "@cohub/infra/logging";
import { Hono } from "hono";
import {
  DEFAULT_CONTEXT_WINDOW,
  flattenModelsCatalog,
  resolveModelsConfigContext,
  toPublicModelCatalogEntry,
  type ModelCatalogEntry,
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
import { loadPlatformModelsConfig, loadUserModelsConfig } from "../llm/models.js";
import { priceModelListing } from "../model-offers.js";
import { db } from "../db/index.js";
import { config } from "../config.js";
import { getOptionalAuth, authzDenied } from "../lib/middleware.js";
import { hasPermission } from "../permissions.js";

const logger = createLogger({ serviceName: "cohub-api" });
const MULTIMODAL_MODEL_TYPE = "multimodal";
const DECISION_MODEL_TYPE = "decision";

async function fetchModelsCatalog(userId: string | null, spaceId?: string | null): Promise<ModelCatalogEntry[]> {
  const [platform, user, byok, mods] = await Promise.all([
    loadPlatformModelsConfig(),
    userId ? loadUserModelsConfig(userId) : null,
    userId ? listByokRuntimeProviders(db, userId) : [],
    loadSpaceModModelLayers(db, spaceId, {
      checkpointCacheRoot: config.checkpointCacheRoot,
      warn: (message) => logger.warn(`[models] ${message}`),
    }),
  ]);
  if (!platform) throw new Error("Models catalog file not found");

  const resolved = withByokProviders(
    resolveModelsConfigContext({ platform, mods, user }),
    { platform, providers: byok },
  );
  return flattenModelsCatalog(resolved).map(toPublicModelCatalogEntry).map((entry) => entry.model.contextWindow === undefined
    ? { ...entry, model: { ...entry.model, contextWindow: DEFAULT_CONTEXT_WINDOW, contextWindowSource: "default" } }
    : entry);
}

const router = new Hono();

router.get("/", async (c) => {
  const user = getOptionalAuth(c);
  const userId = user?.uuid ?? null;
  const listed = (hidden: unknown) => userId !== null || hidden !== true;

  try {
    const modelType = c.req.query("modelType");
    if (modelType === MULTIMODAL_MODEL_TYPE) {
      // Price full declarations: `providers` conditions match the adapter type the public view strips.
      const declarations = (await loadGenerationDeclarations(userId)).filter((model) => listed(model.hidden));
      const offers = await priceModelListing(userId, declarations, (model) => ({
        usageType: resolveGenerationUsageType(model.category),
        model: model.model,
        provider: model.adapter?.type ?? null,
        modelDiscounts: true,
      }));
      return c.json({ models: declarations.map((model, index) => ({ ...toPublicGenerationDeclaration(model), ...offers[index] })) });
    }
    if (modelType === DECISION_MODEL_TYPE) {
      const models = toPublicDecisionModels(await loadDecisionModels(userId))
        .filter((model) => model.default || listed(model.hidden));
      const offers = await priceModelListing(userId, models, (model) => ({
        usageType: COHUB_BILLING_USAGE_TYPES.generationDecision,
        model: model.id,
        provider: model.provider,
      }));
      return c.json({ models: models.map((model, index) => ({ ...model, offer: offers[index]?.offer ?? null })) });
    }

    const spaceId = c.req.query("spaceId")?.trim() || null;
    if (spaceId && !(await hasPermission(user, "space.view", { spaceId }))) return authzDenied(c);

    const catalog = (await fetchModelsCatalog(userId, spaceId)).filter((entry) => listed(entry.model.hidden));
    const offers = await priceModelListing(userId, catalog, (entry) => ({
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
