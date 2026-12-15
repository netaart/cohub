import assert from "node:assert/strict";
import { mkdtemp, mkdir, readFile, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { BLENDER_RENDER, blenderRenderSchema } from "@cohub/protocol/task";
import { AllocationRejected, containerRequest, machineProfile, providerData } from "../src/blender/autodl.js";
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

test("only explicit allocation refusals can release a slot without reconciliation", () => {
  for (const code of [400, 401, 403, 422]) assert.throws(() => providerData(code, null, true), AllocationRejected);
  assert.throws(() => providerData(200, { code: "BadRequest" }, true), AllocationRejected);
  for (const code of [200, 408, 500, 502]) {
    assert.throws(() => providerData(code, null, true), /Unconfirmed/);
  }
  assert.throws(() => providerData(403, null, false), /Unconfirmed/);
});

test("the GPU command is fixed and the allocation cannot reuse tenant disks", () => {
  const profile = machineProfile.parse({ image: "blender", regions: ["westDC2"], cards: ["RTX 4090D"], maxPrice: 1880, cuda: 128 });
  const request = containerRequest("render", profile, "https://example.org/manifest?key=a&part=1");
  assert.equal(request.deployment_type, "Container");
  assert.equal(request.reuse_container, false);
  assert.equal(request.container_template.gpu_num, 1);
  assert.match(request.container_template.cmd, /^exec timeout -k 10s 2700s \/usr\/bin\/python3 \/opt\/render\/worker.py [a-zA-Z0-9_-]+$/);
});
