import assert from "node:assert/strict";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { loadAgentConcurrency } from "./agent-concurrency.js";

test("only published platform limits apply, invalid edits keep the last valid pair", async (t) => {
  const root = await mkdtemp(join(tmpdir(), "cohub-limits-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  const errors: unknown[] = [];
  const load = () => loadAgentConcurrency(root, (error) => errors.push(error));
  const user = join(root, "users", "owner", ".cohub", "agent");
  await mkdir(user, { recursive: true });
  await writeFile(join(user, "concurrency.yaml"), "global: 999");
  assert.deepEqual(await load(), {});
  const dir = join(root, "platform", ".cohub", "agent");
  await mkdir(dir, { recursive: true });
  const file = join(dir, "concurrency.yaml");
  await writeFile(file, "perSpace: 4\nglobal: 100");
  assert.deepEqual(await load(), { perSpace: 4, global: 100 });
  const invalid = ["null", "perSpace: 1\nglobal: 0", "global: -1", "global: 1.5", "global: '8'", "perSession: 1", "global: ["];
  for (const text of invalid) {
    await writeFile(file, text);
    assert.deepEqual(await load(), { perSpace: 4, global: 100 });
  }
  assert.equal(errors.length, invalid.length);
  await writeFile(file, "global: 200");
  assert.deepEqual(await load(), { global: 200 });
  await writeFile(file, "  # global: 200\n# perSpace: 5\n");
  assert.deepEqual(await load(), {});
  await writeFile(file, "{}");
  assert.deepEqual(await load(), {});
  await writeFile(file, "perSpace: 5");
  assert.deepEqual(await load(), { perSpace: 5 });
  await writeFile(file, "");
  assert.deepEqual(await load(), {});
  await writeFile(file, "global: 200");
  assert.deepEqual(await load(), { global: 200 });
  await rm(file);
  assert.deepEqual(await load(), {});
  await writeFile(file, "global: false");
  assert.deepEqual(await load(), {});
  assert.equal(errors.length, invalid.length + 1);
});
