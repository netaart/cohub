import assert from "node:assert/strict";
import { test } from "node:test";
import type { LocalHarness } from "@cohub/protocol/runtime";
import type { RuntimeStatus } from "@neta-art/cohub";
import {
	localHarnessOptions,
	mergeRuntimeStatus,
	RUNTIME_WATCHER_FRESHNESS_MS,
	runsLocalHarnesses,
	runtimeTone,
} from "../lib/features/space/runtime-status-view.ts";

const watcher = (
	observedAt: number,
	state: "running" | "degraded" | "unavailable" = "running",
): RuntimeStatus["fileWatcher"] => ({
	backend: "fsevents",
	state,
	observedAt: new Date(observedAt).toISOString(),
});

const status = (overrides: Partial<RuntimeStatus> = {}): RuntimeStatus => ({
	kind: "local",
	online: true,
	capabilities: null,
	fileWatcher: null,
	...overrides,
});

test("tone follows connection and fresh watcher health", () => {
	const now = 1_000_000;
	assert.equal(runtimeTone(null, now), "offline");
	assert.equal(runtimeTone(status({ online: false }), now), "offline");
	assert.equal(runtimeTone(status(), now), "online");
	assert.equal(
		runtimeTone(status({ fileWatcher: watcher(now, "running") }), now),
		"online",
	);
	assert.equal(
		runtimeTone(status({ fileWatcher: watcher(now, "unavailable") }), now),
		"attention",
	);
	// Expired telemetry degrades to unknown, not attention.
	assert.equal(
		runtimeTone(
			status({
				fileWatcher: watcher(now - RUNTIME_WATCHER_FRESHNESS_MS, "degraded"),
			}),
			now,
		),
		"online",
	);
});

test("an online Harness never hides a disconnected file bridge or an expired status", () => {
	const now = Date.now();
	const observedAt = new Date(now).toISOString();
	assert.equal(
		runtimeTone(
			status({ observedAt, workspace: { online: false, observedAt: null } }),
			now,
		),
		"attention",
	);
	assert.equal(
		runtimeTone(
			status({ observedAt, workspace: { online: true, observedAt } }),
			now,
		),
		"online",
	);
	assert.equal(
		runtimeTone(
			status({ observedAt: new Date(now - 60_000).toISOString() }),
			now,
		),
		"unknown",
	);
	assert.equal(
		runtimeTone(
			status({
				workspace: {
					online: true,
					observedAt: new Date(now - 60_000).toISOString(),
				},
			}),
			now,
		),
		"attention",
	);
});

test("the picker lists every local harness, last reported first", () => {
	const view = (available: LocalHarness[], online: boolean) =>
		localHarnessOptions(available, online).map(
			({ harness, availability }) => `${harness}:${availability}`,
		);
	assert.deepEqual(view(["claude", "codex"], true), [
		"codex:ready",
		"claude:ready",
		"pi:missing",
		"workbuddy:missing",
		"cursor:missing",
		"antigravity:missing",
	]);
	// Cached capabilities of an offline Runtime are not connected harnesses.
	assert.deepEqual(view(["codex", "claude"], false).slice(0, 3), [
		"codex:offline",
		"claude:offline",
		"pi:missing",
	]);
});

test("a machine Space offers the Harnesses its machine reports", () => {
	const machine = { os: "linux", online: true };
	const capabilities = { harnesses: ["claude" as const], models: [] };
	const local = status({ capabilities });
	assert.deepEqual(
		mergeRuntimeStatus(status({ online: false }), local).capabilities,
		capabilities,
	);

	// Harnesses an earlier local Runtime offered are not the machine's.
	const outdated = mergeRuntimeStatus(status({ machine }), local);
	assert.equal(outdated.capabilities, null);
	assert.equal(runsLocalHarnesses(outdated), false);

	const served = mergeRuntimeStatus(status({ machine, capabilities }), local);
	assert.equal(runsLocalHarnesses(served), true);
	const away = { os: "linux", online: false };
	const offline = status({ online: false, machine: away });
	assert.deepEqual(
		mergeRuntimeStatus(offline, served).capabilities,
		capabilities,
	);
	assert.equal(mergeRuntimeStatus(offline, local).capabilities, null);

	const now = 1_000_000;
	assert.equal(runtimeTone(served, now), "online");
	assert.equal(
		runtimeTone(status({ online: false, machine }), now),
		"attention",
	);
	assert.equal(runtimeTone(offline, now), "offline");
});
