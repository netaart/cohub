import assert from "node:assert/strict";
import { test } from "node:test";
import { formatUsageDetail } from "../lib/format-usage.ts";

test("a local Turn's cost reads as an estimate that was not charged", () => {
	const usage = { output: 1000, cost: { total: 0.62 } };
	assert.doesNotMatch(formatUsageDetail(usage, "en"), /≈|not charged/);
	assert.match(
		formatUsageDetail(usage, "en", true),
		/Cost ≈\$0\.620 · Local run · estimated at Cohub prices · not charged$/,
	);
	assert.doesNotMatch(
		formatUsageDetail({ output: 1000 }, "en", true),
		/not charged/,
		"no cost, no note",
	);
});
