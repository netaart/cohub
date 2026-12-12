import type { Attachment } from "svelte/attachments";
import { contextMenu } from "#lib/context-menu/context-menu.svelte.ts";
import {
	autoscrollStep,
	isPointerDragPointerType,
	isWithinActivateTolerance,
	POINTER_DRAG_CLICK_SUPPRESS_MS,
} from "./pointer-drag-core.ts";

const GRID_REORDER_ITEM_ATTR = "data-reorder-id";
const GRID_REORDER_EXPAND_ATTR = "data-reorder-expand";
const MOUSE_ACTIVATE_PX = 4;
const SETTLE_MS = 160;

export type GridReorderOptions = {
	enabled: boolean;
	ids: readonly string[];
	onStart: (id: string) => void;
	onMove: (ids: string[]) => void;
	onEnd: (ids: string[] | null) => void;
	onExpand?: () => void;
};

type Slot = { x: number; y: number; width: number; height: number };

type Press = {
	pointerId: number;
	id: string;
	element: HTMLElement;
	x: number;
	y: number;
	touch: boolean;
};

type Drag = {
	pointerId: number;
	id: string;
	element: HTMLElement;
	grabX: number;
	grabY: number;
	slots: Slot[];
	/** Content size without the dragged item's transform, which would otherwise grow the scroll area. */
	bounds: { width: number; height: number };
	expand: DOMRect | null;
	initial: string[];
	order: string[];
	index: number;
	clientX: number;
	clientY: number;
	frame: number;
};

function move(ids: readonly string[], from: number, to: number) {
	const next = [...ids];
	const [id] = next.splice(from, 1);
	next.splice(to, 0, id);
	return next;
}

function clamp(value: number, max: number) {
	return Math.min(Math.max(value, 0), Math.max(max, 0));
}

function nearestSlot(slots: readonly Slot[], x: number, y: number) {
	let best = 0;
	let bestDistance = Number.POSITIVE_INFINITY;
	slots.forEach((slot, index) => {
		const dx = slot.x + slot.width / 2 - x;
		const dy = slot.y + slot.height / 2 - y;
		const distance = dx * dx + dy * dy;
		if (distance < bestDistance) {
			best = index;
			bestDistance = distance;
		}
	});
	return best;
}

export function gridReorder(
	read: () => GridReorderOptions,
): Attachment<HTMLElement> {
	return (node) => {
		let press: Press | null = null;
		let drag: Drag | null = null;
		let suppressClickUntil = 0;

		const itemOf = (target: EventTarget | null) => {
			if (!(target instanceof Element)) return null;
			const item = target.closest<HTMLElement>(`[${GRID_REORDER_ITEM_ATTR}]`);
			return item && node.contains(item) ? item : null;
		};

		const content = (clientX: number, clientY: number) => {
			const rect = node.getBoundingClientRect();
			return {
				x: clientX - rect.left + node.scrollLeft,
				y: clientY - rect.top + node.scrollTop,
			};
		};

		function listen(on: boolean) {
			if (on) {
				window.addEventListener("pointermove", onPointerMove);
				window.addEventListener("pointerup", onPointerUp);
				window.addEventListener("pointercancel", onPointerCancel);
				window.addEventListener("keydown", onKeyDown, true);
				return;
			}
			window.removeEventListener("pointermove", onPointerMove);
			window.removeEventListener("pointerup", onPointerUp);
			window.removeEventListener("pointercancel", onPointerCancel);
			window.removeEventListener("keydown", onKeyDown, true);
		}

		function measure(ids: readonly string[]) {
			const elements = new Map<string, HTMLElement>();
			for (const element of node.querySelectorAll<HTMLElement>(
				`[${GRID_REORDER_ITEM_ATTR}]`,
			))
				elements.set(
					element.getAttribute(GRID_REORDER_ITEM_ATTR) ?? "",
					element,
				);
			const origin = content(0, 0);
			const slots = ids.map((id) => {
				const rect = elements.get(id)?.getBoundingClientRect();
				return rect
					? {
							x: rect.left + origin.x,
							y: rect.top + origin.y,
							width: rect.width,
							height: rect.height,
						}
					: { x: 0, y: 0, width: 0, height: 0 };
			});
			const expand =
				node
					.querySelector<HTMLElement>(`[${GRID_REORDER_EXPAND_ATTR}]`)
					?.getBoundingClientRect() ?? null;
			const bounds = { width: node.scrollWidth, height: node.scrollHeight };
			return { slots, bounds, expand };
		}

		function start(current: Press) {
			const ids = [...read().ids];
			const index = ids.indexOf(current.id);
			if (index < 0) return;
			const { slots, bounds, expand } = measure(ids);
			const own = current.element.getBoundingClientRect();
			drag = {
				pointerId: current.pointerId,
				id: current.id,
				element: current.element,
				grabX: current.x - own.left,
				grabY: current.y - own.top,
				slots,
				bounds,
				expand,
				initial: ids,
				order: ids,
				index,
				clientX: current.x,
				clientY: current.y,
				frame: 0,
			};
			current.element.style.transition = "";
			current.element.setAttribute("data-reorder-dragging", "");
			node.setAttribute("data-reorder-active", "");
			read().onStart(current.id);
			track();
			startAutoscroll();
		}

		function startAutoscroll() {
			if (drag && !drag.frame && node.scrollHeight > node.clientHeight)
				drag.frame = requestAnimationFrame(autoscroll);
		}

		function expand() {
			if (!drag?.expand) return;
			drag.expand = null;
			read().onExpand?.();
			requestAnimationFrame(() => {
				if (!drag) return;
				const known = new Set(drag.order);
				const revealed = read().ids.filter((id) => !known.has(id));
				drag.order = [...drag.order, ...revealed];
				drag.initial = [...drag.initial, ...revealed];
				drag.element.style.transform = "";
				({ slots: drag.slots, bounds: drag.bounds } = measure(drag.order));
				track();
				startAutoscroll();
			});
		}

		function track() {
			if (!drag) return;
			const point = content(drag.clientX, drag.clientY);
			const own = drag.slots[drag.index];
			const left = clamp(point.x - drag.grabX, drag.bounds.width - own.width);
			const top = clamp(point.y - drag.grabY, drag.bounds.height - own.height);
			const target = nearestSlot(
				drag.slots,
				left + own.width / 2,
				top + own.height / 2,
			);
			if (target !== drag.index) {
				drag.order = move(drag.order, drag.index, target);
				drag.index = target;
				read().onMove(drag.order);
			}
			const slot = drag.slots[drag.index];
			drag.element.style.transform = `translate(${left - slot.x}px, ${top - slot.y}px)`;
			const zone = drag.expand;
			if (
				zone &&
				drag.clientX >= zone.left &&
				drag.clientX <= zone.right &&
				drag.clientY >= zone.top &&
				drag.clientY <= zone.bottom
			)
				expand();
		}

		function autoscroll() {
			if (!drag) return;
			const step = autoscrollStep(drag.clientY, node.getBoundingClientRect());
			const next = clamp(
				node.scrollTop + step,
				drag.bounds.height - node.clientHeight,
			);
			if (next !== node.scrollTop) {
				node.scrollTop = next;
				track();
			}
			drag.frame = requestAnimationFrame(autoscroll);
		}

		function finish(commit: boolean) {
			const current = drag;
			drag = null;
			press = null;
			listen(false);
			if (!current) return;
			cancelAnimationFrame(current.frame);
			const { element } = current;
			element.removeAttribute("data-reorder-dragging");
			node.removeAttribute("data-reorder-active");
			element.style.transition = `transform ${SETTLE_MS}ms cubic-bezier(0.2, 0, 0, 1)`;
			element.style.transform = "";
			window.setTimeout(() => {
				if (!element.hasAttribute("data-reorder-dragging"))
					element.style.transition = "";
			}, SETTLE_MS);
			suppressClickUntil = Date.now() + POINTER_DRAG_CLICK_SUPPRESS_MS;
			const changed = current.order.some(
				(id, index) => id !== current.initial[index],
			);
			read().onEnd(commit && changed ? current.order : null);
		}

		function onPointerDown(event: PointerEvent) {
			if (drag || !event.isPrimary || !read().enabled) return;
			const touch = isPointerDragPointerType(event.pointerType);
			if (!touch && event.button !== 0) return;
			const element = itemOf(event.target);
			const id = element?.getAttribute(GRID_REORDER_ITEM_ATTR);
			if (!element || !id) return;
			press = {
				pointerId: event.pointerId,
				id,
				element,
				x: event.clientX,
				y: event.clientY,
				touch,
			};
			listen(true);
		}

		function onPointerMove(event: PointerEvent) {
			if (drag) {
				if (event.pointerId !== drag.pointerId) return;
				drag.clientX = event.clientX;
				drag.clientY = event.clientY;
				track();
				return;
			}
			if (!press || event.pointerId !== press.pointerId) return;
			const dx = event.clientX - press.x;
			const dy = event.clientY - press.y;
			if (!press.touch) {
				if (Math.hypot(dx, dy) >= MOUSE_ACTIVATE_PX) start(press);
				return;
			}
			if (isWithinActivateTolerance(dx, dy)) return;
			// Moving before the hold opened the menu is a scroll, not a drag.
			const menuTarget = contextMenu.current?.target;
			if (!menuTarget || !press.element.contains(menuTarget)) {
				press = null;
				listen(false);
				return;
			}
			contextMenu.close();
			start(press);
		}

		function onPointerUp(event: PointerEvent) {
			if (drag?.pointerId === event.pointerId) finish(true);
			else if (press?.pointerId === event.pointerId) {
				press = null;
				listen(false);
			}
		}

		function onPointerCancel(event: PointerEvent) {
			if (drag?.pointerId === event.pointerId) finish(false);
			else if (press?.pointerId === event.pointerId) {
				press = null;
				listen(false);
			}
		}

		function onKeyDown(event: KeyboardEvent) {
			if (!drag || event.key !== "Escape") return;
			event.preventDefault();
			event.stopPropagation();
			finish(false);
		}

		function onClickCapture(event: MouseEvent) {
			if (Date.now() >= suppressClickUntil) return;
			suppressClickUntil = 0;
			event.preventDefault();
			event.stopPropagation();
		}

		function onDragStart(event: DragEvent) {
			if (itemOf(event.target)) event.preventDefault();
		}

		node.addEventListener("pointerdown", onPointerDown, { passive: true });
		node.addEventListener("click", onClickCapture, true);
		node.addEventListener("dragstart", onDragStart);

		return () => {
			finish(false);
			node.removeEventListener("pointerdown", onPointerDown);
			node.removeEventListener("click", onClickCapture, true);
			node.removeEventListener("dragstart", onDragStart);
		};
	};
}
