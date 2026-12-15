import assert from "node:assert/strict";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { mock, test } from "node:test";

test("published settings override only the specified deployment defaults and can be rolled back", async (t) => {
  const root = await mkdtemp(join(tmpdir(), "cohub-turn-limits-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  const dir = join(root, "platform", ".cohub", "agent");
  await mkdir(dir, { recursive: true });
  const file = join(dir, "concurrency.yaml");
  mock.module("../env.js", { exports: { env: {
    PLATFORM_CONFIG_ROOT: root, AGENT_SPACE_CONCURRENCY: 3, AGENT_GLOBAL_CONCURRENCY: 80,
  } } });
  mock.module("../logger.js", { exports: { logger: { info() {}, warn() {} } } });
  const { getTurnLimits, refreshTurnLimits } = await import("../turn-limits.js");
  await refreshTurnLimits();
  assert.deepEqual(getTurnLimits(), { perSpace: 3, global: 80 });
  await writeFile(file, "global: 120");
  await refreshTurnLimits();
  assert.deepEqual(getTurnLimits(), { perSpace: 3, global: 120 });
  await writeFile(file, "perSpace: 1\nglobal: 5");
  await refreshTurnLimits();
  assert.deepEqual(getTurnLimits(), { perSpace: 1, global: 5 });
  await writeFile(file, "global: 0");
  await refreshTurnLimits();
  assert.deepEqual(getTurnLimits(), { perSpace: 1, global: 5 });
  await rm(file);
  await refreshTurnLimits();
  assert.deepEqual(getTurnLimits(), { perSpace: 3, global: 80 });
});
