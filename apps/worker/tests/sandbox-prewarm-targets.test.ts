import assert from "node:assert/strict";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import type { V1ConfigMap } from "@kubernetes/client-node";
import { reconcilePrewarmTargets } from "../src/sandbox-prewarm-targets.js";

test("prewarm targets publish only used scheduling fields and preserve the last good map until deletion", async (t) => {
  const root = await mkdtemp(join(tmpdir(), "cohub-prewarm-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  const dir = join(root, "platform/.cohub/sandbox");
  await mkdir(dir, { recursive: true });
  const path = join(dir, "placements.yaml");
  await writeFile(path, `
pools:
  default: {nodeSelector: {pool: standard}, requestRatio: 0.25}
  heavy: {nodeSelector: {pool: heavy}, tolerations: []}
  unused: {nodeSelector: {pool: unused}}
users: {owner: heavy}
`);
  let map: V1ConfigMap = { metadata: { resourceVersion: "1" } };
  let updates = 0;
  const sync = () => reconcilePrewarmTargets({
    async readNamespacedConfigMap(target) {
      assert.deepEqual(target, { namespace: "cohub", name: "sandbox-prewarm-targets" });
      return map;
    },
    async replaceNamespacedConfigMap({ body }) {
      assert.equal(body.metadata?.resourceVersion, map.metadata?.resourceVersion);
      updates++;
      map = body;
      return map;
    },
  }, "cohub", root);

  await sync();
  assert.deepEqual(map.data, { "pools.json": JSON.stringify([
    { name: "default", nodeSelector: { pool: "standard" } },
    { name: "heavy", nodeSelector: { pool: "heavy" }, tolerations: [] },
  ]) });
  await sync();
  await writeFile(path, "users: {owner: missing}");
  await assert.rejects(sync(), /placements.yaml/);
  assert.equal(updates, 1);
  await rm(path);
  await sync();
  assert.deepEqual(map.data, { "pools.json": "[]" });
});
