import { resolveGestureAxis } from "#lib/gestures/axis-lock.ts";

export const PULL_REVEAL_COMMIT_PX = 48;
export const PULL_REVEAL_COLLAPSE_PX = 24;
export const PULL_REVEAL_RESISTANCE = 0.6;

export type PullRevealOptions = {
	enabled: () => boolean;
	expanded: () => boolean;
	atTop: () => boolean;
	blocked: (target: EventTarget | null) => boolean;
	onPull: (distancePx: number) => void;
	onExpand: () => void;
	onCollapse: () => void;
};

type Gesture = {
	id: number;
	x: number;
	y: number;
	target: EventTarget | null;
	axis: "horizontal" | "vertical" | null;
	mode: "pull" | "collapse" | null;
	distance: number;
};

export function attachPullReveal(
	root: EventTarget,
	options: PullRevealOptions,
): () => void {
	let gesture: Gesture | null = null;

	const touchOf = (event: TouchEvent) =>
		Array.from(event.changedTouches).find(
			(touch) => touch.identifier === gesture?.id,
		);

	const reset = () => {
		if (gesture?.mode === "pull") options.onPull(0);
		gesture = null;
	};

	const onStart = (event: TouchEvent) => {
		reset();
		const touch = event.changedTouches[0];
		if (
			!touch ||
			event.touches.length > 1 ||
			!options.enabled() ||
			options.blocked(event.target)
		)
			return;
		gesture = {
			id: touch.identifier,
			x: touch.clientX,
			y: touch.clientY,
			target: event.target,
			axis: null,
			mode: null,
			distance: 0,
		};
	};

	const onMove = (event: TouchEvent) => {
		if (!gesture) return;
		const touch = touchOf(event);
		if (!touch) return;
		if (event.touches.length > 1 || options.blocked(gesture.target)) {
			reset();
			return;
		}
		const dx = touch.clientX - gesture.x;
		const dy = touch.clientY - gesture.y;
		if (!gesture.axis) {
			gesture.axis = resolveGestureAxis({
				absDx: Math.abs(dx),
				absDy: Math.abs(dy),
			});
			if (!gesture.axis) return;
			if (gesture.axis === "horizontal") {
				gesture = null;
				return;
			}
		}
		if (!gesture.mode) {
			if (dy > 0 && !options.expanded() && options.atTop()) {
				gesture.mode = "pull";
			} else if (dy < 0 && options.expanded()) {
				gesture.mode = "collapse";
			} else {
				gesture = null;
				return;
			}
		}
		if (gesture.mode === "collapse") {
			if (-dy < PULL_REVEAL_COLLAPSE_PX) return;
			gesture = null;
			options.onCollapse();
			return;
		}
		if (event.cancelable) event.preventDefault();
		gesture.distance = Math.max(0, dy) * PULL_REVEAL_RESISTANCE;
		options.onPull(gesture.distance);
	};

	const onEnd = (event: TouchEvent) => {
		if (!gesture || !touchOf(event)) return;
		const commit =
			event.type === "touchend" &&
			gesture.mode === "pull" &&
			gesture.distance >= PULL_REVEAL_COMMIT_PX;
		reset();
		if (commit) options.onExpand();
	};

	root.addEventListener("touchstart", onStart as EventListener, {
		passive: true,
	});
	root.addEventListener("touchmove", onMove as EventListener, {
		passive: false,
	});
	root.addEventListener("touchend", onEnd as EventListener);
	root.addEventListener("touchcancel", onEnd as EventListener);
	return () => {
		reset();
		root.removeEventListener("touchstart", onStart as EventListener);
		root.removeEventListener("touchmove", onMove as EventListener);
		root.removeEventListener("touchend", onEnd as EventListener);
		root.removeEventListener("touchcancel", onEnd as EventListener);
	};
}
