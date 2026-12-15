import assert from "node:assert/strict";
import test from "node:test";
import { brokerSettings, queueLimit, renderMessage } from "../src/system/jobs/blender/dramatiq.js";

test("Dramatiq messages contain only task and attempt identifiers", () => {
  const task = crypto.randomUUID();
  const attempt = crypto.randomUUID();
  const now = Date.now();
  const message = renderMessage("renders", task, attempt, now);
  assert.deepEqual(message, {
    queue_name: "renders", actor_name: "render_blender", args: [],
    kwargs: { task_id: task, params: { attempt_id: attempt } },
    message_id: task, message_timestamp: now,
    options: { redis_message_id: attempt, max_age: queueLimit, max_retries: 0 },
  });
});

test("render queue and namespace are deployment settings", () => {
  assert.deepEqual(brokerSettings.parse({}), { BLENDER_NAMESPACE: "dramatiq", BLENDER_QUEUE: "cohub_blender" });
  assert.equal(brokerSettings.parse({ BLENDER_QUEUE: "gpu.blender" }).BLENDER_QUEUE, "gpu.blender");
  for (const key of ["BLENDER_NAMESPACE", "BLENDER_QUEUE"]) {
    for (const value of ["", "other:queue", "a b"]) assert.equal(brokerSettings.safeParse({ [key]: value }).success, false);
  }
});
