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
import { discoverByokModels, refreshByokProvider } from "@cohub/model-runtime/byok";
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

async function refreshTokens() {
  const due = await listByokProvidersDueForRefresh(db, new Date(Date.now() + BYOK_REFRESH_LEAD_MS), BATCH_SIZE);
  let refreshed = 0;
  let failed = 0;
  for (const provider of due) {
    try {
      if (await refreshByokProvider(vault, provider, BYOK_REFRESH_LEAD_MS)) refreshed += 1;
    } catch (error) {
      failed += 1;
      logger.warn("[BYOK] token refresh failed", { providerId: provider.id, kind: provider.kind, error: message(error) });
    }
  }
  return { due: due.length, refreshed, failed };
}

async function syncModels() {
  const due = await listByokProvidersDueForModelSync(db, new Date(Date.now() - BYOK_MODEL_SYNC_INTERVAL_MS), BATCH_SIZE);
  let changed = 0;
  let failed = 0;
  for (const provider of due) {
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
  return { due: due.length, changed, failed };
}

registerSystemJob(BYOK_REFRESH_JOB, async () => {
  const tokens = await refreshTokens();
  const models = await syncModels();
  return { tokens, models };
});
