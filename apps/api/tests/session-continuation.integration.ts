import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { PGlite } from "@electric-sql/pglite";
import { pg_trgm } from "@electric-sql/pglite/contrib/pg_trgm";
import { readSessionContinuation } from "@cohub/core/sessions";
import * as schema from "@cohub/db";
import { drizzle } from "drizzle-orm/pglite";

const migrations = join(dirname(fileURLToPath(import.meta.url)), "../drizzle/v2");
const client = new PGlite({ extensions: { pg_trgm } });
const db = drizzle(client, { schema });
const journal = JSON.parse(readFileSync(join(migrations, "meta/_journal.json"), "utf8")) as { entries: Array<{ tag: string }> };
for (const { tag } of journal.entries) await client.exec(readFileSync(join(migrations, `${tag}.sql`), "utf8").replaceAll("--> statement-breakpoint", ""));

const space = "00000000-0000-4000-8000-000000000001";
const session = "00000000-0000-4000-8000-00000000000a";
const fork = "00000000-0000-4000-8000-00000000000b";
const empty = "00000000-0000-4000-8000-00000000000c";
const none = { thinkingLevel: null, serviceTier: null, approvalMode: null };

const turns = (rows: string) => client.exec(`INSERT INTO v2.session_turns (session_id, space_id, sequence, intent, status, provider, model, meta, user_content) VALUES ${rows}`);
await turns(`
  ('${session}', '${space}', 1, 'followup', 'completed', 'mine', 'own', '{}', '[]'),
  ('${session}', '${space}', 2, 'compact', 'completed', 'cohub', 'summarizer', '{}', '[]'),
  ('${session}', '${space}', 3, 'followup', 'completed', 'openai', 'gpt-5-answered', '{"harness": "codex", "model": "gpt-5", "provider": "openai", "requestedThinkingLevel": "high", "approvalMode": "auto"}', '[]'),
  ('${session}', '${space}', 4, 'followup', 'completed', null, null, '{"intent": "shell_command"}', '[]'),
  ('${session}', '${space}', 5, 'followup', 'queued', null, null, '{}', '[]')`);
await client.exec(`INSERT INTO v2.session_turn_segments (session_id, ordinal, source_session_id, from_sequence, to_sequence) VALUES
  ('${fork}', 0, '${session}', 1, 3), ('${fork}', 1, '${fork}', 4, null)`);

const codex = { harness: "codex", model: "gpt-5", provider: "openai", thinkingLevel: "high", serviceTier: null, approvalMode: "auto" };

test("a cloud Session continues its newest model, past compactions and Turns without one", async () => {
  assert.deepEqual(await readSessionContinuation(db, session, null), { harness: "cohub", provider: "mine", model: "own", ...none });
  await turns(`('${session}', '${space}', 6, 'followup', 'queued', 'cohub', 'chat', '{"provider": "cohub", "model": "chat"}', '[]')`);
  assert.deepEqual(await readSessionContinuation(db, session, "cohub"), { harness: "cohub", provider: "cohub", model: "chat", ...none });
});

test("a local Harness continues its newest request and the approval mode last chosen on it", async () => {
  assert.deepEqual(await readSessionContinuation(db, session, "codex"), codex);
  await turns(`
    ('${session}', '${space}', 7, 'followup', 'queued', null, null, '{"harness": "codex"}', '[]'),
    ('${session}', '${space}', 8, 'followup', 'cancelled', 'cohub', 'withdrawn', '{"provider": "cohub", "model": "withdrawn"}', '[]')`);
  assert.deepEqual(await readSessionContinuation(db, session, null), { harness: "codex", model: null, provider: null, ...none, approvalMode: "auto" });
  assert.equal(await readSessionContinuation(db, empty, null), null);
});

test("a fork's first prompt continues its source up to the fork point", async () => {
  assert.deepEqual(await readSessionContinuation(db, fork, null), codex);
});
