import {
  BYOK_MODEL_SYNC_INTERVAL_MS,
  BYOK_REFRESH_JOB,
  BYOK_REFRESH_LEAD_MS,
  byokProviderAudience,
  createByokSecretBox,
  createByokVault,
  listByokProvidersDueForModelSync,
  listByokProvidersDueForRefresh,
  publishByokProvidersChanged,
  saveByokModels,
} from "@cohub/core/byok";
import { createLogger } from "@cohub/infra/logging";
import { discoverByokModels, refreshByokProvider, type ByokRuntimeProvider } from "@cohub/model-runtime/byok";
import { REALTIME_OUTBOUND_CHANNEL } from "@cohub/protocol/realtime";
import { config } from "../../../config.js";
import { db } from "../../../db.js";
import { redisCommandClient } from "../../../redis.js";
import { registerSystemJob } from "../../registry.js";

const logger = createLogger({ serviceName: "cohub-worker" });
const BATCH_SIZE = 200;
const DISCOVERY_TIMEOUT_MS = 15_000;

const publish = (userIds: string[]) => {
  void publishByokProvidersChanged(db, userIds, (event) => redisCommandClient.publish(REALTIME_OUTBOUND_CHANNEL, JSON.stringify(event)))
    .catch((error) => logger.warn("[BYOK] failed to publish provider change", { userIds, error }));
};

const vault = createByokVault(db, createByokSecretBox(config.appEncryptionKey), { onChanged: publish });

const message = (error: unknown) => error instanceof Error ? error.message : String(error);

/** Every due provider, a page at a time. */
async function* pages(list: (page: { limit: number; after?: string }) => Promise<ByokRuntimeProvider[]>) {
  let after: string | undefined;
  for (;;) {
    const page = await list({ limit: BATCH_SIZE, after });
    yield* page;
    if (page.length < BATCH_SIZE) return;
    after = page.at(-1)?.id;
  }
}

async function refreshTokens() {
  const before = new Date(Date.now() + BYOK_REFRESH_LEAD_MS);
  let due = 0;
  let refreshed = 0;
  let failed = 0;
  for await (const provider of pages((page) => listByokProvidersDueForRefresh(db, before, page))) {
    due += 1;
    try {
      if (await refreshByokProvider(vault, provider, BYOK_REFRESH_LEAD_MS)) refreshed += 1;
    } catch (error) {
      failed += 1;
      logger.warn("[BYOK] token refresh failed", { providerId: provider.id, kind: provider.kind, error: message(error) });
    }
  }
  return { due, refreshed, failed };
}

async function syncModels() {
  const before = new Date(Date.now() - BYOK_MODEL_SYNC_INTERVAL_MS);
  let due = 0;
  let changed = 0;
  let failed = 0;
  for await (const provider of pages((page) => listByokProvidersDueForModelSync(db, before, page))) {
    due += 1;
    try {
      const credential = await vault.read(provider);
      if (!credential) continue;
      const models = await discoverByokModels(provider.kind, credential, AbortSignal.timeout(DISCOVERY_TIMEOUT_MS));
      if (await saveByokModels(db, provider.id, models)) {
        changed += 1;
        publish(await byokProviderAudience(db, provider.id));
      }
    } catch (error) {
      failed += 1;
      logger.warn("[BYOK] model discovery failed", { providerId: provider.id, kind: provider.kind, error: message(error) });
    }
  }
  return { due, changed, failed };
}

registerSystemJob(BYOK_REFRESH_JOB, async () => {
  const tokens = await refreshTokens();
  const models = await syncModels();
  return { tokens, models };
});
