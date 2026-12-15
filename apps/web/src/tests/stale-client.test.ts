import assert from "node:assert/strict";
import { test } from "node:test";
import { leaveStaleClient, trackUnsavedWork } from "../lib/stale-client.ts";

test("leaves each stale build once, never over unsaved work", () => {
	const store = new Map<string, string>();
	const visits: string[] = [];
	const env = {
		storage: () => ({
			getItem: (key: string) => store.get(key) ?? null,
			setItem: (key: string, value: string) => void store.set(key, value),
		}),
		assign: (href: string) => void visits.push(href),
	};
	const release = trackUnsavedWork(() => true);
	assert.equal(leaveStaleClient("v1", "/a", env), false);
	release();
	assert.equal(leaveStaleClient("v1", "/a", env), true);
	assert.equal(leaveStaleClient("v1", "/b", env), false);
	assert.deepEqual(visits, ["/a"]);
});
