import assert from "node:assert/strict";
import { test } from "node:test";
import { parseShard, planShards } from "./shards.mjs";

test("recorded time is packed longest first onto the lightest shard", () => {
  const timings = { a: 5, b: 4, c: 3, d: 2 };
  const shardOf = planShards(timings, 2);
  assert.deepEqual(Object.keys(timings).map(shardOf), [1, 2, 2, 1]);
});

test("units without a recorded time still land on a valid shard", () => {
  const shardOf = planShards({}, 3);
  for (const unit of ["apps/api/tests/new.integration.ts", "packages/core#src/**/*.test.ts"]) {
    assert.ok([1, 2, 3].includes(shardOf(unit)));
  }
});

test("shards must be numbered within their total", () => {
  assert.deepEqual(parseShard("2/3"), { index: 2, total: 3 });
  for (const value of ["0/3", "4/3", "3", ""]) {
    assert.throws(() => parseShard(value), /COHUB_TEST_SHARD/);
  }
});
