import assert from "node:assert/strict";
import { test } from "node:test";
import {
	createRuntimeStatusFreshness,
	RUNTIME_STATUS_DENIED_BACKOFF_MS,
	RUNTIME_STATUS_ERROR_BACKOFF_MS,
	RUNTIME_STATUS_MIN_INTERVAL_MS,
	RUNTIME_STATUS_UNAVAILABLE_BACKOFF_MS,
	runtimeStatusBackoffMs,
	shouldRequestRuntimeStatus,
} from "../lib/features/space/runtime-status-policy.ts";

test("probes run when never made, stale, past backoff or forced", () => {
	assert.equal(
		shouldRequestRuntimeStatus(createRuntimeStatusFreshness(), { now: 1_000 }),
		true,
	);

	const fresh = createRuntimeStatusFreshness();
	fresh.lastSuccessAt = 10_000;
	assert.equal(
		shouldRequestRuntimeStatus(fresh, {
			now: 10_000 + RUNTIME_STATUS_MIN_INTERVAL_MS - 1,
		}),
		false,
	);
	assert.equal(
		shouldRequestRuntimeStatus(fresh, {
			now: 10_000 + RUNTIME_STATUS_MIN_INTERVAL_MS,
		}),
		true,
	);

	const backingOff = createRuntimeStatusFreshness();
	backingOff.retryAt = 60_000;
	assert.equal(shouldRequestRuntimeStatus(backingOff, { now: 59_999 }), false);
	assert.equal(shouldRequestRuntimeStatus(backingOff, { now: 60_000 }), true);

	backingOff.lastSuccessAt = 10_000;
	assert.equal(
		shouldRequestRuntimeStatus(backingOff, { now: 11_000, force: true }),
		true,
	);
});

test("missing routes back off far longer than transient failures", () => {
	assert.equal(
		runtimeStatusBackoffMs(404),
		RUNTIME_STATUS_UNAVAILABLE_BACKOFF_MS,
	);
	assert.equal(
		runtimeStatusBackoffMs(405),
		RUNTIME_STATUS_UNAVAILABLE_BACKOFF_MS,
	);
	assert.equal(runtimeStatusBackoffMs(403), RUNTIME_STATUS_DENIED_BACKOFF_MS);
	assert.equal(runtimeStatusBackoffMs(401), RUNTIME_STATUS_DENIED_BACKOFF_MS);
	assert.equal(runtimeStatusBackoffMs(500), RUNTIME_STATUS_ERROR_BACKOFF_MS);
	assert.equal(runtimeStatusBackoffMs(null), RUNTIME_STATUS_ERROR_BACKOFF_MS);
	assert.ok(
		RUNTIME_STATUS_UNAVAILABLE_BACKOFF_MS > RUNTIME_STATUS_DENIED_BACKOFF_MS,
	);
	assert.ok(RUNTIME_STATUS_DENIED_BACKOFF_MS > RUNTIME_STATUS_ERROR_BACKOFF_MS);
});
