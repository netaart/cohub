import assert from "node:assert/strict";
import { after, before, describe, test } from "node:test";
import {
	attachDrawerSwipe,
	type DrawerSide,
} from "#lib/gestures/drawer-swipe.ts";

class FakeElement extends EventTarget {
	isConnected = true;
	parentElement = null;
	scrollWidth = 0;
	clientWidth = 0;
	readonly tag: string;
	constructor(tag = "div") {
		super();
		this.tag = tag;
	}
	contains(other: unknown) {
		return other === this;
	}
	closest(selector: string) {
		return selector.split(",").some((part) => part.trim() === this.tag)
			? this
			: null;
	}
}

const VIEWPORT = 390;

function setup(rightDrawer = false) {
	const root = new EventTarget();
	const open: Record<DrawerSide, boolean> = { left: false, right: false };
	attachDrawerSwipe(root as unknown as Document, {
		viewportWidth: () => VIEWPORT,
		paused: () => false,
		hasDrawer: (side) => side === "left" || rightDrawer,
		isOpen: (side) => open[side],
		setOpen: (side, value) => {
			open[side] = value;
		},
		onDrag: () => {},
	});
	return { root, open };
}

function touch(
	type: string,
	x: number,
	t: number,
	target: EventTarget,
	id = 1,
) {
	const point = { identifier: id, clientX: x, clientY: 300 };
	const event = new Event(type, { cancelable: true });
	Object.defineProperties(event, {
		target: { value: target },
		timeStamp: { value: t },
		touches: { value: type === "touchend" ? [] : [point] },
		changedTouches: { value: [point] },
	});
	return event;
}

function swipe(
	root: EventTarget,
	fromX: number,
	toX: number,
	options: { target?: EventTarget; id?: number; lift?: boolean } = {},
) {
	const { target = new FakeElement(), id = 1, lift = true } = options;
	root.dispatchEvent(touch("touchstart", fromX, 0, target, id));
	for (let i = 1; i <= 10; i++) {
		const x = fromX + ((toX - fromX) * i) / 10;
		root.dispatchEvent(touch("touchmove", x, i * 40, target, id));
	}
	if (lift) root.dispatchEvent(touch("touchend", toX, 400, target, id));
}

describe("mobile drawer swipe", () => {
	const real = {
		Element: globalThis.Element,
		getComputedStyle: globalThis.getComputedStyle,
	};
	before(() => {
		globalThis.Element = FakeElement as unknown as typeof Element;
		globalThis.getComputedStyle = (() => ({
			overflowX: "visible",
			touchAction: "auto",
		})) as unknown as typeof getComputedStyle;
	});
	after(() => {
		for (const [key, value] of Object.entries(real)) {
			if (value === undefined) Reflect.deleteProperty(globalThis, key);
			else Reflect.set(globalThis, key, value);
		}
	});

	test("a swipe starting on a button opens the left drawer", () => {
		const { root, open } = setup();
		swipe(root, 20, 220, { target: new FakeElement("button") });
		assert.equal(open.left, true);
	});

	test("a swipe survives its touched node being replaced", () => {
		const { root, open } = setup();
		const target = new FakeElement();
		root.dispatchEvent(touch("touchstart", 20, 0, target));
		root.dispatchEvent(touch("touchmove", 60, 40, target));
		target.isConnected = false;
		target.dispatchEvent(touch("touchmove", 220, 80, target));
		target.dispatchEvent(touch("touchend", 220, 120, target));
		assert.equal(open.left, true);
	});

	test("a lost touch end does not block the next swipe", () => {
		const { root, open } = setup();
		swipe(root, 20, 100, { lift: false });
		swipe(root, 20, 220, { id: 2 });
		assert.equal(open.left, true);
	});

	test("the right edge only answers when a right drawer exists", () => {
		const without = setup();
		swipe(without.root, VIEWPORT - 20, VIEWPORT - 220);
		assert.equal(without.open.right, false);

		const withDrawer = setup(true);
		swipe(withDrawer.root, VIEWPORT - 20, VIEWPORT - 220);
		assert.equal(withDrawer.open.right, true);
	});
});
