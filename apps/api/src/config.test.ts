import assert from "node:assert/strict";
import { test } from "node:test";
import { isHostAllowedBySuffix } from "./config.js";

const DEFAULT_SUFFIXES = [".cohub.run", ".cohub.live"];

test("isHostAllowedBySuffix accepts the bare domain and subdomains case-insensitively", () => {
  for (const host of ["cohub.run", "cohub.live", "apps.cohub.run", "s-abc-3000.cohub.live", "COHUB.RUN", "Works.Cohub.Live"]) {
    assert.equal(isHostAllowedBySuffix(host, DEFAULT_SUFFIXES), true, host);
  }
  for (const suffixes of [["cohub.live"], [".cohub.live"]]) {
    assert.equal(isHostAllowedBySuffix("cohub.live", suffixes), true);
    assert.equal(isHostAllowedBySuffix("s-1-3000.cohub.live", suffixes), true);
  }
});

test("isHostAllowedBySuffix rejects unrelated hosts and suffix lookalikes", () => {
  for (const host of ["notcohub.run", "cohub.run.evil.example", "evilcohub.run", "example.com"]) {
    assert.equal(isHostAllowedBySuffix(host, DEFAULT_SUFFIXES), false, host);
  }
});
