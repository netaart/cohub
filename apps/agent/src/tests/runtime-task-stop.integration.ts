import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { mock, test } from "node:test";
import { TASK_RUN_STOP_CHANNEL, taskRunStopKey } from "@cohub/protocol";

const stored = new Map<string, string>();
let subscriber: EventEmitter | null = null;
class FakeRedis extends EventEmitter {
  constructor() { super(); subscriber = this; }
  async subscribe() {}
  async quit() {}
}
mock.module("ioredis", { namedExports: { Redis: FakeRedis } });
mock.module("../env.js", { exports: { env: {} } });
mock.module("../redis.js", { exports: { redis: { get: async (key: string) => stored.get(key) ?? null } } });
mock.module("../logger.js", { exports: { logger: { info() {}, warn() {}, debug() {}, error() {} } } });
const { subscribeAbortEvents, watchTaskStop } = await import("../abort.js");
await subscribeAbortEvents(() => {});

test("a background command stops when its Task is stopped, including before it started", async () => {
  const running = new AbortController(), other = new AbortController();
  const unwatch = await watchTaskStop("task-a", running);
  await watchTaskStop("task-b", other);
  subscriber?.emit("message", TASK_RUN_STOP_CHANNEL, JSON.stringify({ taskRunId: "task-a" }));
  assert.deepEqual([running.signal.aborted, other.signal.aborted], [true, false]);
  unwatch();

  stored.set(taskRunStopKey("task-c"), JSON.stringify({ taskRunId: "task-c" }));
  const queued = new AbortController();
  await watchTaskStop("task-c", queued);
  assert.equal(queued.signal.aborted, true, "a stop kept for a queued command applies as it starts");
});
