import assert from "node:assert/strict";
import { after, mock, test } from "node:test";
import { sandboxModMountPlan } from "@cohub/core/space-mods";
import { drizzle } from "drizzle-orm/pglite";
import { createTestDatabase } from "../../../scripts/test/database.mjs";
import { getSystemJobHandler } from "../src/system/registry.js";

const client = await createTestDatabase();
after(() => client.close());
const stops: string[] = [];
const pods: string[] = [];
mock.module("../src/db.js", { exports: { db: drizzle(client) } });
mock.module("../src/redis.js", { exports: { redisCommandClient: {
  set: async () => "OK", eval: async () => 1,
  publish: async (_: string, raw: string) => stops.push(JSON.parse(raw).turnId),
} } });
const refreshed: string[] = [];
mock.module("../src/system/sandbox-infra.js", { exports: { refreshSandboxMods: async (id: string) => refreshed.push(id), sandboxInfra: {
  deletePod: async ({ podName }: { podName: string }) => pods.push(podName),
  waitForPodDeleted: async () => true,
} } });
mock.module("../src/realtime-events.js", { exports: { dispatchTaskCreated: async () => {}, dispatchTaskUpdated: async () => {} } });
mock.module("../src/tasks/generation-session.js", { exports: { failGenerationSession: async () => {} } });
mock.module("../src/tasks/turn-speech.js", { exports: { settleTurnSpeechTask: async () => {} } });
const released: string[] = [];
mock.module("../src/generation-billing.js", { exports: {
  generationReserveHolds: {},
  releaseSuspendedGeneration: async (id: string) => released.push(id),
} });
const { SPACE_SUSPENSION_JOB } = await import("../src/system/space-suspensions.js");
const { registerTask, getTaskHandler } = await import("../src/tasks/registry.js");

test("a suspended Mod replaces only live cloud consumers and remounts on restoration", async () => {
  const run = getSystemJobHandler(SPACE_SUSPENSION_JOB);
  assert.ok(run);
  const source = crypto.randomUUID();
  const consumer = crypto.randomUUID();
  const mounted = JSON.stringify({ modMounts: [{ modSpaceId: source }] });
  await client.exec(`
    INSERT INTO v2.spaces (id, user_uuid, name) VALUES ('${source}', 'mod', 'Source'), ('${consumer}', 'mod', 'Consumer'),
      (gen_random_uuid(), 'mod', 'Local'), (gen_random_uuid(), 'mod', 'Idle');
    INSERT INTO v2.space_mods (space_id, mod_space_id, mount_slug, created_by) VALUES ('${consumer}', '${source}', 'example', 'mod');
    INSERT INTO v2.space_sandboxes (space_id, provider, status, meta)
      SELECT id, CASE WHEN name = 'Local' THEN 'local' ELSE 'cloud' END,
        CASE WHEN name = 'Idle' THEN 'stopped' ELSE 'running' END, '${mounted}'::jsonb
      FROM v2.spaces WHERE user_uuid = 'mod' AND id <> '${source}';
    UPDATE v2.spaces SET suspended_at = now() WHERE id = '${source}';
  `);
  await run({} as never);
  assert.deepEqual(refreshed, [consumer]);
  await client.query(`UPDATE v2.space_sandboxes SET status = 'error', meta = meta || '{"recoverySource":"mod_suspension"}'::jsonb WHERE space_id = $1`, [consumer]);
  await run({} as never);
  assert.deepEqual(refreshed, [consumer, consumer]);
  const plan = () => sandboxModMountPlan(drizzle(client) as never, consumer);
  const blocked = await plan();
  assert.deepEqual(blocked, { enabledMods: [], suspendedModIds: [source] });
  await client.query("UPDATE v2.space_sandboxes SET status = 'running', meta = $1 WHERE space_id = $2", [JSON.stringify({ modMounts: [], suspendedModIds: blocked.suspendedModIds }), consumer]);
  await run({} as never);
  assert.deepEqual(refreshed, [consumer, consumer]);
  await client.query("UPDATE v2.spaces SET suspended_at = NULL WHERE id = $1", [source]);
  await run({} as never);
  assert.deepEqual(refreshed, [consumer, consumer, consumer]);
  assert.equal((await plan()).enabledMods[0]?.modSpaceId, source);
  await client.query("UPDATE v2.space_sandboxes SET meta = $1 WHERE space_id = $2", [mounted, consumer]);
});

test("cron ticks are skipped during suspension and resume without replay", async () => {
  const spaceId = crypto.randomUUID();
  const data = { spaceId, cronJobId: crypto.randomUUID(), userId: "scheduler", data: {} };
  const name = "scheduled_test";
  let calls = 0;
  registerTask(name, async () => ({ calls: ++calls }));
  const run = getTaskHandler(name);
  assert.ok(run);
  const tick = () => run({ name, id: crypto.randomUUID(), data, attemptsMade: 0 } as never);
  await client.query("INSERT INTO v2.spaces (id, user_uuid, name, suspended_at) VALUES ($1, 'scheduler', 'Cron', now())", [spaceId]);
  assert.deepEqual(await tick(), { skipped: "space_suspended" });
  assert.equal(calls, 0);
  await client.query("UPDATE v2.spaces SET suspended_at = null WHERE id = $1", [spaceId]);
  assert.deepEqual(await tick(), { calls: 1 });
});

test("suspension cancels queued turns, aborts running agents and stops only the suspended cloud sandbox", async () => {
  const run = getSystemJobHandler(SPACE_SUSPENSION_JOB);
  assert.ok(run);
  const id = crypto.randomUUID();
  const turn = crypto.randomUUID();
  const generation = crypto.randomUUID();
  const task = crypto.randomUUID();
  await client.exec(`
    INSERT INTO v2.spaces (id, user_uuid, name, suspended_at) VALUES ('${id}', 'owner', 'Paused', now()), (gen_random_uuid(), 'owner', 'Active', null);
    INSERT INTO v2.space_sandboxes (space_id, status, pod_name) SELECT id, 'running', name FROM v2.spaces WHERE user_uuid = 'owner';
    INSERT INTO v2.session_turns (id, space_id, session_id, sequence, status, user_content) VALUES
      ('${turn}', '${id}', gen_random_uuid(), 1, 'running', '[]'),
      (gen_random_uuid(), '${id}', gen_random_uuid(), 1, 'queued', '[]');
    INSERT INTO v2.session_turns (id, space_id, session_id, sequence, status, user_content, execution_kind)
      VALUES ('${generation}', '${id}', gen_random_uuid(), 1, 'queued', '[]', 'direct_generation');
    INSERT INTO v2.task_runs (id, job_id, task_type, space_id, turn_id, payload)
      VALUES ('${task}', '${task}', 'generation', '${id}', '${generation}', '{}');
  `);
  await run({} as never);
  assert.deepEqual(stops, [turn]);
  assert.deepEqual(pods, ["Paused"]);
  assert.deepEqual(released, [task]);
  assert.deepEqual((await client.query(`SELECT status FROM v2.session_turns WHERE id <> '${turn}'`)).rows, [{ status: "cancelled" }, { status: "cancelled" }]);
  assert.deepEqual((await client.query(`SELECT status FROM v2.space_sandboxes WHERE space_id = '${id}'`)).rows, [{ status: "stopped" }]);
  await client.query("UPDATE v2.spaces SET suspended_at = null WHERE id = $1", [id]);
  await run({} as never);
  assert.deepEqual(stops, [turn]);
  assert.deepEqual(pods, ["Paused"]);
});
