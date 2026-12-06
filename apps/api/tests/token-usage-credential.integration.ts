import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { PGlite } from "@electric-sql/pglite";
import { pg_trgm } from "@electric-sql/pglite/contrib/pg_trgm";
import * as schema from "@cohub/db";
import { asc } from "drizzle-orm";
import { drizzle } from "drizzle-orm/pglite";

const migrations = join(dirname(fileURLToPath(import.meta.url)), "../drizzle/v2");
const client = new PGlite({ extensions: { pg_trgm } });
const db = drizzle(client, { schema });
const usage = schema.tokenUsageStatsHourly;
const journal = JSON.parse(readFileSync(join(migrations, "meta/_journal.json"), "utf8")) as { entries: Array<{ tag: string }> };
const migrate = async (tags: string[]) => {
  for (const tag of tags) await client.exec(readFileSync(join(migrations, `${tag}.sql`), "utf8").replaceAll("--> statement-breakpoint", ""));
};

const tags = journal.entries.map((entry) => entry.tag);
const credentialMigration = tags.indexOf("0090_token_usage_credential");
await migrate(tags.slice(0, credentialMigration));
const space = "00000000-0000-4000-8000-000000000001";
const session = "00000000-0000-4000-8000-00000000000a";
await client.exec(`INSERT INTO v2.token_usage_stats_hourly (bucket_start_at, user_id, space_id, session_id, harness, provider, model, total_tokens)
  VALUES ('2026-11-27T10:00:00Z', 'u', '${space}', '${session}', 'cohub', 'cohub', 'chat', 1),
         ('2026-11-27T10:00:00Z', 'u', '${space}', '${session}', 'claude', 'local', 'opus', 2)`);
await migrate(tags.slice(credentialMigration));

test("existing local Harness usage is migrated to user credentials", async () => {
  const rows = await db.select({ harness: usage.harness, credential: usage.credential }).from(usage).orderBy(asc(usage.harness));
  assert.deepEqual(rows, [{ harness: "claude", credential: "user" }, { harness: "cohub", credential: "platform" }]);
});
