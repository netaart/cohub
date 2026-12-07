import assert from "node:assert/strict";
import { test } from "node:test";
import { containRect } from "../../src/board/render/surface.js";
import { fitLineWithEllipsis } from "../../src/board/render/text-measurement.js";

test("card previews contain media without cropping or distortion", () => {
	assert.deepEqual(containRect(260, 116, 1024, 1024), { x: 72, y: 0, width: 116, height: 116 });
	assert.deepEqual(containRect(300, 180, 1600, 900), { x: 0, y: 5.625, width: 300, height: 168.75 });
	assert.deepEqual(containRect(300, 180, 900, 1600), { x: 99.375, y: 0, width: 101.25, height: 180 });
	assert.deepEqual(containRect(200, 100, 0, 100), { x: 0, y: 0, width: 0, height: 0 });
});

test("fitLineWithEllipsis keeps the longest prefix that fits with the mark", () => {
	const measure = (value: string) => value.length;
	assert.equal(fitLineWithEllipsis("hello", 10, measure), "hello…");
	assert.equal(fitLineWithEllipsis("abcdefghij", 6, measure), "abcde…");
	assert.equal(fitLineWithEllipsis("abcdefghij", 1, measure), "…");
	assert.equal(fitLineWithEllipsis("   ", 4, measure), "…");
});
