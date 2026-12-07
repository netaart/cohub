import assert from "node:assert/strict";
import { test } from "node:test";
import type { BoardItem } from "../../src/board/model/index.js";
import { routeBoardEdits } from "../../src/board/editor/document-edits.js";
import { boardDocument } from "./fixtures.js";

test("editing a displayed item authors only the user's change, never untouched playback values", () => {
	const base = boardDocument({ items: { box: { type: "shape" } } });
	const stored = base.items.box as BoardItem;
	const displayed = { ...stored, position: { x: 900, y: 700 }, opacity: 0.5 };
	const edit = (draft: BoardItem) => routeBoardEdits({
		base, evaluated: new Map(), displayed: new Map([["box", displayed]]),
		draft: new Map([["box", draft]]), playhead: null, recording: false,
	});
	const styled = edit({ ...displayed, style: { fill: "blue" } });
	assert.deepEqual(styled.items.box?.position, stored.position);
	assert.equal(styled.items.box?.opacity, 1);
	assert.deepEqual(styled.items.box?.style, { fill: "blue" });
	assert.equal(styled.animations, base.animations);
	assert.deepEqual(base.items.box, stored);
	const turned = edit({ ...displayed, rotation: 45 });
	assert.equal(turned.items.box?.rotation, 45);
	assert.deepEqual(turned.items.box?.position, stored.position);
	assert.equal(turned.items.box?.opacity, 1);
});

test("moving an animated value applies only the user delta, at a playhead or during playback", () => {
	const base = boardDocument({ items: { box: { type: "shape", position: { x: 0, y: 20 }, scale: 2 } }, animations: {
		motion: { duration: 1000, tracks: { offset: { target: "box", property: "position", composite: "add", keyframes: [{ at: 0, value: { x: 100, y: 0 } }] } } },
	} });
	const displayed = { ...base.items.box, position: { x: 100, y: 20 }, scale: 4 } as BoardItem;
	for (const playhead of [null, { animationId: "motion", time: 500 }]) {
		const next = routeBoardEdits({
			base, evaluated: new Map([["box", displayed]]), displayed: new Map([["box", displayed]]),
			draft: new Map([["box", { ...displayed, position: { x: 110, y: 20 }, scale: 6 }]]), playhead, recording: false,
		});
		assert.deepEqual(next.items.box?.position, { x: 10, y: 20 });
		assert.equal(next.items.box?.scale, 3);
		assert.equal(next.animations, base.animations);
	}
});

test("recording does not overwrite an existing additive track with the generated id", () => {
	const base = boardDocument({ items: { box: { type: "shape" } }, animations: {
		motion: { duration: 1000, tracks: { "box-position": { target: "box", property: "position", composite: "add", keyframes: [{ at: 0, value: { x: 100, y: 0 } }] } } },
	} });
	const shown = { ...base.items.box, position: { x: 100, y: 0 } } as BoardItem;
	const next = routeBoardEdits({ base, evaluated: new Map([["box", shown]]), draft: new Map([["box", { ...shown, position: { x: 110, y: 0 } }]]), playhead: { animationId: "motion", time: 500 }, recording: true });
	assert.deepEqual(next.animations.motion?.tracks["box-position"], base.animations.motion?.tracks["box-position"]);
	assert.equal(Object.keys(next.animations.motion?.tracks ?? {}).length, 2);
});
