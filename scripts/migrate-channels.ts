import { migrateChannels } from "../apps/api/src/channel-migration.js";
import { syncListeners } from "../apps/api/src/channel-listeners.js";
import { connections } from "../apps/api/src/connections.js";
import { db } from "../apps/api/src/db/index.js";
import { redisCommandClient } from "../apps/api/src/redis.js";

/**
 * Moves channels (v2.user_channels) into connections. Run it with the API's environment:
 *   npx tsx scripts/migrate-channels.ts --dry-run
 *   npx tsx scripts/migrate-channels.ts
 * Run it once, right after deploying the release that reads connections: channels are not listened on in between.
 * Channels it could not move are listed with the reason; their owners connect them again. Safe to repeat.
 */
async function main() {
  const dryRun = process.argv.includes("--dry-run");
  const outcomes = await migrateChannels({ db, connections, redis: redisCommandClient, dryRun });
  for (const outcome of outcomes) {
    if (outcome.result !== "already") console.log(`${outcome.result.padEnd(8)} ${outcome.provider.padEnd(8)} ${outcome.channelId}${outcome.detail ? `  ${outcome.detail}` : ""}`);
  }
  const count = (result: string) => outcomes.filter((outcome) => outcome.result === result).length;
  console.log(`\n${outcomes.length} channels: ${count("migrated")} ${dryRun ? "to migrate" : "migrated"}, ${count("merged")} merged, ${count("already")} already moved, ${count("skipped")} skipped, ${count("failed")} failed`);
  if (!dryRun) console.log("listeners:", await syncListeners());
  return count("failed") > 0 ? 1 : 0;
}

main().then((code) => process.exit(code), (error) => {
  console.error(error);
  process.exit(1);
});
