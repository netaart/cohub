import assert from "node:assert/strict";
import { test } from "node:test";
import { leaveStaleClient } from "../lib/stale-client.ts";

test("leaves a stale build once per build", () => {
	const store = new Map<string, string>();
	const visits: string[] = [];
	const env = {
		storage: () => ({
			getItem: (key: string) => store.get(key) ?? null,
			setItem: (key: string, value: string) => void store.set(key, value),
		}),
		assign: (href: string) => void visits.push(href),
	};
	assert.equal(leaveStaleClient("v1", "/a", env), true);
	assert.equal(leaveStaleClient("v1", "/b", env), false);
	assert.equal(leaveStaleClient("v2", "/b", env), true);
	assert.deepEqual(visits, ["/a", "/b"]);
});
