import { createByokSecretBox, createByokVault, publishByokProvidersChanged } from "@cohub/core/byok";
import { REALTIME_OUTBOUND_CHANNEL } from "@cohub/protocol/realtime";
import { db } from "./db.js";
import { env } from "./env.js";
import { logger } from "./logger.js";
import { redis } from "./redis.js";

export const byokVault = createByokVault(db, createByokSecretBox(env.APP_ENCRYPTION_KEY), {
  onSignInRequired: (userId) => {
    void publishByokProvidersChanged(db, userId, (event) => redis.publish(REALTIME_OUTBOUND_CHANNEL, JSON.stringify(event)))
      .catch((error) => logger.warn(`[BYOK] failed to publish provider change userId=${userId}:`, error));
  },
});
