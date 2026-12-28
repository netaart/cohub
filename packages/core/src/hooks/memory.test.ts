import assert from "node:assert/strict";
import { test } from "node:test";
import { drizzle } from "drizzle-orm/pglite";
import { createTestDatabase } from "../../../../scripts/test/database.mjs";
import { loadHookMemory } from "./memory.js";
import type { PromptHookRef } from "./prompt.js";

test("a stale hook cannot restore a cleared choice", async t => {
  const client = await createTestDatabase();
  t.after(() => client.close());
  const db = drizzle(client) as unknown as Parameters<typeof loadHookMemory>[0];
  const actor = { sessionId: crypto.randomUUID(), spaceId: crypto.randomUUID(), userId: "alice" };
  await client.query("INSERT INTO v2.space_sessions (id, space_id) VALUES ($1, $2)", [actor.sessionId, actor.spaceId]);
  const hook: PromptHookRef = { scope: "space", definition: {
    schema: "cohub.space-hook.v1", path: ".cohub/hooks/cost.yml", event: "generation.submit", action: "run", stateVersion: 1,
  } };
  const load = () => loadHookMemory(db, actor, [hook], async () => [], { warn() {} });
  const first = await load();
  first.stage(hook, { state: { limit: 5 } });
  await first.commit();
  const stale = await load();
  assert.deepEqual(stale.read(hook).state, { limit: 5 });
  const clear = await load();
  clear.stage(hook, { state: null });
  await clear.commit();
  stale.stage(hook, { state: { limit: 9 } });
  await stale.commit();
  assert.equal((await load()).read(hook).state, null);
});
