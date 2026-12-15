import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { existsSync } from "node:fs";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test, type TestContext } from "node:test";
import { setTimeout as wait } from "node:timers/promises";
import { agentWakeupOptions } from "@cohub/infra/agent-queue";
import { Queue, Worker } from "bullmq";
import { Redis } from "ioredis";
import { turnCapacity } from "../turn-capacity.js";

// Opt in with COHUB_TEST_ALLOW_NETWORK=1 and redis-server on PATH. Never use a shared database.
const redisTest = { skip: process.env.COHUB_TEST_ALLOW_NETWORK !== "1", timeout: 10_000 };

async function startRedis(t: TestContext) {
  const dir = await mkdtemp(join(tmpdir(), "cohub-turns-"));
  const path = join(dir, "redis.sock");
  const server = spawn("redis-server", ["--port", "0", "--unixsocket", path, "--save", "", "--dir", dir]);
  t.after(async () => {
    if (server.kill()) await once(server, "exit");
    await rm(dir, { recursive: true, force: true });
  });
  await once(server, "spawn");
  for (let i = 0; i < 200 && !existsSync(path); i++) await wait(10);
  assert.ok(existsSync(path), "Redis socket unavailable");
  return path;
}

test("delayed wakeups coalesce but new prompts racing completion keep one wakeup", redisTest, async (t) => {
  const connection = { path: await startRedis(t) };
  const queue = new Queue("turns", { connection });
  const worker = new Worker("turns", null, { connection });
  try {
    const add = (prompt: string) => queue.add("agent_turns", { prompt }, agentWakeupOptions("session"));
    await add("first");
    const first = await worker.getNextJob("a", { block: false });
    await first.moveToDelayed(Date.now() + 60_000, "a");
    await add("while delayed");
    assert.equal(await queue.getDelayedCount(), 1);
    assert.equal(await queue.getWaitingCount(), 0);
    await first.promote();
    const retry = await worker.getNextJob("b", { block: false });
    assert.equal(retry.id, first.id);
    assert.equal(retry.attemptsMade, 0);
    await add("after empty check");
    await add("latest");
    await retry.moveToCompleted(null, "b", false);
    const next = await worker.getNextJob("c", { block: false });
    assert.equal(next.data.prompt, "latest");
    await next.moveToCompleted(null, "c", false);
    assert.equal(await queue.getWaitingCount(), 0);
  } finally {
    await worker.close();
    await queue.close();
  }
});

test("Redis atomically limits competing workers and fences expired owners", redisTest, async (t) => {
  const path = await startRedis(t);
  const clients: Redis[] = [];
  t.after(() => { for (const client of clients) client.disconnect(); });
  for (let i = 0; i < 4; i++) {
    const client = new Redis({ path, lazyConnect: true, retryStrategy: () => 20 });
    clients.push(client);
  }
  await Promise.all(clients.map((client) => client.ping()));
  const slot = (space: string, id: number, ttl = 5000) => {
    const client = clients[id % clients.length];
    assert.ok(client);
    return turnCapacity(client, space, String(id), ttl);
  };
  const attempts = Array.from({ length: 64 }, (_, i) => slot("a", i));
  const outcomes = await Promise.all(attempts.map((attempt) => attempt.acquire(8, 192)));
  const admitted = attempts.filter((_, i) => outcomes[i] === null);
  assert.equal(admitted.length, 8);
  assert.equal(outcomes.filter((scope) => scope === "space").length, 56);
  const rest = Array.from({ length: 200 }, (_, i) => slot(`other-${i}`, 100 + i));
  const global = await Promise.all(rest.map((attempt) => attempt.acquire(8, 192)));
  assert.equal(global.filter((scope) => scope === null).length, 184);
  assert.equal(global.filter((scope) => scope === "global").length, 16);
  const blocked = slot("d", 66);
  assert.equal(await blocked.acquire(8, 192), "global");
  assert.deepEqual(await Promise.all(admitted.map((attempt) => attempt.renew())), Array(8).fill(1));
  await Promise.all([...admitted, ...rest].map((attempt) => attempt.release()));
  assert.equal(await blocked.acquire(1, 1), null);
  await blocked.release();

  const one = slot("a", 70), two = slot("a", 71);
  assert.equal(await one.acquire(1, undefined), null);
  assert.equal(await two.acquire(1, undefined), "space");
  assert.equal(await blocked.acquire(1, undefined), null);
  await Promise.all([one.release(), blocked.release()]);
  assert.equal(await one.acquire(undefined, 2), null);
  assert.equal(await two.acquire(undefined, 2), null);
  assert.equal(await blocked.acquire(undefined, 2), "global");
  await Promise.all([one.release(), two.release()]);

  const abandoned = slot("a", 67, 50);
  assert.equal(await abandoned.acquire(1, 1), null);
  await wait(100);
  const successor = slot("a", 68);
  assert.equal(await successor.acquire(1, 1), null);
  assert.equal(await abandoned.renew(), 0);
  await abandoned.release();
  assert.equal(await blocked.acquire(1, 1), "global");
  assert.equal(await successor.renew(), 1);
  assert.equal(await abandoned.acquire(2, 2), null);
  await wait(100);
  assert.equal(await blocked.acquire(1, 1), "global", "a shorter lease cannot expire another worker's reservation");
  assert.equal(await successor.renew(), 1);
});
