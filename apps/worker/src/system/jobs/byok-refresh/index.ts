import {
  BYOK_REFRESH_JOB,
  BYOK_REFRESH_LEAD_MS,
  createByokSecretBox,
  createByokVault,
  listByokProvidersDueForRefresh,
  publishByokProvidersChanged,
} from "@cohub/core/byok";
import { createLogger } from "@cohub/infra/logging";
import { refreshByokProvider } from "@cohub/model-runtime/byok";
import { REALTIME_OUTBOUND_CHANNEL } from "@cohub/protocol/realtime";
import { config } from "../../../config.js";
import { db } from "../../../db.js";
import { redisCommandClient } from "../../../redis.js";
import { registerSystemJob } from "../../registry.js";

const logger = createLogger({ serviceName: "cohub-worker" });
const BATCH_SIZE = 200;

const vault = createByokVault(db, createByokSecretBox(config.appEncryptionKey), {
  onSignInRequired: (userId) => {
    void publishByokProvidersChanged(db, userId, (event) => redisCommandClient.publish(REALTIME_OUTBOUND_CHANNEL, JSON.stringify(event)))
      .catch((error) => logger.warn("[BYOK] failed to publish provider change", { userId, error }));
  },
});

registerSystemJob(BYOK_REFRESH_JOB, async () => {
  const due = await listByokProvidersDueForRefresh(db, new Date(Date.now() + BYOK_REFRESH_LEAD_MS), BATCH_SIZE);
  let refreshed = 0;
  let failed = 0;
  for (const provider of due) {
    try {
      if (await refreshByokProvider(vault, provider, BYOK_REFRESH_LEAD_MS)) refreshed += 1;
    } catch (error) {
      failed += 1;
      logger.warn("[BYOK] token refresh failed", { providerId: provider.id, kind: provider.kind, error: error instanceof Error ? error.message : String(error) });
    }
  }
  return { due: due.length, refreshed, failed };
});
