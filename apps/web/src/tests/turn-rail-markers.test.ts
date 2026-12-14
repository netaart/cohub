import assert from "node:assert/strict";
import { test } from "node:test";
import {
	buildTurnRailLayout,
	findCurrentTurnAnchorSequence,
	scrollTopForTurnRailThumbTop,
	stickyTurnMarkerTop,
	type TurnRailGeometry,
	turnRailThumb,
} from "../lib/features/session-chat/turn-rail-markers.ts";

const CLIENT_HEIGHT = 800;
const sequences = Array.from({ length: 50 }, (_, index) => index + 1);
const anchors: TurnRailGeometry["anchors"] = [];
let contentHeight = 24;
for (const [index, height] of [300, 900, 400, 600, 2400].entries()) {
	anchors.push({ sequence: 46 + index, absoluteTop: contentHeight });
	contentHeight += height;
}
const geometry: TurnRailGeometry = {
	anchors,
	scrollHeight: contentHeight,
	knownHeights: new Map(),
};
const maxScroll = contentHeight - CLIENT_HEIGHT;

test("the current turn marker stays inside the thumb while scrolling", () => {
	const layout = buildTurnRailLayout(sequences, geometry);
	const positions = Array.from({ length: 77 }, (_, index) => index * 50);
	for (const scrollTop of [...positions, maxScroll]) {
		const viewport = {
			scrollTop,
			clientHeight: CLIENT_HEIGHT,
			scrollHeight: contentHeight,
		};
		const current = findCurrentTurnAnchorSequence(anchors, viewport) as number;
		const thumb = turnRailThumb(layout, viewport);
		const drawn = stickyTurnMarkerTop(layout, sequences, current, thumb.top);
		assert.ok(
			drawn != null && drawn >= thumb.top && drawn <= thumb.top + thumb.height,
			`turn ${current} at ${drawn} outside thumb ${thumb.top}+${thumb.height} (scrollTop ${scrollTop})`,
		);
		if (scrollTop === maxScroll) assert.equal(current, 50);
	}
});

test("dragging the thumb reaches both ends of the mounted content", () => {
	const viewport = {
		scrollTop: 1000,
		clientHeight: CLIENT_HEIGHT,
		scrollHeight: contentHeight,
	};
	const partial = buildTurnRailLayout(sequences, geometry);
	assert.equal(scrollTopForTurnRailThumbTop(partial, 100, viewport), maxScroll);
	assert.equal(scrollTopForTurnRailThumbTop(partial, 5, viewport), 0);
	const allMounted = buildTurnRailLayout(sequences.slice(45), geometry);
	assert.equal(scrollTopForTurnRailThumbTop(allMounted, 0, viewport), 0);
});
