import assert from "node:assert/strict";
import { test } from "node:test";
import { createBoardEditor } from "../../src/board/editor/index.js";
import { boardDocument } from "./fixtures.js";

test("a paste whose spot is out of view, or would mostly spill out of it, lands mid-view", () => {
	const paste = (position: { x: number; y: number }, width: number) => {
		const editor = createBoardEditor({
			document: boardDocument({ items: { a: { type: "shape", position, size: { width, height: 80 } } } }),
			onCommit() {},
		});
		editor.surfaceSize = { width: 1000, height: 600 };
		editor.setSelection(["a"]);
		editor.copySelection();
		editor.pasteClipboard();
		return editor;
	};
	const offscreen = paste({ x: 100, y: 100 }, 80);
	assert.equal(offscreen.selectedItems[0]?.frame.x, 124);
	offscreen.setCamera({ x: -5000, y: 0, zoom: 1 });
	offscreen.pasteClipboard();
	assert.equal(offscreen.selectedItems[0]?.frame.x, 5460);
	offscreen.destroy();

	const spilling = paste({ x: 850, y: 100 }, 200);
	assert.equal(spilling.selectedItems[0]?.frame.x, 400);
	assert.equal(spilling.selectedItems[0]?.frame.y, 260);
	spilling.pasteClipboard();
	assert.equal(spilling.selectedItems[0]?.frame.x, 424);
	spilling.destroy();
});
