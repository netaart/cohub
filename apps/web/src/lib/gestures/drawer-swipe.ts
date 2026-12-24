import { POINTER_DRAG_CLICK_SUPPRESS_MS } from "#lib/drag/pointer-drag-core.ts";
import {
	FLICK_VELOCITY_PX_PER_MS,
	resolveGestureAxis,
} from "#lib/gestures/axis-lock.ts";
import {
	addSample,
	type PagerSample,
	releaseVelocity,
} from "#lib/gestures/pager.ts";
import {
	canScrollHorizontally,
	isTextEditingTarget,
} from "#lib/gestures/pager-yield.ts";
import { DESKTOP_SHELL_MIN_WIDTH_PX } from "#lib/layout/breakpoints.ts";

export const MOBILE_DRAWER_WIDTH_PX = 280;
export const MOBILE_DRAWER_MAX_WIDTH_VW = 85;
export const MOBILE_DRAWER_OPEN_THRESHOLD_RATIO = 0.26;
export const EDGE_ZONE_RATIO = 1 / 3;

export type DrawerSide = "left" | "right";
export type DrawerDrag = { side: DrawerSide; offsetPx: number };

const clamp = (value: number, min: number, max: number) =>
	Math.min(Math.max(value, min), max);

const opening = (side: DrawerSide) => (side === "left" ? 1 : -1);

export function getDrawerOpenRatio(offsetPx: number) {
	return clamp(offsetPx / MOBILE_DRAWER_WIDTH_PX, 0, 1);
}

export function resolveDrawerSwipeSide(options: {
	openSide: DrawerSide | null;
	startX: number;
	viewportWidth: number;
}): DrawerSide | null {
	const { openSide, startX, viewportWidth } = options;
	if (viewportWidth >= DESKTOP_SHELL_MIN_WIDTH_PX) return null;
	if (openSide) return openSide;
	const zone = viewportWidth * EDGE_ZONE_RATIO;
	if (startX <= zone) return "left";
	if (startX >= viewportWidth - zone) return "right";
	return null;
}

export function isDrawerSwipeBlocked(target: EventTarget | null) {
	return (
		isTextEditingTarget(target) ||
		(target instanceof Element &&
			Boolean(
				target.closest("[data-drawer-swipe-ignore], [aria-modal='true']"),
			))
	);
}

function handlesOwnTouches(target: EventTarget | null) {
	let element = target instanceof Element ? target : null;
	for (; element; element = element.parentElement) {
		if (getComputedStyle(element).touchAction === "none") return true;
	}
	return false;
}

export function getDrawerDragOffset(options: {
	side: DrawerSide;
	startOpen: boolean;
	deltaX: number;
}) {
	const { side, startOpen, deltaX } = options;
	const start = startOpen ? MOBILE_DRAWER_WIDTH_PX : 0;
	return clamp(start + opening(side) * deltaX, 0, MOBILE_DRAWER_WIDTH_PX);
}

export function shouldSettleOpen(options: {
	side: DrawerSide;
	offsetPx: number;
	velocityX: number;
}) {
	const { side, offsetPx, velocityX } = options;
	const toward = opening(side) * velocityX;
	if (toward >= FLICK_VELOCITY_PX_PER_MS) return true;
	if (toward <= -FLICK_VELOCITY_PX_PER_MS) return false;
	return getDrawerOpenRatio(offsetPx) >= MOBILE_DRAWER_OPEN_THRESHOLD_RATIO;
}

export type DrawerSwipeHost = {
	viewportWidth(): number;
	paused(): boolean;
	hasDrawer(side: DrawerSide): boolean;
	isOpen(side: DrawerSide): boolean;
	setOpen(side: DrawerSide, open: boolean): void;
	onDrag(drag: DrawerDrag | null): void;
};

type Drag = {
	id: number;
	side: DrawerSide;
	startOpen: boolean;
	target: EventTarget | null;
	x: number;
	y: number;
	locked: boolean;
	passive: boolean;
	offsetPx: number;
	samples: PagerSample[];
	unfollow: AbortController;
};

export function attachDrawerSwipe(root: Document, host: DrawerSwipeHost) {
	let drag: Drag | null = null;
	let suppressed: { target: Element; until: number } | null = null;

	const find = (touches: TouchList) =>
		Array.from(touches).find((touch) => touch.identifier === drag?.id);

	// Streaming output can replace the touched node mid-swipe. Its events then
	// stop bubbling to `root`, so the detached target relays them instead.
	const follow = (target: EventTarget | null) => {
		const unfollow = new AbortController();
		if (!target || target === root) return unfollow;
		const relay = (handler: (event: TouchEvent) => void) => (event: Event) => {
			if (!(target as Node).isConnected) handler(event as TouchEvent);
		};
		const options = { passive: false, signal: unfollow.signal };
		target.addEventListener("touchmove", relay(onMove), options);
		target.addEventListener("touchend", relay(onEnd), options);
		target.addEventListener("touchcancel", relay(onEnd), options);
		return unfollow;
	};

	const finish = (timeStamp: number, release: boolean) => {
		const current = drag;
		drag = null;
		if (!current) return;
		current.unfollow.abort();
		if (!current.locked) return;
		if (current.target instanceof Element) {
			const until = timeStamp + POINTER_DRAG_CLICK_SUPPRESS_MS;
			suppressed = { target: current.target, until };
		}
		const { side, offsetPx, samples } = current;
		const open = release
			? shouldSettleOpen({
					side,
					offsetPx,
					velocityX: releaseVelocity(samples, timeStamp),
				})
			: current.startOpen;
		host.setOpen(side, open && host.hasDrawer(side));
		host.onDrag(null);
	};

	function onStart(event: TouchEvent) {
		suppressed = null;
		if (drag) finish(event.timeStamp, false);
		if (event.touches.length > 1) return;
		const touch = event.changedTouches[0];
		if (!touch || host.paused() || isDrawerSwipeBlocked(event.target)) return;
		const openSide = host.isOpen("left")
			? "left"
			: host.isOpen("right")
				? "right"
				: null;
		const side = resolveDrawerSwipeSide({
			openSide,
			startX: touch.clientX,
			viewportWidth: host.viewportWidth(),
		});
		if (!side || !host.hasDrawer(side)) return;
		const startOpen = side === openSide;
		drag = {
			id: touch.identifier,
			side,
			startOpen,
			target: event.target,
			x: touch.clientX,
			y: touch.clientY,
			locked: false,
			passive: !event.cancelable,
			offsetPx: startOpen ? MOBILE_DRAWER_WIDTH_PX : 0,
			samples: [{ t: event.timeStamp, x: touch.clientX }],
			unfollow: follow(event.target),
		};
	}

	function onMove(event: TouchEvent) {
		const touch = drag && find(event.touches);
		if (!drag || !touch) return;
		if (event.touches.length > 1 || host.paused()) {
			finish(event.timeStamp, false);
			return;
		}
		const dx = touch.clientX - drag.x;
		const offsetPx = getDrawerDragOffset({
			side: drag.side,
			startOpen: drag.startOpen,
			deltaX: dx,
		});
		if (!drag.locked) {
			const axis = resolveGestureAxis({
				absDx: Math.abs(dx),
				absDy: Math.abs(touch.clientY - drag.y),
			});
			if (!axis) return;
			if (
				axis === "vertical" ||
				(!event.cancelable && !drag.passive) ||
				event.defaultPrevented ||
				offsetPx === drag.offsetPx ||
				canScrollHorizontally(drag.target, root.documentElement, dx) ||
				handlesOwnTouches(drag.target)
			) {
				finish(event.timeStamp, false);
				return;
			}
			drag.locked = true;
		}
		if (event.cancelable) event.preventDefault();
		addSample(drag.samples, event.timeStamp, touch.clientX);
		drag.offsetPx = offsetPx;
		host.onDrag({ side: drag.side, offsetPx });
	}

	function onEnd(event: TouchEvent) {
		if (drag && find(event.changedTouches))
			finish(event.timeStamp, event.type === "touchend");
	}

	function onClick(event: MouseEvent) {
		const current = suppressed;
		suppressed = null;
		const { target } = event;
		if (!current || event.timeStamp > current.until) return;
		if (!(target instanceof Element) || !current.target.contains(target))
			return;
		event.preventDefault();
		event.stopPropagation();
	}

	const listeners = new AbortController();
	const { signal } = listeners;
	root.addEventListener("touchstart", onStart, { passive: true, signal });
	root.addEventListener("touchmove", onMove, { passive: false, signal });
	root.addEventListener("touchend", onEnd, { passive: true, signal });
	root.addEventListener("touchcancel", onEnd, { passive: true, signal });
	root.addEventListener("click", onClick, { capture: true, signal });
	const cancel = () => finish(performance.now(), false);
	return {
		cancel,
		detach() {
			cancel();
			listeners.abort();
		},
	};
}
