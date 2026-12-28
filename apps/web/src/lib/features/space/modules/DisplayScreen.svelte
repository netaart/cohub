<script lang="ts">
import {
	DISPLAY_QUALITIES,
	type DisplayInputEvent,
	type DisplayModifierKey,
	type DisplayQuality,
} from "@cohub/protocol/display";
import type { SpacePresenceUser } from "@neta-art/cohub";
import {
	ChevronLeft,
	Circle,
	Clipboard,
	Command,
	Keyboard,
	Loader2,
	Maximize,
	Minimize,
	MonitorOff,
	MousePointer2,
	Pin,
	PinOff,
	RefreshCw,
	Shrink,
	SlidersHorizontal,
	Square,
	X,
	ZoomIn,
} from "lucide-svelte";
import { onDestroy, type Snippet, untrack } from "svelte";
import { MediaQuery } from "svelte/reactivity";
import { identityColor } from "#lib/avatar-identity.ts";
import { contextMenu } from "#lib/context-menu/context-menu.svelte.ts";
import { holdHostKeys } from "#lib/host-tabs.ts";
import { getLocale } from "#lib/i18n/locale.svelte.ts";
import { claimKeyboard } from "#lib/keyboard.ts";
import { m } from "#lib/paraglide/messages.js";
import { displayUserName } from "../space-utils.ts";
import DisplayCursors, {
	type DisplayCursorMark,
	type DisplayRect,
} from "./DisplayCursors.svelte";
import DisplayKeyboard, {
	DISPLAY_KEY_BAR_HEIGHT,
} from "./DisplayKeyboard.svelte";
import DisplayViewers from "./DisplayViewers.svelte";
import { createDisplayCamera } from "./display-camera.svelte.ts";
import {
	containedRect,
	createModifierSync,
	eventModifiers,
	keyboardInput,
	remoteMeta,
	textBatches,
	toDisplayPoint,
	wheelFraction,
} from "./display-input.ts";
import { readDisplayQuality, writeDisplayQuality } from "./display-quality.ts";
import {
	createDisplayTouch,
	type DisplayTouchIntent,
	type DisplayTouchMode,
	readDisplayTouchMode,
	writeDisplayTouchMode,
} from "./display-touch.ts";
import type { DisplayProblem, DisplayView } from "./display-view.svelte.ts";
import { actualScale } from "./display-viewport.ts";
import type { PreviewHeaderAction } from "./preview-header.ts";

type Controls = {
	actions: PreviewHeaderAction[];
	/** How the connection is doing and who else is watching. */
	status: Snippet;
};

type Props = {
	view: DisplayView;
	/** Names the screen until it says what it is called. */
	label: string;
	active: boolean;
	canControl: boolean;
	people?: SpacePresenceUser[];
	/** The host's own actions, beside the screen's. */
	actions?: PreviewHeaderAction[];
	header?: Snippet<[Controls]>;
	footer?: Snippet<[Controls]>;
	overlay?: Snippet;
	/** Shown at the bottom of the live picture when the screen has nothing to say itself. */
	floating?: Snippet<[controllable: boolean]>;
	/** Replaces what the screen says about a problem. */
	explain?: Snippet<[problem: DisplayProblem]>;
};

const {
	view,
	label,
	active,
	canControl,
	people = [],
	actions = [],
	header,
	footer,
	overlay,
	floating,
	explain,
}: Props = $props();

const BAR_IDLE_MS = 3_000;
const ZOOM_STEP = 1.25;
const NOTICE_MS = 2_500;
const AUTO_KEYBOARD_MS = 1_500;
const FOCUS_LOST_MS = 400;
const REVEAL_SETTLE_MS = 250;
const FIELD_SLOP = 0.01;
const TRACKPAD_GAIN = { base: 1, max: 2.5, from: 4, per: 12 } as const;
const SCROLL_STEP = { notch: 1 / 20, fine: 1 / 500 } as const;

type KeyboardLock = {
	lock?: (codes?: string[]) => Promise<void>;
	unlock?: () => void;
};
const keyboardLock = () =>
	(globalThis.navigator as { keyboard?: KeyboardLock } | undefined)?.keyboard;
const canFullscreen =
	typeof document !== "undefined" && document.fullscreenEnabled === true;

const locale = $derived(getLocale());
const coarse = new MediaQuery("(pointer: coarse)");
const phase = $derived(view.phase);
const display = $derived(view.display);
const stats = $derived(view.stats);
const controllable = $derived(
	phase.kind === "live" &&
		display?.input === true &&
		view.connection?.control === true,
);
const desktop = $derived(display?.desktop === true);
const meta = $derived(remoteMeta(display?.platform));
const remoteFocus = $derived(controllable ? view.focus : null);

let viewport = $state<HTMLDivElement | null>(null);
let fullscreen = $state(false);
let barShown = $state(true);
let barPinned = $state(false);
let barAt = 0;
let barTimer: ReturnType<typeof setTimeout> | null = null;
let wakeLock: { release: () => Promise<void>; released?: boolean } | null =
	null;
let video = $state<HTMLVideoElement | null>(null);
let canvas = $state<HTMLCanvasElement | null>(null);
/** What the picture comes from, and its size. */
let source = $state<"still" | "video">("video");
let size = $state.raw<{ width: number; height: number } | null>(null);
let stage = $state<HTMLDivElement | null>(null);
let surface = $state<HTMLDivElement | null>(null);
let keyboard = $state<DisplayKeyboard | null>(null);
let keyboardOpen = $state(false);
let touchMode = $state<DisplayTouchMode>(readDisplayTouchMode());
const pointerMode = $derived<DisplayTouchMode>(desktop ? touchMode : "touch");
let quality = $state<DisplayQuality>(readDisplayQuality());
let pageVisible = $state(
	typeof document === "undefined" || document.visibilityState === "visible",
);
let notice = $state<string | null>(null);
let noticeTimer: ReturnType<typeof setTimeout> | null = null;
let showDetails = $state(false);
let clipboardOpen = $state(false);
let clipboardDraft = $state("");
let clipboardDirty = false;
let clipboardNote = $state<string | null>(null);
let clipboardTimer: ReturnType<typeof setTimeout> | null = null;

const camera = createDisplayCamera({
	surface: () => surface,
	picture: () => size,
	stage: () => stage,
	covered: () => (keyboardOpen ? DISPLAY_KEY_BAR_HEIGHT : 0),
});

let picture = $state<DisplayRect | null>(null);
let shownEdge = $state(0);
function measureOverlay() {
	const box = surface?.getBoundingClientRect();
	picture =
		box && size
			? containedRect(
					{ left: 0, top: 0, width: box.width, height: box.height },
					size.width,
					size.height,
				)
			: null;
	const shown = picture ?? box;
	if (shown) shownEdge = Math.max(shown.width, shown.height);
}
const profiles = $derived(
	new Map(people.map((user) => [user.userId, user.profile])),
);
/** Where the machine's own pointer is, when the machine does not draw it into the picture. */
const machinePointer = $derived.by(() => {
	const cursor = view.screenCursor;
	return phase.kind === "live" && cursor?.visible ? cursor : null;
});

const cursorMarks = $derived.by((): DisplayCursorMark[] => {
	if (phase.kind !== "live") return [];

	const marks: DisplayCursorMark[] = view.cursors.map((cursor) => ({
		key: `user:${cursor.userId}`,
		x: cursor.x,
		y: cursor.y,
		color: identityColor(cursor.userId),
		label: displayUserName(profiles.get(cursor.userId), cursor.userId),
	}));
	// Stills leave the pointer out; a mouse shows its own.
	if (source === "still" && pointerMode === "trackpad" && coarse.current)
		marks.push({
			key: "own",
			x: cursor?.x ?? 0.5,
			y: cursor?.y ?? 0.5,
			color: "var(--brand)",
		});
	if (machinePointer)
		marks.push({
			key: "machine",
			x: machinePointer.x,
			y: machinePointer.y,
			color: "#fff",
			shape: machinePointer.shape,
		});
	const pointer = view.pointer;
	if (pointer)
		marks.push({
			key: "agent",
			agent: true,
			x: pointer.x,
			y: pointer.y,
			kind: pointer.kind,
			seq: pointer.seq,
			color: identityColor(pointer.sessionId ?? "agent"),
		});
	return marks;
});

const touch = createDisplayTouch({
	mode: () => pointerMode,
	emit: onTouch,
});

$effect(() => {
	view.setWanted(active && pageVisible);
});

$effect(() => {
	const sync = () => {
		const was = fullscreen;
		fullscreen = viewport !== null && document.fullscreenElement === viewport;
		if (was && !fullscreen) {
			keyboardLock()?.unlock?.();
			releaseBar();
		}
		if (fullscreen) wakeBar();
	};
	document.addEventListener("fullscreenchange", sync);
	return () => document.removeEventListener("fullscreenchange", sync);
});

$effect(() => {
	if (!active && untrack(() => fullscreen))
		void document.exitFullscreen().catch(() => undefined);
});

$effect(() => {
	if (fullscreen) {
		void holdScreen();
		return;
	}
	releaseScreen();
});

$effect(() => {
	if (!fullscreen) return;
	const wake = () => wakeBar();
	window.addEventListener("pointermove", wake);
	window.addEventListener("pointerdown", wake);
	return () => {
		window.removeEventListener("pointermove", wake);
		window.removeEventListener("pointerdown", wake);
	};
});

$effect(() => {
	const nudge = () => view.nudge();
	window.addEventListener("online", nudge);
	return () => window.removeEventListener("online", nudge);
});

$effect(() => {
	const release = () => send([], []);
	const update = () => {
		pageVisible = document.visibilityState === "visible";
		if (!pageVisible) release();
		else if (fullscreen) void holdScreen();
	};
	document.addEventListener("visibilitychange", update);
	window.addEventListener("blur", release);
	return () => {
		document.removeEventListener("visibilitychange", update);
		window.removeEventListener("blur", release);
	};
});

// Access can arrive after the window opened, e.g. from a link: follow it.
$effect(() => {
	const wanted = canControl;
	const current = view.connection;
	if (current && current.control !== wanted) untrack(() => view.reconnect());
});

$effect(() => {
	const element = video;
	if (!element) return;
	const { stream } = view;
	// The last frame stays up until a still replaces it.
	if (!stream && untrack(() => source) === "video" && element.videoWidth)
		paint(element, element.videoWidth, element.videoHeight);
	element.srcObject = stream;
});

$effect(() =>
	view.connection?.on("still", (still) => {
		if (source === "video" && view.stream) return;
		paint(still, still.width, still.height);
		view.frameShown();
	}),
);

$effect(() => {
	view.connection?.setQuality(quality);
});

$effect(() => {
	view.connection?.setSize?.(
		shownEdge * camera.scale * window.devicePixelRatio,
	);
});

$effect(() => {
	if (view.inputError === 0) return;
	flash(m.display_input_failed({}, { locale }));
	untrack(() => {
		if (!modifiers.held.length) return;
		modifiers.forget();
		send([], []);
	});
});

$effect(() => {
	if (!(active && controllable)) untrack(() => keyboard?.hide());
});

$effect(() => {
	const element = surface;
	if (!element) return;
	const refit = () => {
		camera.refit();
		measureOverlay();
		if (keyboardOpen) scheduleReveal();
	};
	const observer = new ResizeObserver(refit);
	observer.observe(element);
	window.visualViewport?.addEventListener("resize", refit);
	return () => {
		observer.disconnect();
		window.visualViewport?.removeEventListener("resize", refit);
	};
});

$effect(() => {
	const focus = remoteFocus;
	untrack(() => followFocus(focus));
});

onDestroy(() => {
	touch.dispose();
	camera.dispose();
	for (const timer of [
		noticeTimer,
		wheelTimer,
		focusLostTimer,
		revealTimer,
		barTimer,
		clipboardTimer,
	])
		if (timer) clearTimeout(timer);
	releaseScreen();
	if (frame) cancelAnimationFrame(frame);
	if (scrollFrame) cancelAnimationFrame(scrollFrame);
	if (wheelTimer) cancelAnimationFrame(wheelTimer);
});

export function flash(text: string) {
	notice = text;
	if (noticeTimer) clearTimeout(noticeTimer);
	noticeTimer = setTimeout(() => {
		notice = null;
	}, NOTICE_MS);
}

const modifiers = createModifierSync();
let modifiersOn: typeof view.connection = null;

function send(
	events: DisplayInputEvent[],
	held?: readonly DisplayModifierKey[],
) {
	const connection = view.connection;
	if (!controllable || !connection) return;
	if (connection !== modifiersOn) {
		modifiersOn = connection;
		modifiers.clear();
	}
	const lead = held && desktop ? modifiers.to(held) : [];
	const batch = [...lead, ...events];
	if (batch.length && !connection.sendInput(batch) && lead.length)
		modifiers.clear();
}

function latched(): DisplayModifierKey[] {
	return keyboard?.modifiers() ?? [];
}

function unlatch() {
	keyboard?.consume();
	send([], []);
}

function contentRect() {
	if (!stage || !size) return null;
	return containedRect(stage.getBoundingClientRect(), size.width, size.height);
}

function pointAt(clientX: number, clientY: number, clamp = false) {
	const rect = contentRect();
	return rect && toDisplayPoint(clientX, clientY, rect, clamp);
}

const POINTER_BUTTONS = ["primary", "middle", "secondary"] as const;
type Point = { x: number; y: number };

let pointerId: number | null = null;
let pointerButton: (typeof POINTER_BUTTONS)[number] = "primary";
let pendingMove: Point | null = null;
let frame = 0;

function flushMove() {
	if (frame) cancelAnimationFrame(frame);
	frame = 0;
	if (!pendingMove) return;
	send([{ type: "pointer", action: "move", ...pendingMove }]);
	pendingMove = null;
}

function queueMove(point: Point) {
	pendingMove = point;
	frame ||= requestAnimationFrame(flushMove);
}

function click(point: Point, button: (typeof POINTER_BUTTONS)[number]) {
	flushMove();
	send(
		[
			{ type: "pointer", action: "down", ...point, button },
			{ type: "pointer", action: "up", ...point, button },
		],
		latched(),
	);
	unlatch();
}

function focusSurface() {
	if (!keyboardOpen) surface?.focus({ preventScroll: true });
}

let tappedAt = Number.NEGATIVE_INFINITY;
let lastTap: Point | null = null;

function noteTap(point: Point) {
	tappedAt = performance.now();
	lastTap = point;
	keyboard?.reset();
}

function onPointerDown(event: PointerEvent) {
	if (!controllable) return;
	if (event.pointerType === "touch") {
		event.preventDefault();
		focusSurface();
		surface?.setPointerCapture(event.pointerId);
		touch.down(event.pointerId, event.clientX, event.clientY, event.timeStamp);
		return;
	}
	if (!event.isPrimary || pointerId !== null) return;
	const button = POINTER_BUTTONS[event.button];
	if (!button || (button !== "primary" && !desktop)) return;
	const point = pointAt(event.clientX, event.clientY);
	if (!point) return;
	event.preventDefault();
	focusSurface();
	surface?.setPointerCapture(event.pointerId);
	pointerId = event.pointerId;
	pointerButton = button;
	noteTap(point);
	send(
		[{ type: "pointer", action: "down", ...point, button }],
		eventModifiers(event, meta),
	);
}

function onPointerMove(event: PointerEvent) {
	if (event.pointerType === "mouse")
		view.connection?.sendCursor(pointAt(event.clientX, event.clientY));
	if (event.pointerType === "touch") {
		touch.move(event.pointerId, event.clientX, event.clientY);
		return;
	}
	const hover =
		pointerId === null &&
		controllable &&
		desktop &&
		event.pointerType === "mouse";
	if (event.pointerId !== pointerId && !hover) return;
	const point = pointAt(event.clientX, event.clientY, !hover);
	if (point) queueMove(point);
}

function onPointerEnd(event: PointerEvent) {
	if (event.pointerType === "touch") {
		if (event.type === "pointercancel") touch.cancel(event.pointerId);
		else
			touch.up(event.pointerId, event.clientX, event.clientY, event.timeStamp);
		return;
	}
	if (event.pointerId !== pointerId) return;
	pointerId = null;
	flushMove();
	const point = pointAt(event.clientX, event.clientY, true);
	if (event.type === "pointercancel" || !point) {
		send([{ type: "pointer", action: "cancel", x: 0, y: 0 }]);
		return;
	}
	send(
		[{ type: "pointer", action: "up", ...point, button: pointerButton }],
		eventModifiers(event, meta),
	);
}

let cursor = $state.raw<Point | null>(null);

function cursorAt(): Point | null {
	if (cursor) return cursor;
	const box = surface?.getBoundingClientRect();
	return box
		? pointAt(box.left + box.width / 2, box.top + box.height / 2, true)
		: null;
}

function moveCursor(dx: number, dy: number) {
	const rect = contentRect();
	const from = cursorAt();
	if (!rect || !from || rect.width <= 0 || rect.height <= 0) return;
	const { base, max, from: start, per } = TRACKPAD_GAIN;
	const gain = Math.min(
		max,
		base + Math.max(0, (Math.hypot(dx, dy) - start) / per),
	);
	const unit = (value: number) => Math.min(1, Math.max(0, value));
	cursor = {
		x: unit(from.x + (dx * gain) / rect.width),
		y: unit(from.y + (dy * gain) / rect.height),
	};
	queueMove(cursor);
	camera.follow(cursor.x, cursor.y);
}

let touchScroll = { dx: 0, dy: 0, x: 0.5, y: 0.5 };
let scrollFrame = 0;

function scrollBy(dx: number, dy: number, at: Point | null) {
	const rect = contentRect();
	if (!rect || !at || rect.width <= 0 || rect.height <= 0) return;
	touchScroll = {
		dx: touchScroll.dx - dx / rect.width,
		dy: touchScroll.dy - dy / rect.height,
		...at,
	};
	scrollFrame ||= requestAnimationFrame(flushScroll);
}

function flushScroll() {
	scrollFrame = 0;
	const step =
		display?.platform === "macos" ? SCROLL_STEP.fine : SCROLL_STEP.notch;
	const take = (value: number) => Math.trunc(value / step) * step;
	const dx = take(touchScroll.dx);
	const dy = take(touchScroll.dy);
	touchScroll = {
		...touchScroll,
		dx: touchScroll.dx - dx,
		dy: touchScroll.dy - dy,
	};
	const clamp = (value: number) => Math.max(-1, Math.min(1, value));
	if (dx || dy)
		send([
			{
				type: "scroll",
				x: touchScroll.x,
				y: touchScroll.y,
				dx: clamp(dx),
				dy: clamp(dy),
			},
		]);
}

let pressed = false;

function onTouch(intent: DisplayTouchIntent) {
	switch (intent.type) {
		case "press": {
			const point = pointAt(intent.x, intent.y);
			pressed = point !== null;
			if (!point) return;
			noteTap(point);
			send(
				[{ type: "pointer", action: "down", ...point, button: "primary" }],
				latched(),
			);
			return;
		}
		case "drag": {
			const point = pressed && pointAt(intent.x, intent.y, true);
			if (point) queueMove(point);
			return;
		}
		case "release": {
			if (!pressed) return;
			pressed = false;
			flushMove();
			const point = pointAt(intent.x, intent.y, true);
			send([
				{
					type: "pointer",
					action: point ? "up" : "cancel",
					...(point ?? { x: 0, y: 0 }),
				},
			]);
			unlatch();
			if (point) tapField(point);
			return;
		}
		case "cancel":
			if (!pressed) return;
			pressed = false;
			pendingMove = null;
			send([{ type: "pointer", action: "cancel", x: 0, y: 0 }]);
			return;
		case "move":
			moveCursor(intent.dx, intent.dy);
			return;
		case "tap":
		case "hold":
		case "drop": {
			const point = cursorAt();
			if (!point) return;
			if (intent.type === "tap") {
				noteTap(point);
				click(point, "primary");
				tapField(point);
				return;
			}
			flushMove();
			const hold = intent.type === "hold";
			send(
				[
					{
						type: "pointer",
						action: hold ? "down" : "up",
						...point,
						button: "primary",
					},
				],
				hold ? latched() : undefined,
			);
			if (!hold) unlatch();
			return;
		}
		case "secondary": {
			const point =
				pointerMode === "trackpad" ? cursorAt() : pointAt(intent.x, intent.y);
			if (desktop && point) click(point, "secondary");
			return;
		}
		case "pinch": {
			if (intent.zoom) camera.zoom(intent.scale, intent.x, intent.y);
			const scrolls = !intent.zoom && desktop;
			const rest =
				scrolls && pointerMode === "trackpad"
					? intent
					: camera.pan(intent.dx, intent.dy);
			if (scrolls) {
				const at =
					pointerMode === "trackpad"
						? cursorAt()
						: pointAt(intent.x, intent.y, true);
				scrollBy(rest.dx, rest.dy, at);
			}
			return;
		}
		case "settle":
			touchScroll = { ...touchScroll, dx: 0, dy: 0 };
			return;
	}
}

let wheelScroll = {
	dx: 0,
	dy: 0,
	x: 0.5,
	y: 0.5,
	held: [] as DisplayModifierKey[],
};
let wheelTimer = 0;

function flushWheel() {
	wheelTimer = 0;
	const clamp = (value: number) => Math.max(-1, Math.min(1, value));
	const { dx, dy, x, y, held } = wheelScroll;
	wheelScroll = { dx: 0, dy: 0, x, y, held: [] };
	const scroll: DisplayInputEvent = {
		type: "scroll",
		x,
		y,
		dx: clamp(dx),
		dy: clamp(dy),
	};
	if (dx || dy) send(desktop ? modifiers.around(held, [scroll]) : [scroll]);
}

function onWheel(event: WheelEvent) {
	if (!controllable) return;
	const rect = contentRect();
	const point = rect && toDisplayPoint(event.clientX, event.clientY, rect);
	if (!rect || !point) return;
	event.preventDefault();
	// A pinch on a trackpad arrives as ⌃-wheel; it zooms the view, not the screen.
	if (event.ctrlKey) {
		zoomBy(Math.exp(-event.deltaY * 0.01), event.clientX, event.clientY);
		return;
	}
	wheelScroll = {
		dx:
			wheelScroll.dx + wheelFraction(event.deltaX, event.deltaMode, rect.width),
		dy:
			wheelScroll.dy +
			wheelFraction(event.deltaY, event.deltaMode, rect.height),
		...point,
		// The browser has already turned ⇧-wheel sideways; other modifiers go with it.
		held: eventModifiers(event, meta).filter((key) => key !== "Shift"),
	};
	wheelTimer ||= requestAnimationFrame(flushWheel);
}

function remoteKeys(event: KeyboardEvent) {
	return controllable ? keyboardInput(event, desktop, meta) : null;
}

function onKeyDown(event: KeyboardEvent) {
	const input = remoteKeys(event);
	if (!input) return;
	event.preventDefault();
	event.stopPropagation();
	send(input.events, input.held);
}

function onKeyUp(event: KeyboardEvent) {
	const still = eventModifiers(event, meta);
	send(
		[],
		modifiers.held.filter((key) => still.includes(key)),
	);
}

function onPaste(event: ClipboardEvent) {
	if (!controllable) return;
	const text = event.clipboardData?.getData("text/plain");
	if (!text) return;
	event.preventDefault();
	for (const batch of textBatches(text)) send(batch, []);
}

/**
 * The remote surface takes pointer, wheel, key and paste input itself, the
 * way the Board stage does; wheel and Safari's pinch must be non-passive to
 * keep the page still.
 */
function remoteInput(node: HTMLElement, enabled: boolean) {
	const keepStill = (event: Event) => {
		if (controllable) event.preventDefault();
	};
	let releaseKeys: (() => void) | null = null;
	const holdKeys = () => {
		if (controllable) releaseKeys ??= holdHostKeys();
	};
	const freeKeys = () => {
		releaseKeys?.();
		releaseKeys = null;
	};
	const onBlur = () => {
		send([], []);
		freeKeys();
	};
	const listeners: Array<
		[string, (event: never) => void, AddEventListenerOptions?]
	> = [
		["pointerdown", onPointerDown],
		["pointermove", onPointerMove],
		["pointerup", onPointerEnd],
		["pointercancel", onPointerEnd],
		["pointerleave", () => view.connection?.sendCursor(null)],
		["wheel", onWheel, { passive: false }],
		["gesturestart", keepStill, { passive: false }],
		["keydown", onKeyDown],
		["keyup", onKeyUp],
		["focus", holdKeys],
		["blur", onBlur],
		["paste", onPaste],
		["contextmenu", keepStill],
	];
	for (const [type, listener, options] of listeners)
		node.addEventListener(type, listener as EventListener, options);
	const release = claimKeyboard(node, (event) => remoteKeys(event) !== null);
	const focusable = (value: boolean) => {
		node.tabIndex = value ? 0 : -1;
		if (!value) freeKeys();
		else if (document.activeElement === node) holdKeys();
	};
	focusable(enabled);
	return {
		update: focusable,
		destroy() {
			for (const [type, listener] of listeners)
				node.removeEventListener(type, listener as EventListener);
			release();
			freeKeys();
		},
	};
}

let autoKeyboard = false;
let focusLostTimer: ReturnType<typeof setTimeout> | null = null;
let revealTimer: ReturnType<typeof setTimeout> | null = null;
let zoomedFor = "";

function followFocus(focus: typeof remoteFocus) {
	if (focusLostTimer) clearTimeout(focusLostTimer);
	focusLostTimer = null;
	if (!focus) {
		if (autoKeyboard)
			focusLostTimer = setTimeout(() => {
				focusLostTimer = null;
				if (autoKeyboard) keyboard?.hide();
			}, FOCUS_LOST_MS);
		return;
	}
	if (keyboardOpen) scheduleReveal();
	else if (coarse.current && performance.now() - tappedAt < AUTO_KEYBOARD_MS) {
		autoKeyboard = true;
		keyboard?.show(true);
	}
}

function tapField(point: Point) {
	const focus = remoteFocus;
	if (!focus || keyboardOpen || !coarse.current) return;
	const [x, y, width, height] = focus.bounds;
	const slop = FIELD_SLOP;
	const inside =
		point.x >= x - slop &&
		point.x <= x + width + slop &&
		point.y >= y - slop &&
		point.y <= y + height + slop;
	if (!inside) return;
	autoKeyboard = true;
	keyboard?.show();
}

function showKeyboard() {
	autoKeyboard = false;
	keyboard?.show();
}

function onKeyboardOpen(open: boolean) {
	keyboardOpen = open;
	if (open) {
		scheduleReveal();
		return;
	}
	autoKeyboard = false;
	zoomedFor = "";
	send([], []);
	camera.refit();
}

function scheduleReveal() {
	if (revealTimer) clearTimeout(revealTimer);
	revealTimer = setTimeout(revealCaret, REVEAL_SETTLE_MS);
}

function revealCaret() {
	revealTimer = null;
	if (!keyboardOpen) return;
	const focus = remoteFocus;
	if (focus) {
		const key = focus.bounds.join();
		camera.reveal(focus.bounds, key !== zoomedFor);
		zoomedFor = key;
	} else if (lastTap) camera.reveal([lastTap.x, lastTap.y, 0, 0], false);
}

function setTouchMode(mode: DisplayTouchMode) {
	touchMode = mode;
	cursor = null;
	writeDisplayTouchMode(mode);
}

const qualityLabels: Record<DisplayQuality, () => string> = {
	auto: () => m.display_quality_auto({}, { locale }),
	sharp: () => m.display_quality_sharp({}, { locale }),
	smooth: () => m.display_quality_smooth({}, { locale }),
};

function chooseQuality(target: HTMLElement) {
	contextMenu.toggle({
		target,
		sheet: false,
		source: () => ({
			title: m.display_quality({}, { locale }),
			items: DISPLAY_QUALITIES.map((option) => ({
				id: option,
				label: qualityLabels[option](),
				checked: quality === option,
				run: () => {
					quality = option;
					writeDisplayQuality(option);
				},
			})),
		}),
	});
}

function openClipboard() {
	if (clipboardOpen) {
		clipboardOpen = false;
		return;
	}
	clipboardDraft = view.clipboard?.text ?? "";
	clipboardDirty = false;
	flashClipboard(null);
	clipboardOpen = true;
}

function flashClipboard(text: string | null) {
	if (clipboardTimer) clearTimeout(clipboardTimer);
	clipboardTimer = null;
	clipboardNote = text;
	if (text)
		clipboardTimer = setTimeout(() => {
			clipboardTimer = null;
			clipboardNote = null;
		}, NOTICE_MS);
}

async function copyClipboard() {
	if (!clipboardDraft) return;
	try {
		await navigator.clipboard.writeText(clipboardDraft);
		flashClipboard(m.display_clipboard_copied({}, { locale }));
	} catch {
		flashClipboard(m.display_clipboard_failed({}, { locale }));
	}
}

function sendClipboard() {
	if (!controllable || !clipboardDraft) return;
	view.setClipboard(clipboardDraft);
	clipboardDirty = false;
	flashClipboard(m.display_clipboard_sent({}, { locale }));
}

$effect(() => {
	const text = view.clipboard?.text ?? "";
	if (!clipboardOpen || clipboardDirty) return;
	if (untrack(() => clipboardDraft) !== text) clipboardDraft = text;
});

async function toggleFullscreen() {
	if (fullscreen) {
		await document.exitFullscreen().catch(() => undefined);
		return;
	}
	try {
		await viewport?.requestFullscreen({ navigationUI: "hide" });
	} catch {
		return;
	}
	if (!controllable) return;
	surface?.focus();
	if (desktop)
		await keyboardLock()
			?.lock?.()
			.catch(() => undefined);
}

function wakeBar() {
	if (!fullscreen) return;
	barAt = performance.now();
	barShown = true;
	if (barPinned || barTimer) return;
	barTimer = setTimeout(barTick, BAR_IDLE_MS);
}

function barTick() {
	barTimer = null;
	if (!fullscreen || barPinned) return;
	const idle = performance.now() - barAt;
	if (idle < BAR_IDLE_MS) barTimer = setTimeout(barTick, BAR_IDLE_MS - idle);
	else barShown = false;
}

function releaseBar() {
	if (barTimer) clearTimeout(barTimer);
	barTimer = null;
	barShown = true;
}

function togglePin() {
	barPinned = !barPinned;
	if (barPinned) {
		if (barTimer) clearTimeout(barTimer);
		barTimer = null;
		barShown = true;
	} else {
		wakeBar();
	}
}

function showBar() {
	barShown = true;
	wakeBar();
}

async function holdScreen() {
	if (coarse.current) {
		const orientation = screen.orientation as
			| (ScreenOrientation & { lock?: (mode: string) => Promise<void> })
			| undefined;
		orientation?.lock?.("landscape").catch(() => undefined);
	}
	if ((wakeLock && !wakeLock.released) || !("wakeLock" in navigator)) return;
	try {
		wakeLock = await navigator.wakeLock.request("screen");
	} catch {
		wakeLock = null;
	}
}

function releaseScreen() {
	void wakeLock?.release().catch(() => undefined);
	wakeLock = null;
	(
		screen.orientation as
			| (ScreenOrientation & { unlock?: () => void })
			| undefined
	)?.unlock?.();
}

function originalScale() {
	const box = surface?.getBoundingClientRect();
	if (!box || !size) return 1;
	const content = containedRect(
		{ left: 0, top: 0, width: box.width, height: box.height },
		size.width,
		size.height,
	);
	return actualScale(content.width, size.width, window.devicePixelRatio || 1);
}

function zoomBy(factor: number, clientX?: number, clientY?: number) {
	const box = surface?.getBoundingClientRect();
	if (!box) return;
	camera.zoom(
		factor,
		clientX ?? box.left + box.width / 2,
		clientY ?? box.top + box.height / 2,
	);
}

function chooseView(target: HTMLElement) {
	const actual = originalScale();
	const atFit = camera.scale <= 1.01;
	const atActual = actual > 1.05 && Math.abs(camera.scale - actual) < 0.02;
	const items = [
		{
			id: "fit",
			label: m.display_fit({}, { locale }),
			checked: atFit,
			run: () => camera.fit(),
		},
		...(actual > 1.05
			? [
					{
						id: "actual",
						label: m.display_view_actual({}, { locale }),
						checked: atActual,
						run: () => camera.to(actual),
					},
				]
			: []),
		{
			id: "in",
			label: m.display_view_zoom_in({}, { locale }),
			run: () => zoomBy(ZOOM_STEP),
		},
		{
			id: "out",
			label: m.display_view_zoom_out({}, { locale }),
			run: () => zoomBy(1 / ZOOM_STEP),
		},
	];
	contextMenu.toggle({
		target,
		sheet: false,
		source: () => ({ title: m.display_view({}, { locale }), items }),
	});
}

function chooseShortcuts(target: HTMLElement) {
	const mac = display?.platform === "macos";
	const hold = (key: string, held: readonly DisplayModifierKey[]) => () => {
		send([{ type: "key", action: "press", key }], held);
		send([], []);
	};
	const items = [
		mac
			? {
					id: "force-quit",
					label: m.display_shortcut_force_quit({}, { locale }),
					run: hold("Escape", ["Meta", "Alt"]),
				}
			: {
					id: "secure-attention",
					label: "Ctrl+Alt+Del",
					run: hold("Delete", ["Control", "Alt"]),
				},
		{
			id: "switch-apps",
			label: mac ? "⌘⇥" : "Alt+Tab",
			run: hold("Tab", [mac ? "Meta" : "Alt"]),
		},
		mac
			? {
					id: "quit",
					label: "⌘Q",
					run: hold("q", ["Meta"]),
				}
			: {
					id: "close-window",
					label: "Alt+F4",
					run: hold("F4", ["Alt"]),
				},
		...(mac
			? []
			: [
					{
						id: "start",
						label: m.display_shortcut_start({}, { locale }),
						run: hold("Meta", []),
					},
				]),
	];
	contextMenu.toggle({
		target,
		sheet: false,
		source: () => ({ title: m.display_shortcuts({}, { locale }), items }),
	});
}

function paint(image: CanvasImageSource, width: number, height: number) {
	if (!canvas) return;
	if (canvas.width !== width) canvas.width = width;
	if (canvas.height !== height) canvas.height = height;
	canvas.getContext("2d", { alpha: false })?.drawImage(image, 0, 0);
	source = "still";
	resized(width, height);
}

function onVideoFrame() {
	if (!video?.videoWidth || !view.stream) return;
	source = "video";
	resized(video.videoWidth, video.videoHeight);
	view.frameShown();
	view.connection?.videoVisible?.();
}

/** A sharper or softer picture of the same shape keeps the view where it is. */
function resized(width: number, height: number) {
	if (size?.width === width && size.height === height) return;
	const reshaped =
		!size || Math.abs(width / height / (size.width / size.height) - 1) > 0.02;
	size = { width, height };
	if (reshaped) {
		cursor = null;
		camera.reset();
	}
	measureOverlay();
}

const statusLabel = $derived.by(() => {
	if (phase.kind === "connecting") return m.display_connecting({}, { locale });
	if (phase.kind !== "live") return "";
	const parts: string[] = [m.display_live({}, { locale })];
	if (stats?.path)
		parts.push(
			stats.path === "relay"
				? m.display_path_relay({}, { locale })
				: m.display_path_direct({}, { locale }),
		);
	if (stats?.rttMs != null) parts.push(`${stats.rttMs} ms`);
	if (stats?.fps != null) parts.push(`${Math.round(stats.fps)} fps`);
	return parts.join(" · ");
});

function formatBitrate(bps: number) {
	return bps >= 1_000_000
		? `${(bps / 1_000_000).toFixed(1)} Mbps`
		: `${Math.round(bps / 1_000)} kbps`;
}

const details = $derived.by((): Array<[label: string, value: string]> => {
	if (!stats || phase.kind !== "live") return [];
	const rows: Array<[string, string | null]> = [
		[
			m.display_stats_path({}, { locale }),
			stats.path &&
				[
					stats.path === "relay"
						? m.display_path_relay({}, { locale })
						: m.display_path_direct({}, { locale }),
					stats.relayProtocol?.toUpperCase(),
				]
					.filter(Boolean)
					.join(" · "),
		],
		[
			m.display_stats_ping({}, { locale }),
			stats.rttMs != null ? `${stats.rttMs} ms` : null,
		],
		[
			m.display_stats_video({}, { locale }),
			stats.width && stats.height
				? `${stats.width} × ${stats.height}${stats.fps != null ? ` · ${Math.round(stats.fps)} fps` : ""}`
				: null,
		],
		[
			m.display_stats_bitrate({}, { locale }),
			stats.bitrate != null ? formatBitrate(stats.bitrate) : null,
		],
		[
			m.display_stats_jitter_buffer({}, { locale }),
			stats.jitterBufferMs != null ? `${stats.jitterBufferMs} ms` : null,
		],
		[
			m.display_stats_decode({}, { locale }),
			stats.decodeMs != null ? `${stats.decodeMs} ms` : null,
		],
		[
			m.display_stats_packets_lost({}, { locale }),
			stats.packetsLost != null ? String(stats.packetsLost) : null,
		],
		[
			m.display_stats_freezes({}, { locale }),
			stats.freezes != null ? String(stats.freezes) : null,
		],
	];
	return rows.filter((row): row is [string, string] => row[1] != null);
});

const controls = $derived.by((): PreviewHeaderAction[] => {
	const system = (action: "back" | "home" | "recents") => ({
		hidden: !controllable || !display?.system?.includes(action),
		run: () => send([{ type: "system", action }]),
	});
	return [
		{
			id: "keyboard",
			label: m.display_keyboard({}, { locale }),
			icon: Keyboard,
			primary: true,
			active: keyboardOpen,
			keepFocus: true,
			hidden: !controllable || !(coarse.current || keyboardOpen),
			run: () => (keyboardOpen ? keyboard?.hide() : showKeyboard()),
		},
		{
			id: "trackpad",
			label: m.display_trackpad({}, { locale }),
			icon: MousePointer2,
			primary: true,
			active: pointerMode === "trackpad",
			keepFocus: true,
			hidden: !controllable || !desktop || !coarse.current,
			run: () => setTouchMode(touchMode === "trackpad" ? "touch" : "trackpad"),
		},
		{
			id: "back",
			label: m.display_back({}, { locale }),
			icon: ChevronLeft,
			primary: true,
			...system("back"),
		},
		{
			id: "home",
			label: m.display_home({}, { locale }),
			icon: Circle,
			primary: true,
			...system("home"),
		},
		{
			id: "recents",
			label: m.display_recents({}, { locale }),
			icon: Square,
			primary: true,
			...system("recents"),
		},
		...actions,
		{
			id: "view",
			label: m.display_view({}, { locale }),
			icon: ZoomIn,
			keepFocus: true,
			hidden: phase.kind !== "live" || !size,
			run: (event, anchor) =>
				chooseView(anchor ?? (event.currentTarget as HTMLElement)),
		},
		{
			id: "clipboard",
			label: m.display_clipboard({}, { locale }),
			icon: Clipboard,
			active: clipboardOpen,
			hidden: !display?.clipboard,
			run: () => openClipboard(),
		},
		{
			id: "shortcuts",
			label: m.display_shortcuts({}, { locale }),
			icon: Command,
			keepFocus: true,
			hidden: !controllable || !desktop,
			run: (event, anchor) =>
				chooseShortcuts(anchor ?? (event.currentTarget as HTMLElement)),
		},
		{
			id: "quality",
			label: m.display_quality({}, { locale }),
			icon: SlidersHorizontal,
			hidden: phase.kind !== "live" || !display?.quality,
			run: (event, anchor) =>
				chooseQuality(anchor ?? (event.currentTarget as HTMLElement)),
		},
		{
			id: "fullscreen",
			label: fullscreen
				? m.display_exit_fullscreen({}, { locale })
				: m.display_fullscreen({}, { locale }),
			icon: fullscreen ? Minimize : Maximize,
			primary: !coarse.current,
			active: fullscreen,
			hidden: !canFullscreen || (!fullscreen && phase.kind !== "live"),
			run: () => void toggleFullscreen(),
		},
		{
			id: "reconnect",
			label: m.display_reconnect({}, { locale }),
			icon: RefreshCw,
			run: () => view.reconnect(),
		},
	];
});

const problemCopy = $derived.by(() => {
	if (phase.kind !== "problem") return null;
	const copy: Record<DisplayProblem, { title: string; hint: string }> = {
		unavailable: display?.needs?.includes("screenRecording")
			? {
					title: m.display_screen_recording_title({}, { locale }),
					hint: m.display_screen_recording_hint({}, { locale }),
				}
			: {
					title: m.display_unavailable_title({}, { locale }),
					hint: m.display_unavailable_hint({}, { locale }),
				},
		offline: {
			title: m.display_offline_title({}, { locale }),
			hint: m.display_offline_hint({}, { locale }),
		},
		outdated: {
			title: m.display_failed_title({}, { locale }),
			hint: m.display_outdated_hint({}, { locale }),
		},
		busy: {
			title: m.display_failed_title({}, { locale }),
			hint: m.display_busy_hint({}, { locale }),
		},
		off: {
			title: m.display_failed_title({}, { locale }),
			hint: m.display_failed_hint({}, { locale }),
		},
		failed: {
			title: m.display_failed_title({}, { locale }),
			hint: m.display_failed_hint({}, { locale }),
		},
	};
	return copy[phase.problem];
});
</script>

{#snippet status()}
	<span
		class="display-dot"
		data-phase={phase.kind}
		data-relay={phase.kind === "live" && stats?.path === "relay"}
		aria-hidden="true"
	></span>
	{#if statusLabel}
		<button
			type="button"
			class="display-status hidden sm:inline"
			title={m.display_stats_toggle({}, { locale })}
			aria-expanded={showDetails}
			onclick={() => (showDetails = !showDetails)}
		>{statusLabel}</button>
	{/if}
	{#if phase.kind === "live"}<DisplayViewers viewers={display?.viewers} {people} />{/if}
{/snippet}

<div class="flex h-full min-w-0 flex-col bg-bg-content">
	{@render header?.({ actions: controls, status })}

	<div
		bind:this={viewport}
		class="display-viewport relative min-h-0 flex-1 bg-bg-primary"
		class:is-fullscreen={fullscreen}
		data-drawer-swipe-ignore
	>
		<div
			bind:this={surface}
			class="display-surface"
			class:is-controllable={controllable}
			class:is-pointed={!!machinePointer}
			role="application"
			aria-label={display?.name ?? label}
			use:remoteInput={controllable}
		>
			<div bind:this={stage} class="display-stage">
				<canvas
					bind:this={canvas}
					class="display-video"
					class:is-hidden={phase.kind !== "live" || source !== "still"}
				></canvas>
				<video
					bind:this={video}
					class="display-video"
					class:is-hidden={phase.kind !== "live" || source !== "video"}
					autoplay
					muted
					playsinline
					disablepictureinpicture
					onloadeddata={onVideoFrame}
					onresize={() => {
						if (source === "video") onVideoFrame();
					}}
				></video>
				<DisplayCursors rect={picture} marks={cursorMarks} scale={camera.scale} />
			</div>
		</div>
		<DisplayKeyboard
			bind:this={keyboard}
			{desktop}
			platform={display?.platform}
			{meta}
			password={remoteFocus?.password === true}
			{send}
			{onKeyUp}
			onOpenChange={onKeyboardOpen}
		/>

		{#if clipboardOpen}
			<div
				class="display-clipboard"
				class:is-fullscreen={fullscreen}
				role="dialog"
				aria-label={m.display_clipboard_machine({}, { locale })}
			>
				<div class="display-clipboard-head">
					<span>{m.display_clipboard_machine({}, { locale })}</span>
					<button
						type="button"
						class="display-clipboard-close"
						title={m.display_clipboard_close({}, { locale })}
						aria-label={m.display_clipboard_close({}, { locale })}
						onclick={() => (clipboardOpen = false)}
					>
						<X class="h-3.5 w-3.5" />
					</button>
				</div>
				<textarea
					class="display-clipboard-text"
					rows="4"
					placeholder={m.display_clipboard_empty({}, { locale })}
					bind:value={clipboardDraft}
					oninput={() => (clipboardDirty = true)}
				></textarea>
				<div class="display-clipboard-foot">
					<span class="display-clipboard-note" role="status">{clipboardNote ?? ""}</span>
					<button
						type="button"
						class="display-clipboard-key"
						disabled={!clipboardDraft}
						onclick={() => void copyClipboard()}
					>
						{m.display_clipboard_copy({}, { locale })}
					</button>
					{#if controllable}
						<button
							type="button"
							class="display-clipboard-key is-primary"
							disabled={!clipboardDraft}
							onclick={sendClipboard}
						>
							{m.display_clipboard_send({}, { locale })}
						</button>
					{/if}
				</div>
			</div>
		{/if}

		{#if fullscreen}
			{#if barShown}
				<div
					class="display-bar"
					role="toolbar"
					tabindex="-1"
					aria-label={m.display_bar({}, { locale })}
					onpointerenter={() => wakeBar()}
					onfocusin={() => wakeBar()}
				>
					<button
						type="button"
						class="display-bar-key"
						class:is-active={barPinned}
						title={barPinned
							? m.display_bar_unpin({}, { locale })
							: m.display_bar_pin({}, { locale })}
						aria-label={barPinned
							? m.display_bar_unpin({}, { locale })
							: m.display_bar_pin({}, { locale })}
						aria-pressed={barPinned}
						onclick={togglePin}
					>
						{#if barPinned}<PinOff class="h-4 w-4" />{:else}<Pin class="h-4 w-4" />{/if}
					</button>
					{#each controls.filter((action) => !action.hidden) as action (action.id)}
						<button
							type="button"
							class="display-bar-key"
							class:is-active={action.active}
							title={action.label}
							aria-label={action.label}
							aria-pressed={action.active}
							onpointerdown={(event) => { if (action.keepFocus) event.preventDefault(); }}
							onclick={(event) => void action.run(event, event.currentTarget)}
						>
							<action.icon class="h-4 w-4" aria-hidden="true" />
						</button>
					{/each}
				</div>
			{:else}
				<button
					type="button"
					class="display-bar-handle"
					title={m.display_bar_show({}, { locale })}
					aria-label={m.display_bar_show({}, { locale })}
					onclick={showBar}
				>
					<span aria-hidden="true"></span>
				</button>
			{/if}
		{/if}

		{@render overlay?.()}

		{#if showDetails && details.length}
			<dl class="display-details">
				{#each details as [label, value], index (index)}
					<dt>{label}</dt>
					<dd>{value}</dd>
				{/each}
			</dl>
		{/if}

		{#if phase.kind === "connecting" || phase.kind === "idle"}
			<div class="display-overlay">
				<Loader2 class="h-4 w-4 animate-spin motion-reduce:animate-none" />
				<span>{m.display_connecting({}, { locale })}</span>
			</div>
		{:else if phase.kind === "problem" && problemCopy}
			<div class="display-overlay">
				<div class="max-w-sm text-center">
					<div class="mx-auto mb-3 flex h-10 w-10 items-center justify-center rounded-lg border border-border-subtle bg-bg-surface text-text-tertiary">
						<MonitorOff class="h-5 w-5" />
					</div>
					{#if explain}
						<div class="mb-4 text-[13px] leading-5 text-text-secondary">{@render explain(phase.problem)}</div>
					{:else}
						<div class="mb-1 text-sm font-medium text-text-primary">{problemCopy.title}</div>
						<div class="mb-4 text-xs leading-5 text-text-tertiary">{problemCopy.hint}</div>
					{/if}
					<button type="button" class="display-action primary-key" onclick={() => view.reconnect()}>{m.display_retry({}, { locale })}</button>
				</div>
			</div>
		{/if}

		<div class="display-float">
			{#if controllable && coarse.current && remoteFocus && !keyboardOpen}
				<button type="button" class="display-chip" onclick={showKeyboard}>
					<Keyboard class="h-4 w-4" />
					<span>{m.display_keyboard_show({}, { locale })}</span>
				</button>
			{/if}
			{#if phase.kind === "live" && display && !display.input}
				<div class="display-pill">{display.desktop ? (display.platform === "linux" ? m.display_view_only_linux : m.display_view_only_desktop)({}, { locale }) : m.display_view_only({}, { locale })}</div>
			{:else if phase.kind === "live" && view.connection && !view.connection.control}
				<div class="display-pill">{m.display_view_only_permission({}, { locale })}</div>
			{:else if notice}
				<div class="display-pill" role="status">{notice}</div>
			{:else}
				{@render floating?.(controllable)}
			{/if}
		</div>

		{#if phase.kind === "live" && camera.scale > 1.01}
			<button
				type="button"
				class="display-fit"
				title={m.display_fit({}, { locale })}
				aria-label={m.display_fit({}, { locale })}
				onclick={() => camera.fit()}
			>
				<Shrink class="h-3.5 w-3.5" />
				<span>{camera.scale.toFixed(1)}×</span>
			</button>
		{/if}
	</div>

	{@render footer?.({ actions: controls, status })}
</div>

<style>
	.display-dot {
		height: 7px;
		width: 7px;
		flex: 0 0 auto;
		border-radius: 999px;
		background: var(--text-placeholder);
	}
	.display-dot[data-phase="live"] {
		background: var(--color-success-soft);
	}
	.display-dot[data-relay="true"] {
		background: var(--color-warning-soft);
	}
	.display-dot[data-phase="problem"] {
		background: var(--color-error-soft);
	}
	.display-status {
		flex: 0 0 auto;
		border: 0;
		background: none;
		padding: 0;
		color: var(--text-tertiary);
		font: inherit;
		font-size: 11px;
		font-variant-numeric: tabular-nums;
		white-space: nowrap;
		cursor: pointer;
	}
	.display-status:hover {
		color: var(--text-secondary);
	}
	.display-status:focus-visible {
		outline: 2px solid var(--brand);
		outline-offset: 2px;
		border-radius: 3px;
	}
	.display-details {
		position: absolute;
		top: 8px;
		right: 8px;
		display: grid;
		grid-template-columns: auto auto;
		gap: 2px 12px;
		margin: 0;
		padding: 8px 10px;
		border: 1px solid var(--border-subtle);
		border-radius: 7px;
		background: var(--bg-elevated);
		color: var(--text-secondary);
		font-size: 11px;
		line-height: 1.5;
		font-variant-numeric: tabular-nums;
		pointer-events: none;
	}
	.display-details dt {
		color: var(--text-tertiary);
	}
	.display-details dd {
		margin: 0;
		text-align: right;
		white-space: nowrap;
	}
	.display-viewport.is-fullscreen {
		background: #000;
	}
	.display-bar {
		position: absolute;
		top: max(8px, env(safe-area-inset-top));
		left: 50%;
		z-index: 20;
		display: flex;
		flex-wrap: wrap;
		justify-content: center;
		gap: 2px;
		max-width: calc(100% - 16px);
		padding: 4px;
		border: 1px solid rgb(255 255 255 / 0.12);
		border-radius: 999px;
		background: rgb(20 20 20 / 0.72);
		box-shadow: 0 4px 20px rgb(0 0 0 / 0.3);
		transform: translateX(-50%);
		backdrop-filter: blur(12px);
		-webkit-backdrop-filter: blur(12px);
	}
	.display-bar-key {
		display: inline-flex;
		align-items: center;
		justify-content: center;
		width: 36px;
		height: 36px;
		border: 0;
		border-radius: 999px;
		background: none;
		color: rgb(255 255 255 / 0.86);
		cursor: pointer;
	}
	.display-bar-key:hover {
		background: rgb(255 255 255 / 0.12);
		color: #fff;
	}
	.display-bar-key.is-active {
		background: var(--brand);
		color: #fff;
	}
	.display-bar-key:focus-visible {
		outline: 2px solid #fff;
		outline-offset: -2px;
	}
	.display-bar-handle {
		position: absolute;
		top: 0;
		left: 50%;
		z-index: 20;
		display: flex;
		align-items: center;
		justify-content: center;
		width: 72px;
		height: 28px;
		padding: 0;
		border: 0;
		border-radius: 0 0 12px 12px;
		background: rgb(20 20 20 / 0.45);
		transform: translateX(-50%);
		cursor: pointer;
	}
	.display-bar-handle span {
		width: 28px;
		height: 4px;
		border-radius: 999px;
		background: rgb(255 255 255 / 0.7);
	}
	.display-bar-handle:hover {
		background: rgb(20 20 20 / 0.7);
	}
	.display-bar-handle:focus-visible {
		outline: 2px solid #fff;
		outline-offset: -2px;
	}
	.display-surface {
		position: absolute;
		inset: 0;
		display: flex;
		align-items: center;
		justify-content: center;
		overflow: hidden;
		outline: none;
		user-select: none;
		-webkit-user-select: none;
		-webkit-touch-callout: none;
	}
	.display-surface.is-controllable {
		cursor: default;
		/* Every touch is the device's, not the page's. */
		touch-action: none;
	}
	.display-surface.is-controllable:focus-visible {
		box-shadow: inset 0 0 0 1px var(--border-strong);
	}
	.display-surface.is-pointed {
		cursor: none;
	}
	.display-clipboard {
		position: absolute;
		right: 12px;
		top: 12px;
		z-index: 30;
		display: flex;
		width: min(320px, calc(100% - 24px));
		flex-direction: column;
		gap: 8px;
		padding: 10px;
		border: 1px solid var(--border-secondary);
		border-radius: 12px;
		background: var(--bg-content);
		box-shadow: 0 8px 24px rgb(0 0 0 / 0.25);
	}
	.display-clipboard.is-fullscreen {
		top: 56px;
	}
	.display-clipboard-head,
	.display-clipboard-foot {
		display: flex;
		align-items: center;
		gap: 6px;
	}
	.display-clipboard-head {
		justify-content: space-between;
		color: var(--text-secondary);
		font-size: 12px;
		font-weight: 500;
	}
	.display-clipboard-close {
		display: grid;
		height: 24px;
		width: 24px;
		place-items: center;
		border: 0;
		border-radius: 6px;
		background: none;
		color: var(--text-tertiary);
		cursor: pointer;
	}
	.display-clipboard-text {
		min-height: 78px;
		max-height: 180px;
		width: 100%;
		resize: vertical;
		border: 1px solid var(--border-secondary);
		border-radius: 8px;
		background: var(--bg-primary);
		padding: 8px;
		color: var(--text-primary);
		font: inherit;
		font-size: 12px;
		line-height: 1.5;
	}
	.display-clipboard-note {
		flex: 1 1 auto;
		min-width: 0;
		overflow: hidden;
		color: var(--text-tertiary);
		font-size: 11px;
		text-overflow: ellipsis;
		white-space: nowrap;
	}
	.display-clipboard-key {
		flex: 0 0 auto;
		border: 1px solid var(--border-secondary);
		border-radius: 8px;
		background: transparent;
		padding: 4px 10px;
		color: var(--text-secondary);
		font: inherit;
		font-size: 12px;
		cursor: pointer;
	}
	.display-clipboard-key:hover:not(:disabled) {
		color: var(--text-primary);
	}
	.display-clipboard-key.is-primary {
		border-color: transparent;
		background: var(--brand);
		color: var(--text-on-brand, #fff);
	}
	.display-clipboard-key:disabled {
		opacity: 0.45;
		cursor: default;
	}
	.display-stage {
		position: absolute;
		inset: 0;
		transform-origin: 0 0;
		transition: transform 220ms cubic-bezier(0.2, 0.8, 0.2, 1);
		will-change: transform;
		pointer-events: none;
	}
	.display-video {
		position: absolute;
		inset: 0;
		height: 100%;
		width: 100%;
		object-fit: contain;
		pointer-events: none;
	}
	@media (prefers-reduced-motion: reduce) {
		.display-stage {
			transition: none;
		}
	}
	.display-video.is-hidden {
		visibility: hidden;
	}
	.display-overlay {
		position: absolute;
		inset: 0;
		display: flex;
		align-items: center;
		justify-content: center;
		gap: 8px;
		padding: 24px;
		color: var(--text-tertiary);
		font-size: 12px;
	}
	.display-float {
		position: absolute;
		left: 50%;
		bottom: max(12px, env(safe-area-inset-bottom));
		display: flex;
		flex-direction: column;
		align-items: center;
		gap: 8px;
		width: max-content;
		max-width: calc(100% - 24px);
		transform: translateX(-50%);
		pointer-events: none;
	}
	.display-float :global(.display-chip),
	.display-fit {
		display: inline-flex;
		align-items: center;
		gap: 6px;
		border: 1px solid var(--border-subtle);
		background: var(--bg-elevated);
		color: var(--text-secondary);
		font: inherit;
		cursor: pointer;
		pointer-events: auto;
	}
	.display-float :global(.display-chip) {
		min-height: 40px;
		padding: 0 14px;
		border-radius: 999px;
		font-size: 13px;
		box-shadow: 0 4px 16px rgb(0 0 0 / 0.12);
	}
	.display-fit {
		position: absolute;
		right: 12px;
		bottom: max(12px, env(safe-area-inset-bottom));
		min-height: 32px;
		padding: 0 10px;
		border-radius: 7px;
		font-size: 12px;
		font-variant-numeric: tabular-nums;
	}
	.display-float :global(.display-chips) {
		display: flex;
		flex-wrap: wrap;
		justify-content: center;
		gap: 8px;
	}
	.display-float :global(.display-chip):hover,
	.display-fit:hover {
		color: var(--text-primary);
	}
	.display-float :global(.display-chip):focus-visible,
	.display-fit:focus-visible {
		outline: 2px solid var(--brand);
		outline-offset: 2px;
	}
	.display-float :global(.display-pill) {
		max-width: 100%;
		padding: 6px 10px;
		border: 1px solid var(--border-subtle);
		border-radius: 7px;
		background: var(--bg-elevated);
		color: var(--text-secondary);
		font-size: 12px;
		line-height: 1.4;
		text-align: center;
		pointer-events: none;
	}
	.display-float :global(.display-pill.is-asking) {
		color: var(--text-primary);
		border-color: var(--brand);
	}
	.display-action {
		min-height: 32px;
		padding: 0 12px;
		font-size: 12px;
	}
	@media (max-width: 640px) {
		.display-action {
			min-height: 44px;
		}
	}
</style>
