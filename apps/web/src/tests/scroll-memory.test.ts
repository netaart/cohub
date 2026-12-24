import assert from "node:assert/strict";
import { test } from "node:test";
import { scrollMemory } from "#lib/layout/scroll-memory.ts";

function scroller() {
	return Object.assign(new EventTarget(), {
		scrollTop: 0,
	}) as unknown as HTMLElement;
}

function scrollTo(node: HTMLElement, top: number) {
	node.scrollTop = top;
	node.dispatchEvent(new Event("scroll"));
}

test("scrolling before the restore keeps the saved offset", () => {
	const first = scroller();
	const earlier = scrollMemory(first, { key: "list:pre-restore", ready: true });
	scrollTo(first, 900);
	earlier.destroy();

	const node = scroller();
	const memory = scrollMemory(node, { key: "list:pre-restore", ready: false });
	scrollTo(node, 74);
	memory.update({ key: "list:pre-restore", ready: true });
	assert.equal(node.scrollTop, 900);
	memory.destroy();
});
