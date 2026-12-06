import assert from "node:assert/strict";
import { test } from "node:test";
import { createBoardEditor } from "../../src/board/editor/index.js";
import { boardDocumentAt, boardMediaCues, boardRemoveTime, boardTargetSpan } from "../../src/board/model/index.js";
import { boardDocument } from "./fixtures.js";

function setup() {
	const editor = createBoardEditor({
		document: boardDocument({
			items: {
				clip: { type: "video", size: { width: 320, height: 180 }, props: { src: "https://cdn.example.com/a.mp4", snapshot: { durationMs: 10_000 } } },
				title: { type: "text", props: { text: "Hi" } },
			},
			animations: { cut: { duration: 1000 } },
		}),
		onCommit() {},
	});
	editor.setPlayhead({ animationId: "cut", time: 0 });
	const span = (id: string) => boardTargetSpan(editor.document, editor.document.animations.cut as never, id);
	return { editor, span };
}

test("clips place end to end, trim, split and move without changing their motion", () => {
	const { editor, span } = setup();
	editor.placeOnTimeline(["clip", "title"], 500, { duration: 2000 });
	assert.deepEqual([span("clip"), span("title")], [{ start: 500, end: 2500 }, { start: 2500, end: 4500 }]);
	editor.trimOnTimeline("clip", "start", 1000);
	const at = (time: number) => boardDocumentAt(editor.document, "cut", time).document.items;
	assert.equal((at(1500).clip as { props: { time: number } }).props.time, 1000);
	assert.equal(at(500).clip?.visible, false);
	editor.setPlayhead({ animationId: "cut", time: 1500 });
	const [copy] = editor.splitAtPlayhead(["clip"]);
	assert.ok(copy);
	editor.shiftOnTimeline([copy], -2000);
	assert.deepEqual([span("clip"), span(copy)], [{ start: 1000, end: 1500 }, { start: 0, end: 1000 }]);
	assert.equal((at(500)[copy] as { props: { time: number } }).props.time, 1500);
});

test("removing time over a whole clip keeps it hidden", () => {
	const { editor, span } = setup();
	editor.placeOnTimeline(["title"], 1000, { duration: 1000 });
	const cut = boardRemoveTime(editor.document, editor.document.animations.cut as never, 500, 2500);
	assert.equal(boardTargetSpan(editor.document, cut, "title"), null);
	assert.equal(boardDocumentAt({ ...editor.document, animations: { cut } }, "cut", 0).document.items.title?.visible, false);
	assert.deepEqual(span("title"), { start: 1000, end: 2000 });
});

test("media cues start where each clip shows, through sequenced animations", () => {
	const { editor } = setup();
	editor.placeOnTimeline(["clip"], 500, { duration: 2000 });
	editor.trimOnTimeline("clip", "start", 1000);
	const document = {
		...editor.document,
		animations: {
			...editor.document.animations,
			show: { duration: 6000, delay: 0, loop: false, end: "hold", play: "manual", markers: [], tracks: { cut: { target: "cut", property: "time", composite: "replace", interpolation: "auto", keyframes: [{ at: 2000, value: 0 }, { at: 3000, value: 1000 }] } } },
			jump: { duration: 9000, delay: 0, loop: false, end: "hold", play: "manual", markers: [], tracks: { cut: { target: "cut", property: "time", composite: "replace", interpolation: "step", keyframes: [{ at: 0, value: 0 }, { at: 8000, value: 2000 }] } } },
		},
	} as typeof editor.document;
	assert.deepEqual(boardMediaCues(editor.document, "cut"), [{ id: "clip", kind: "video", src: "https://cdn.example.com/a.mp4", at: 1000, end: 2500, time: 500 }]);
	assert.deepEqual(boardMediaCues(document, "show").map(({ at, end, time }) => ({ at, end, time })), [{ at: 3000, end: 4500, time: 500 }]);
	assert.equal(Math.round(boardMediaCues(document, "jump")[0]?.at ?? 0), 8000);
});

test("media cues follow every forward pass of a nested clock", () => {
	const { editor } = setup();
	editor.placeOnTimeline(["clip"], 200, { duration: 300 });
	const cues = (keyframes: Array<{ at: number; value: number; ease?: string }>) => {
		const document = {
			...editor.document,
			animations: {
				...editor.document.animations,
				show: { duration: 3000, delay: 0, loop: false, end: "hold", play: "manual", markers: [], tracks: { cut: { target: "cut", property: "time", composite: "replace", interpolation: "auto", keyframes } } },
			},
		} as typeof editor.document;
		return boardMediaCues(document, "show").map(({ at, end, time }) => [Math.round(at), Math.round(end), Math.round(time)]);
	};
	assert.deepEqual(cues([{ at: 0, value: 0 }, { at: 1000, value: 1000 }, { at: 1000, value: 0 }, { at: 2000, value: 1000 }]), [[200, 500, 0], [1200, 1500, 0]]);
	assert.deepEqual(cues([{ at: 0, value: 1000 }, { at: 2000, value: 300, ease: "step-end" }, { at: 3000, value: 0, ease: "step-end" }]), [[2000, 3000, 100]]);
});
