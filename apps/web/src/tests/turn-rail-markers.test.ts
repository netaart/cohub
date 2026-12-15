import assert from "node:assert/strict";
import { test } from "node:test";
import {
	findCurrentTurnAnchorSequence,
	layoutTurnRailSegments,
	layoutTurnRailThumb,
} from "../lib/features/session-chat/turn-rail-markers.ts";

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

test("the current turn's segment always overlaps the thumb", () => {
	const anchors = [
		{ sequence: 7, absoluteTop: 24 },
		{ sequence: 8, absoluteTop: 180 },
		{ sequence: 9, absoluteTop: 9000 },
		{ sequence: 10, absoluteTop: 9100 },
	];
	const contentHeight = 9400;
	const clientHeight = 700;
	const trackHeight = 480;
	const segments = layoutTurnRailSegments(anchors, contentHeight, trackHeight);
	for (let i = 1; i < segments.length; i += 1)
		assert.ok(segments[i].top >= segments[i - 1].top);
	for (
		let scrollTop = 0;
		scrollTop <= contentHeight - clientHeight;
		scrollTop += 50
	) {
		const viewport = { scrollTop, clientHeight, scrollHeight: contentHeight };
		const thumb = layoutTurnRailThumb(viewport, contentHeight, trackHeight);
		assert.ok(
			thumb && thumb.top >= 0 && thumb.top + thumb.height <= trackHeight,
		);
		const current = findCurrentTurnAnchorSequence(anchors, viewport);
		const segment = segments.find((s) => s.sequence === current);
		assert.ok(segment, `segment for ${current}`);
		assert.ok(
			segment.top <= thumb.top + thumb.height &&
				segment.top + segment.height >= thumb.top,
			`turn ${current} at scrollTop ${scrollTop}`,
		);
	}
});
