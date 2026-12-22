import { createSpaceEnvBox, listSpaceEnv } from "@cohub/core/space-env";
import { SYSTEM_ENV_KEY_SET } from "@cohub/protocol/sandbox";
import { db } from "../db.js";
import { env } from "../env.js";
import { logger } from "../logger.js";

const box = createSpaceEnvBox(env.APP_ENCRYPTION_KEY);

export type SpaceEnvSnapshot = Readonly<{ values: Readonly<Record<string, string>>; secrets: Readonly<Record<string, string>> }>;

export async function loadSpaceEnvSnapshot(spaceId: string): Promise<SpaceEnvSnapshot> {
  const entries = await listSpaceEnv(db, box, spaceId, {
    onUnreadable: (name, error) => logger.error("[SpaceEnv] cannot decrypt env", { spaceId, name, error }),
  });
  const values: Record<string, string> = {};
  const secrets: Record<string, string> = {};
  for (const { name, value, secret } of entries) {
    if (SYSTEM_ENV_KEY_SET.has(name)) continue;
    values[name] = value;
    if (secret) secrets[name] = value;
  }
  return { values, secrets };
}
