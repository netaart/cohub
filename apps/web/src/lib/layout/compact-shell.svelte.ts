import {
	DESKTOP_SHELL_MIN_WIDTH_PX,
	isShortViewportHeight,
	isUltraShortViewportHeight,
	MEDIUM_SHELL_MIN_WIDTH_PX,
} from "./breakpoints.ts";

const COMPACT_QUERY = `(width < ${DESKTOP_SHELL_MIN_WIDTH_PX}px)`;
const NARROW_QUERY = `(width < ${MEDIUM_SHELL_MIN_WIDTH_PX}px)`;

function matchesQuery(query: string): boolean {
	return typeof window !== "undefined" && window.matchMedia(query).matches;
}

function readEffectiveViewportHeight(): number {
	if (typeof window === "undefined") return 0;
	const visual = window.visualViewport;
	if (visual && visual.height > 0 && Math.abs(visual.scale - 1) <= 0.01) {
		return Math.min(window.innerHeight, visual.height);
	}
	return window.innerHeight;
}

let compact = $state(matchesQuery(COMPACT_QUERY));
let narrow = $state(matchesQuery(NARROW_QUERY));
let shortViewport = $state(
	isShortViewportHeight(readEffectiveViewportHeight()),
);

function applyRootViewportAttrs(isShort: boolean, isUltraShort: boolean) {
	if (typeof document === "undefined") return;
	const root = document.documentElement;
	if (isShort) root.setAttribute("data-short-viewport", "");
	else root.removeAttribute("data-short-viewport");
	if (isUltraShort) root.setAttribute("data-ultra-short-viewport", "");
	else root.removeAttribute("data-ultra-short-viewport");
}

function syncViewportHeight() {
	const height = readEffectiveViewportHeight();
	shortViewport = isShortViewportHeight(height);
	applyRootViewportAttrs(shortViewport, isUltraShortViewportHeight(height));
}

if (typeof window !== "undefined") {
	syncViewportHeight();
	window.matchMedia(COMPACT_QUERY).addEventListener("change", (event) => {
		compact = event.matches;
	});
	window.matchMedia(NARROW_QUERY).addEventListener("change", (event) => {
		narrow = event.matches;
	});

	let heightFrame: number | null = null;
	const scheduleHeightSync = () => {
		if (heightFrame !== null) return;
		heightFrame = window.requestAnimationFrame(() => {
			heightFrame = null;
			syncViewportHeight();
		});
	};
	window.addEventListener("resize", scheduleHeightSync, { passive: true });
	window.visualViewport?.addEventListener("resize", scheduleHeightSync, {
		passive: true,
	});
}

export function useCompactShell(): boolean {
	return compact;
}

export function useNarrowShell(): boolean {
	return narrow;
}

export function useMediumShell(): boolean {
	return compact && !narrow;
}

export function useCanSplitWorkspace(): boolean {
	return !narrow;
}

export function useShortViewport(): boolean {
	return shortViewport;
}
