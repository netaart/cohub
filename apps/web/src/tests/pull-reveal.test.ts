import assert from "node:assert/strict";
import { test } from "node:test";
import { attachPullReveal } from "#lib/gestures/pull-reveal.ts";

function setup(view: { expanded: boolean; atTop: boolean }) {
	const root = new EventTarget();
	attachPullReveal(root, {
		enabled: () => true,
		expanded: () => view.expanded,
		atTop: () => view.atTop,
		blocked: () => false,
		onPull: () => {},
		onExpand: () => {
			view.expanded = true;
		},
		onCollapse: () => {
			view.expanded = false;
		},
	});
	return root;
}

function drag(root: EventTarget, dy: number) {
	const target = new EventTarget();
	const fire = (type: string, y: number) => {
		const point = { identifier: 1, clientX: 100, clientY: y };
		const event = new Event(type, { cancelable: true });
		Object.defineProperties(event, {
			target: { value: target },
			touches: { value: type === "touchend" ? [] : [point] },
			changedTouches: { value: [point] },
		});
		root.dispatchEvent(event);
	};
	fire("touchstart", 200);
	for (let i = 1; i <= 8; i++) fire("touchmove", 200 + (dy * i) / 8);
	fire("touchend", 200 + dy);
}

test("pulling down at the top of the list expands pinned chats", () => {
	const view = { expanded: false, atTop: true };
	drag(setup(view), 140);
	assert.equal(view.expanded, true);
});

test("pulling down mid-list leaves pinned chats folded", () => {
	const view = { expanded: false, atTop: false };
	drag(setup(view), 140);
	assert.equal(view.expanded, false);
});

test("swiping up folds expanded pinned chats", () => {
	const view = { expanded: true, atTop: false };
	drag(setup(view), -80);
	assert.equal(view.expanded, false);
});
