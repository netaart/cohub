import assert from "node:assert/strict";
import { describe, test } from "node:test";
import {
	actualScale,
	clampView,
	FIT_VIEW,
	zoomAt,
} from "#lib/features/space/modules/display-viewport.ts";

const geometry = {
	content: { left: 0, top: 0, width: 800, height: 450 },
	frame: { left: 0, top: 0, width: 800, height: 450 },
	sourceWidth: 1920,
};

describe("original size", () => {
	test("matches source pixels to device pixels", () => {
		assert.equal(actualScale(800, 1920, 1), 2.4);
		assert.equal(actualScale(800, 1920, 2), 1.2);
		assert.equal(actualScale(800, 1920, 3), 0.8);
		assert.equal(actualScale(0, 1920, 1), 1);
		assert.equal(actualScale(800, 1920, 0), 2.4);
	});

	test("keeps the middle of the view in place", () => {
		const zoomed = zoomAt(FIT_VIEW, 2, 400, 225, geometry);
		assert.deepEqual(zoomed, { scale: 2, x: -400, y: -225 });
		assert.deepEqual(clampView(zoomed, geometry), zoomed);
	});
});
