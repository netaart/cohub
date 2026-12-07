import assert from "node:assert/strict";
import { test } from "node:test";
import {
	__resetSpaceGenerationLeaseForTests,
	acquireSpaceGeneration,
	getSpaceGenerationLeaseCount,
	releaseSpaceGeneration,
} from "../lib/features/session-chat/space-generation-lease.ts";

function recordResets() {
	const resets: string[] = [];
	__resetSpaceGenerationLeaseForTests((id) => {
		resets.push(id);
	});
	return resets;
}

test("only the last host leaving a space resets it, independently per space", () => {
	const resets = recordResets();
	acquireSpaceGeneration("space-a");
	acquireSpaceGeneration("space-a");
	acquireSpaceGeneration("space-b");
	assert.equal(getSpaceGenerationLeaseCount("space-a"), 2);
	releaseSpaceGeneration("space-a");
	assert.equal(getSpaceGenerationLeaseCount("space-a"), 1);
	assert.deepEqual(resets, []);
	releaseSpaceGeneration("space-a");
	assert.equal(getSpaceGenerationLeaseCount("space-a"), 0);
	assert.deepEqual(resets, ["space-a"]);
	assert.equal(getSpaceGenerationLeaseCount("space-b"), 1);
	releaseSpaceGeneration("space-b");
	assert.deepEqual(resets, ["space-a", "space-b"]);
});

test("empty ids, releases without an acquire and extra releases are no-ops", () => {
	const resets = recordResets();
	acquireSpaceGeneration("");
	releaseSpaceGeneration("");
	releaseSpaceGeneration("never-acquired");
	assert.equal(getSpaceGenerationLeaseCount("never-acquired"), 0);
	assert.deepEqual(resets, []);

	acquireSpaceGeneration("space-a");
	releaseSpaceGeneration("space-a");
	// Extra releases (dispose after soft-clear, double dispose) must not reset again.
	releaseSpaceGeneration("space-a");
	releaseSpaceGeneration("space-a");
	assert.equal(getSpaceGenerationLeaseCount("space-a"), 0);
	assert.deepEqual(resets, ["space-a"]);
});
