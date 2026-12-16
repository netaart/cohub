import assert from "node:assert/strict";
import { test } from "node:test";
import { createBoardEditor } from "../../src/board/editor/index.js";
import { boardDocument, pointer } from "./fixtures.js";

test("a touch on the selected item drags it even where its ports reach in", () => {
	const editor = createBoardEditor({
		document: boardDocument({ items: { a: { type: "image", size: { width: 100, height: 100 }, props: { src: "img/a.png" } } } }),
		onCommit() {},
	});
	editor.setSelection(["a"]);
	editor.pointerDown(pointer(50, 95, { pointerType: "touch" }));
	assert.equal(editor.interaction.type, "translating");
	editor.pointerMove(pointer(50, 135, { pointerType: "touch" }));
	editor.pointerUp(pointer(50, 135, { pointerType: "touch", buttons: 0 }));
	assert.equal(editor.itemById("a")?.frame.y, 40);
	editor.destroy();
});

test("a click selects a locked item, while a drag across it still marquees", () => {
	const editor = createBoardEditor({
		document: boardDocument({
			items: {
				bg: { type: "image", locked: true, size: { width: 400, height: 400 }, props: { src: "img/bg.png" } },
				a: { type: "shape", position: { x: 300, y: 300 }, size: { width: 40, height: 40 } },
			},
		}),
		onCommit() {},
	});
	editor.pointerDown(pointer(50, 50));
	editor.pointerUp(pointer(50, 50, { buttons: 0 }));
	assert.deepEqual(editor.selection, ["bg"]);

	editor.pointerDown(pointer(250, 250));
	editor.pointerMove(pointer(360, 360));
	editor.pointerUp(pointer(360, 360, { buttons: 0 }));
	assert.deepEqual(editor.selection, ["a"]);
	assert.equal(editor.itemById("bg")?.frame.x, 0);
	editor.destroy();
});
