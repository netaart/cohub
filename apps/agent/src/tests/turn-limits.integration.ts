import assert from "node:assert/strict";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { mock, test } from "node:test";

test("only configured limits apply and removing the file disables both limits", async (t) => {
  const root = await mkdtemp(join(tmpdir(), "cohub-turn-limits-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  const dir = join(root, "platform", ".cohub", "agent");
  await mkdir(dir, { recursive: true });
  const file = join(dir, "concurrency.yaml");
  mock.module("../env.js", { exports: { env: {
    PLATFORM_CONFIG_ROOT: root, AGENT_SESSION_LOCK_TTL_MS: 120_000, AGENT_SESSION_LOCK_RENEW_INTERVAL_MS: 30_000,
  } } });
  mock.module("../logger.js", { exports: { logger: { info() {}, warn() {} } } });
  const keys: string[] = [];
  mock.module("../redis.js", { exports: { redis: {
    set: async (key: string) => { keys.push(key); return "OK"; },
    eval: async (_script: string, _count: number, key: string) => { keys.push(key); return 1; },
  } } });
  const { acquireSessionLock } = await import("../session-lock.js");
  const { getTurnLimits, refreshTurnLimits } = await import("../turn-limits.js");
  await refreshTurnLimits();
  assert.deepEqual(getTurnLimits(), {});
  await writeFile(file, "global: 120");
  await refreshTurnLimits();
  assert.deepEqual(getTurnLimits(), { global: 120 });
  await writeFile(file, "perSpace: 1\nglobal: 5");
  await refreshTurnLimits();
  assert.deepEqual(getTurnLimits(), { perSpace: 1, global: 5 });
  await writeFile(file, "global: 0");
  await refreshTurnLimits();
  assert.deepEqual(getTurnLimits(), { perSpace: 1, global: 5 });
  await writeFile(file, "perSpace: 7");
  await refreshTurnLimits();
  assert.deepEqual(getTurnLimits(), { perSpace: 7 });
  await rm(file);
  await refreshTurnLimits();
  assert.deepEqual(getTurnLimits(), {});
  const lock = await acquireSessionLock("test", "space");
  assert.ok(lock && typeof lock !== "string");
  await lock.release();
  assert.deepEqual(keys, ["agent:session:test:lock", "agent:session:test:lock"]);
});
