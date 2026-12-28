import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { DISPLAY_CURSOR_SHAPES } from "@cohub/protocol/display";
import { pointerShape } from "../lib/features/space/modules/display-pointer.ts";

describe("pointer shape", () => {
	test("draws every shape a machine can report", () => {
		for (const shape of DISPLAY_CURSOR_SHAPES)
			assert.ok(pointerShape(shape).path.length > 10, shape);
	});

	test("falls back to the arrow for a shape it does not know", () => {
		assert.deepEqual(pointerShape("something-new"), pointerShape("default"));
	});
});
