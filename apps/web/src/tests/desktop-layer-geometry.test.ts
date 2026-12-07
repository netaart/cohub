import assert from "node:assert/strict";
import { test } from "node:test";
import {
	hotAppIdsAt,
	inputRegionContains,
	ownsInput,
	pruneHotAppIds,
	resolveOverlayStyle,
} from "#lib/features/space/modules/desktop-layer-geometry.ts";

const viewport = { width: 1000, height: 600 };

test("overlay geometry resolves per axis from its anchor and stays inside the viewport", () => {
	const cases: Array<[Parameters<typeof resolveOverlayStyle>[0], string]> = [
		[{}, "left: 0px; top: 0px; width: 1000px; height: 600px"],
		[{ width: 320 }, "left: 0px; top: 0px; width: 320px; height: 600px"],
		[
			{ anchor: "bottom-right", height: 100, y: 12 },
			"left: 0px; top: 488px; width: 1000px; height: 100px",
		],
		[
			{ width: 5000, height: 0 },
			"left: 0px; top: 0px; width: 1000px; height: 1px",
		],
		[
			{ width: 400, height: 100, anchor: "top-left", x: 900, y: -20 },
			"left: 600px; top: 0px; width: 400px; height: 100px",
		],
		[
			{ width: 400, height: 100, anchor: "bottom-right", x: 900, y: 12 },
			"left: 0px; top: 488px; width: 400px; height: 100px",
		],
		[
			{ width: 400, height: 100, anchor: "center", x: 800, y: 0 },
			"left: 600px; top: 250px; width: 400px; height: 100px",
		],
		[
			{ width: 100, height: 100, anchor: "top-right", x: 12, y: 12 },
			"left: 888px; top: 12px; width: 100px; height: 100px",
		],
		[
			{ width: 100, height: 100, anchor: "bottom-left", x: 12, y: 12 },
			"left: 12px; top: 488px; width: 100px; height: 100px",
		],
		[
			{ width: 100, height: 100, anchor: "center", x: 10, y: -10 },
			"left: 460px; top: 240px; width: 100px; height: 100px",
		],
	];
	for (const [geometry, style] of cases) {
		assert.equal(resolveOverlayStyle(geometry, viewport), style);
	}
});

test("input region decides which points the overlay owns", () => {
	assert.equal(inputRegionContains("all", 5, 5), true);
	assert.equal(inputRegionContains("none", 5, 5), false);
	assert.equal(inputRegionContains([], 5, 5), false);
	const rects = [
		{ x: 0, y: 0, width: 80, height: 80 },
		{ x: 200, y: 200, width: 10, height: 10 },
	];
	assert.equal(inputRegionContains(rects, 40, 40), true);
	assert.equal(inputRegionContains(rects, 80, 80), true);
	assert.equal(inputRegionContains(rects, 81, 40), false);
	assert.equal(inputRegionContains(rects, 205, 205), true);
	assert.equal(inputRegionContains(rects, 150, 150), false);
});

const origin = { left: 0, top: 0 };
const region = [{ x: 300, y: 300, width: 120, height: 120 }];
const overlayA = { appId: "a", geometry: {}, inputRegion: region };
const overlayB = { appId: "b", geometry: {}, inputRegion: region };

test("hot ids follow the point across overlapping tracked regions", () => {
	assert.deepEqual(
		[
			...hotAppIdsAt(
				[overlayA, overlayB],
				{ x: 350, y: 350 },
				viewport,
				origin,
			),
		],
		["a", "b"],
	);
	assert.deepEqual(
		[
			...hotAppIdsAt(
				[overlayA, overlayB],
				{ x: 700, y: 500 },
				viewport,
				origin,
			),
		],
		[],
	);
	// "all" and "none" overlays are never part of the tracked set.
	assert.deepEqual(
		[
			...hotAppIdsAt(
				[{ appId: "c", geometry: {}, inputRegion: "all" }],
				{ x: 350, y: 350 },
				viewport,
				origin,
			),
		],
		[],
	);
});

test("only a tracked region can own the pointer", () => {
	assert.equal(ownsInput(overlayA, new Set(["a"])), true);
	assert.equal(
		ownsInput({ ...overlayA, inputRegion: "none" }, new Set(["a"])),
		false,
	);
	assert.equal(
		ownsInput({ ...overlayA, inputRegion: "all" }, new Set(["a"])),
		false,
	);
	assert.equal(ownsInput(overlayA, new Set()), false);
});

test("pruning drops closed and opted-out overlays and keeps the rest", () => {
	const hot = new Set(["a", "b", "gone"]);
	assert.deepEqual([...pruneHotAppIds(hot, [overlayA, overlayB])].sort(), [
		"a",
		"b",
	]);
	assert.deepEqual([...pruneHotAppIds(new Set(["a"]), [overlayA])], ["a"]);
	assert.deepEqual([...pruneHotAppIds(new Set(["a"]), [])], []);

	// overlayA was hot, then switched to `none` while the button was held; a
	// sibling still tracks the pointer, so nothing else clears the set.
	const optedOut = { ...overlayA, inputRegion: "none" as const };
	const pruned = pruneHotAppIds(new Set(["a"]), [optedOut, overlayB]);
	assert.deepEqual([...pruned], []);
	assert.equal(ownsInput(optedOut, pruned), false);
});
