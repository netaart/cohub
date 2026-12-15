import assert from "node:assert/strict";
import { mkdtemp, mkdir, readFile, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { BLENDER_RENDER, blenderRenderSchema } from "@cohub/protocol/task";
import { brokerSettings, queueLimit, renderMessage } from "../src/blender/dramatiq.js";
import { inspectInputs, publishOutput, readVersion } from "../src/blender/files.js";
import { sanitizeTaskRunPricingForViewer } from "../src/task-run-privacy.js";

test("only explicit Space files and bounded Cycles settings enter a render", () => {
  const scene = "models/vase.blend";
  assert.deepEqual(blenderRenderSchema.parse({ scene }), { scene, first: 1, assets: [] });
  assert.equal(blenderRenderSchema.parse({ scene, first: 0, last: 2399, output: "out/turn.mp4" }).first, 0);
  for (const invalid of [
    { scene: "../vase.blend" }, { scene: "/workspace/vase.blend" }, { assets: [".env"] },
    { assets: [scene] }, { assets: ["../../file"] }, { assets: ["models\\tex.png"] }, { script: "build.py" },
    { output: "movie.mp4" }, { first: 1, last: 2401 }, { last: 0 }, { last: 2, output: "frame.png" }, { samples: 0 },
  ]) assert.equal(blenderRenderSchema.safeParse({ scene, ...invalid }).success, false);
});

test("pin project paths, detect edits and never replace an existing output", { skip: process.platform !== "linux" }, async (t) => {
  const dir = await mkdtemp(join(tmpdir(), "blender-files-"));
  t.after(() => rm(dir, { recursive: true }));
  const root = join(dir, "workspace");
  await mkdir(root);
  await mkdir(join(root, "project"));
  const project = join(root, "project/scene.blend");
  const staged = join(dir, "result");
  await writeFile(project, await readFile(import.meta.filename));
  await symlink(dir, join(root, "outside"));
  await symlink(project, join(root, "link.blend"));
  const spec = blenderRenderSchema.parse({ scene: "project/scene.blend", output: "project/out.png" });
  const [version] = await inspectInputs(root, spec);
  assert.ok(version && version.bytes > 0);
  await assert.rejects(inspectInputs(root, { ...spec, scene: "link.blend" }));
  await assert.rejects(readVersion(root, spec.scene, async () => writeFile(project, "changed")), /changed/);
  await writeFile(staged, "first");
  await assert.rejects(publishOutput(root, "outside/out.png", staged));
  await publishOutput(root, "project/out.png", staged);
  await assert.rejects(publishOutput(root, "project/out.png", staged), { code: "EEXIST" });
  await assert.rejects(inspectInputs(root, spec), /already exists/);
  assert.equal(await readFile(join(root, "project/out.png"), "utf8"), "first");
});

test("task projections expose progress but no worker or input details", () => {
  const run = { taskType: BLENDER_RENDER, userUuid: "host", payload: { data: { files: ["project/scene.blend"] } },
    result: { phase: "completed", done: 4, total: 4, output: "turn.mp4", attempt: crypto.randomUUID() } };
  const visible = sanitizeTaskRunPricingForViewer(run, "host");
  assert.deepEqual(visible.payload, { type: BLENDER_RENDER });
  assert.deepEqual(visible.result, { phase: "completed", total: 4, done: 4, output: "turn.mp4" });
  for (const user of ["guest", "host"]) {
    assert.deepEqual(sanitizeTaskRunPricingForViewer(run, user, { canViewSpaceData: user !== "host" }).result,
      { phase: "completed", done: 4, total: 4 });
  }
});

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
