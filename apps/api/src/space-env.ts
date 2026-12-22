import { createSpaceEnvBox, updateSpaceEnv, type SpaceEnvChange } from "@cohub/core/space-env";
import { spaceEnv, spaces } from "@cohub/db";
import { sql } from "drizzle-orm";
import { config } from "./config.js";
import { db } from "./db/index.js";

export const spaceEnvBox = createSpaceEnvBox(config.appEncryptionKey);

class DryRun extends Error {
  constructor(readonly change: SpaceEnvChange | null) {
    super("dry run");
  }
}

export async function backfillSpaceEnv(options: { dryRun?: boolean } = {}) {
  const legacy = await db.select({ id: spaces.id }).from(spaces)
    .where(sql`jsonb_typeof(${spaces.meta}->'extraEnv') = 'array' and jsonb_array_length(${spaces.meta}->'extraEnv') > 0`);
  const stored = await db.selectDistinct({ id: spaceEnv.spaceId }).from(spaceEnv);
  const spaceIds = [...new Set([...legacy, ...stored].map((row) => row.id))];

  const report = { spaces: spaceIds.length, repaired: [] as string[], written: 0, deleted: 0 };
  for (const spaceId of spaceIds) {
    const result = await db.transaction(async (tx) => {
      const change = await updateSpaceEnv(tx, spaceEnvBox, { spaceId, actor: null, validate: false }, (current) => current);
      if (options.dryRun) throw new DryRun(change);
      return change;
    }).catch((error: unknown) => {
      if (error instanceof DryRun) return error.change;
      throw error;
    });
    if (!result || (result.written === 0 && result.deleted === 0)) continue;
    report.repaired.push(spaceId);
    report.written += result.written;
    report.deleted += result.deleted;
  }
  return report;
}
