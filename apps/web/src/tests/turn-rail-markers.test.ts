import assert from "node:assert/strict";
import { test } from "node:test";
import { findCurrentTurnAnchorSequence } from "../lib/features/session-chat/turn-rail-markers.ts";

test("the current turn follows the viewport and pins to the last turn at the bottom", () => {
	const anchors = [
		{ sequence: 1, absoluteTop: 0 },
		{ sequence: 2, absoluteTop: 1000 },
		{ sequence: 3, absoluteTop: 2000 },
	];
	const viewport = { clientHeight: 800, scrollHeight: 2100 };
	assert.equal(
		findCurrentTurnAnchorSequence(anchors, { ...viewport, scrollTop: 0 }),
		1,
	);
	assert.equal(
		findCurrentTurnAnchorSequence(anchors, { ...viewport, scrollTop: 900 }),
		2,
	);
	assert.equal(
		findCurrentTurnAnchorSequence(anchors, { ...viewport, scrollTop: 1300 }),
		3,
	);
});
