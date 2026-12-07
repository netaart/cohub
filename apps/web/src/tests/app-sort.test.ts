import assert from "node:assert/strict";
import test from "node:test";
import type { AppRecord } from "@neta-art/cohub";
import { sortAppsByRecentUpdate } from "#lib/app-sort.ts";

function app(
	id: string,
	updatedAt: string | null,
	createdAt: string | null = updatedAt,
): AppRecord {
	return {
		id,
		spaceId: "space-1",
		userUuid: "user-1",
		slug: id,
		status: "published",
		visibility: "public",
		targetType: "file",
		targetRef: "index.html",
		assetKey: "asset",
		currentVersionId: null,
		latestVersion: 1,
		publishedAt: null,
		appScopes: [],
		allowedViewerScopes: [],
		meta: null,
		createdAt,
		updatedAt,
	} as AppRecord;
}

test("sortAppsByRecentUpdate mirrors the API: updated_at desc, created_at desc, undated last", () => {
	const older = app("a", "2026-07-20T01:00:00.000Z");
	const newer = app("b", "2026-07-20T05:00:00.000Z");
	const middle = app("c", "2026-07-20T03:00:00.000Z");
	const firstCreated = app(
		"d",
		"2026-07-20T02:00:00.000Z",
		"2026-07-19T00:00:00.000Z",
	);
	const laterCreated = app(
		"e",
		"2026-07-20T02:00:00.000Z",
		"2026-07-19T06:00:00.000Z",
	);
	const undated = app("f", null, null);
	const input = [undated, older, firstCreated, newer, laterCreated, middle];
	assert.deepEqual(
		sortAppsByRecentUpdate(input).map((item) => item.id),
		["b", "c", "e", "d", "a", "f"],
	);
	// A fresh array is returned; the caller's list keeps its old order.
	assert.deepEqual(
		input.map((item) => item.id),
		["f", "a", "d", "b", "e", "c"],
	);
});
