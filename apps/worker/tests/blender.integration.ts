import assert from "node:assert/strict";
import { execFile, spawn } from "node:child_process";
import { once } from "node:events";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { promisify } from "node:util";
import { Redis } from "ioredis";
import { brokerSettings, RenderBroker } from "../src/system/jobs/blender/dramatiq.js";

test("a render host runs one worker and claims one message at a time", async (t) => {
  const url = new URL(process.env.BLENDER_REDIS_URL ?? "");
  assert.equal(url.hostname, "127.0.0.1", "Use a disposable local Redis");
  const redis = new Redis(url.href, { maxRetriesPerRequest: 1 });
  t.after(() => redis.disconnect());
  const settings = brokerSettings.parse({ BLENDER_NAMESPACE: `test_${crypto.randomUUID()}`, BLENDER_QUEUE: "render_test" });
  const queue = `${settings.BLENDER_NAMESPACE}:${settings.BLENDER_QUEUE}`;
  const broker = new RenderBroker(redis, settings);
  const task = crypto.randomUUID();
  const id = crypto.randomUUID();
  const attempt = broker.attempt(task, id);
  const deadline = Date.now() + 60_000;
  await assert.rejects(attempt.enqueue({}, Date.now() - 1), /expired/);
  const submissions = await Promise.all([attempt.enqueue({}, deadline), attempt.enqueue({}, deadline)]);
  assert.equal(submissions.filter(Boolean).length, 1);
  const manifest = await redis.get(`${settings.BLENDER_NAMESPACE}:render:${task}:${id}:manifest`);
  assert.equal(manifest, "{}");
  const scratch = await mkdtemp(join(tmpdir(), "blender-worker-"));
  t.after(() => rm(scratch, { recursive: true }));
  const cwd = new URL("../../blender/", import.meta.url);
  const env = { PATH: process.env.PATH, TMPDIR: scratch, BLENDER_SCRATCH: scratch, BLENDER_REDIS_URL: url.href, ...settings };
  const second = broker.attempt(crypto.randomUUID(), crypto.randomUUID());
  await second.enqueue({}, deadline);
  await promisify(execFile)("python3", ["check_capacity.py"], { cwd, env });
  await second.revoke();
  assert.deepEqual(await redis.lrange(queue, 0, -1), [id]);
  await attempt.revoke();
  assert.equal(await redis.llen(queue), 0);
  assert.equal(await redis.hlen(`${queue}.msgs`), 0);
  assert.equal(await attempt.progress(), null);

  const worker = spawn("dramatiq", ["worker:broker", "--processes", "1", "--threads", "1"], {
    cwd, env, stdio: "inherit",
  });
  const exited = once(worker, "exit");
  t.after(async () => {
    worker.kill();
    await exited;
  });
  const invalid = broker.attempt(task, crypto.randomUUID());
  await invalid.enqueue({ spec: { scene: "scene.blend", first: 1 }, inputs: [{ path: "../outside", parts: [] }] }, deadline);
  await t.waitFor(async () => {
    assert.deepEqual(await invalid.progress(), { phase: "failed", done: 0 });
    assert.equal(await redis.hlen(`${queue}.msgs`), 0);
  }, { timeout: 15_000, interval: 100 });
  await assert.rejects(promisify(execFile)("python3", ["worker.py"], { cwd, env }), /BlockingIOError/);
  assert.equal(await invalid.enqueue({}, deadline), false);
  assert.equal(await redis.llen(queue), 0);
  await invalid.revoke();
});
