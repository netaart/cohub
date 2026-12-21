import assert from "node:assert/strict";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import {
  loadGenerationBillingConfig,
  parseGenerationBillingConfig,
  resolveGenerationBillingReserve,
} from "./generation-billing.js";

test("generation billing config parses reserve caps and rejects invalid values", () => {
  const config = parseGenerationBillingConfig(`
schema: cohub.generation.billing.v1
models:
  seedance-2-0:
    reserveUsd: 12.5
  seedance-2-5:
    reserveUsd: 20
`);
  assert.equal(resolveGenerationBillingReserve(config, "seedance-2-0"), 12.5);
  assert.equal(resolveGenerationBillingReserve(config, "seedance-2-5"), 20);
  assert.equal(resolveGenerationBillingReserve(config, "other"), null);
  assert.throws(() => parseGenerationBillingConfig("models: { seedance: { reserveUsd: 0 } }"));
  assert.throws(() => parseGenerationBillingConfig("models: { seedance: { reserveUsd: 'x' } }"));
  assert.equal(parseGenerationBillingConfig("models: {}").reserves.size, 0);
});

test("video holds use the output rate by resolution, mode or default, with a fixed fallback", () => {
  const config = parseGenerationBillingConfig(`
models:
  clip: { reserveUsd: 2, usdPerSecond: { 480p: 0.1, 1080p: 0.4 } }
  motion: { reserveUsd: 3, usdPerSecond: { pro: 0.2, default: 0.1 } }
`);
  const reserve = (model: string, parameters: Record<string, unknown>) => resolveGenerationBillingReserve(config, model, parameters);
  assert.equal(reserve("clip", { resolution: "480P", duration: 5 }), 0.5);
  assert.equal(reserve("clip", { resolution: "1080p", duration: 45 }), 18);
  assert.equal(reserve("clip", { resolution: "1080p", duration: -1 }), 2);
  assert.equal(reserve("clip", { resolution: "unknown", duration: 15 }), 2);
  assert.equal(reserve("motion", { mode: "PRO", duration: 5 }), 1);
  assert.equal(reserve("motion", { duration: 5 }), 0.5);
  assert.equal(reserve("motion", {}), 3);
  assert.throws(() => parseGenerationBillingConfig("models: { video: { reserveUsd: 2, usdPerSecond: { 720p: -1 } } }"));
});

test("an invalid generation billing config keeps the last valid rules", async () => {
  const root = await mkdtemp(join(tmpdir(), "generation-billing-"));
  try {
    const dir = join(root, "platform", ".cohub", "billing");
    await mkdir(dir, { recursive: true });
    const errors: unknown[] = [];
    const load = () => loadGenerationBillingConfig(root, (error) => errors.push(error));
    assert.equal((await load()).reserves.size, 0);

    await writeFile(join(dir, "generation-reserves.yaml"), "models: { seedance-2-0: { reserveUsd: 15 } }");
    assert.equal(resolveGenerationBillingReserve(await load(), "seedance-2-0"), 15);

    await writeFile(join(dir, "generation-reserves.yaml"), "models: { seedance-2-0: { reserveUsd: -1 } }  ");
    assert.equal(resolveGenerationBillingReserve(await load(), "seedance-2-0"), 15);
    assert.equal(errors.length, 1);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
