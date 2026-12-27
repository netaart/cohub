import {
	DISPLAY_QUALITIES,
	type DisplayQuality,
} from "@cohub/protocol/display";

const QUALITY_KEY = "cohub:display:quality";

export function readDisplayQuality(): DisplayQuality {
	try {
		const stored = localStorage.getItem(QUALITY_KEY);
		return DISPLAY_QUALITIES.find((quality) => quality === stored) ?? "auto";
	} catch {
		return "auto";
	}
}

export function writeDisplayQuality(quality: DisplayQuality) {
	try {
		localStorage.setItem(QUALITY_KEY, quality);
	} catch {}
}
