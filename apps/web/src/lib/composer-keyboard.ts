import { getCurrentDeviceType } from "#lib/device-detection.ts";
import { isComposingKeyboardEvent } from "#lib/keyboard.ts";

export type ComposerKeyAction = "none" | "newline" | "submit";

type ComposerKeyboardEvent = Pick<
	KeyboardEvent,
	"ctrlKey" | "isComposing" | "key" | "keyCode" | "metaKey" | "shiftKey"
>;

export function getComposerKeyAction(
	event: ComposerKeyboardEvent,
	options: { mobile: boolean },
): ComposerKeyAction {
	if (event.key !== "Enter" || isComposingKeyboardEvent(event)) return "none";
	if (event.metaKey || event.ctrlKey) return "submit";
	if (event.shiftKey || options.mobile) return "newline";
	return "submit";
}

let fineHoverMedia: MediaQueryList | null = null;
let coarseNoHoverMedia: MediaQueryList | null = null;

function hasFineHoverPointer(): boolean {
	if (typeof window === "undefined") return false;
	fineHoverMedia ??= window.matchMedia("(pointer: fine) and (hover: hover)");
	return fineHoverMedia.matches;
}

function hasCoarseTouchOnlyPointer(): boolean {
	if (typeof window === "undefined") return false;
	coarseNoHoverMedia ??= window.matchMedia(
		"(pointer: coarse) and (hover: none)",
	);
	return coarseNoHoverMedia.matches;
}

export function isMobileComposerInput(): boolean {
	const deviceType = getCurrentDeviceType();
	if (deviceType === "mobile" || deviceType === "tablet") {
		return !hasFineHoverPointer();
	}
	return hasCoarseTouchOnlyPointer();
}

export type MenuNavAction = "next" | "previous" | "first" | "last" | "accept";

type MenuNavKeyboardEvent = Pick<
	KeyboardEvent,
	| "altKey"
	| "ctrlKey"
	| "isComposing"
	| "key"
	| "keyCode"
	| "metaKey"
	| "shiftKey"
>;

export function getMenuNavAction(
	event: MenuNavKeyboardEvent,
): MenuNavAction | null {
	if (isComposingKeyboardEvent(event)) return null;
	const key = event.key.toLowerCase();
	const emacs = event.ctrlKey && !event.metaKey && !event.altKey;
	if (event.key === "ArrowDown" || (emacs && key === "n")) return "next";
	if (event.key === "ArrowUp" || (emacs && key === "p")) return "previous";
	if (event.key === "Home") return "first";
	if (event.key === "End") return "last";
	if ((event.key === "Tab" || event.key === "Enter") && !event.shiftKey) {
		return "accept";
	}
	return null;
}

export function moveMenuIndex(
	action: Exclude<MenuNavAction, "accept">,
	index: number,
	count: number,
): number {
	if (action === "first") return 0;
	if (action === "last") return count - 1;
	if (action === "next") return Math.min(index + 1, count - 1);
	return Math.max(index - 1, 0);
}
