import { createSpaceEnvBox, listSpaceEnv } from "@cohub/core/space-env";
import { SYSTEM_ENV_KEY_SET } from "@cohub/protocol/sandbox";
import { db } from "../db.js";
import { env } from "../env.js";
import { logger } from "../logger.js";

const box = createSpaceEnvBox(env.APP_ENCRYPTION_KEY);

export async function loadSpaceEnvSnapshot(spaceId: string): Promise<Readonly<Record<string, string>>> {
  const entries = await listSpaceEnv(db, box, spaceId, {
    onUnreadable: (name, error) => logger.error("[SpaceEnv] cannot decrypt env", { spaceId, name, error }),
  });
  const snapshot: Record<string, string> = {};
  for (const { name, value } of entries) {
    if (!SYSTEM_ENV_KEY_SET.has(name)) snapshot[name] = value;
  }
  return snapshot;
}
