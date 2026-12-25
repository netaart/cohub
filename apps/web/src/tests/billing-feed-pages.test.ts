import assert from "node:assert/strict";
import { test } from "node:test";
import { joinPages } from "../lib/features/billing/feed-pages.ts";

const page = (from: number, to: number) => ({
	items: Array.from({ length: from - to + 1 }, (_, index) => ({
		id: String(from - index),
	})),
	nextCursor: `before-${to}`,
});

test("new activity joins loaded pages without gaps or repeats", () => {
	assert.deepEqual(joinPages(page(210, 161), page(200, 101)), page(210, 101));
});

test("more new activity than a page restarts from the newest page", () => {
	assert.deepEqual(joinPages(page(260, 211), page(200, 101)), page(260, 211));
});
