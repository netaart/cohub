import assert from "node:assert/strict";
import { test } from "node:test";
import { resampleModelStatusHeartbeats } from "./model-status-heartbeats.js";

test("keeps sample weighting when combining heartbeats", () => {
  const windowStart = "2026-07-29T08:30:00.000Z";
  const result = resampleModelStatusHeartbeats(
    [
      { start: windowStart, success_rate: 0, sample_count: 1 },
      {
        start: "2026-07-29T08:32:00.000Z",
        success_rate: 100,
        sample_count: 3,
      },
    ],
    windowStart,
    8 * 60,
  );

  assert.equal(result?.length, 96);
  assert.equal(result?.[0], 75);
});

test("leaves explicit no-data heartbeats empty instead of treating them as outages", () => {
  const windowStart = "2026-07-29T08:30:00.000Z";
  const result = resampleModelStatusHeartbeats(
    [
      { start: windowStart, has_data: false, success_rate: 0 },
      {
        start: "2026-07-29T08:46:00.000Z",
        has_data: true,
        success_rate: 100,
      },
    ],
    windowStart,
    24 * 60,
  );

  assert.equal(result?.[0], null);
  assert.equal(result?.[1], 100);
});
