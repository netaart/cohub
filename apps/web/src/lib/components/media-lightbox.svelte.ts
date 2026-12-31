import type { Info } from "lucide-svelte";
import type { Attachment } from "svelte/attachments";
import type { MediaRef } from "#lib/media/media-ask.svelte.ts";

type GallerySource = {
	src: string;
	stream?: Attachment<HTMLMediaElement>;
	urlExpiresAt?: number;
	resolveDownload?: () => Promise<string>;
};

export type MediaType = "image" | "video" | "audio" | "3d";

export interface MediaAction {
	label: string;
	icon: typeof Info;
	run: () => void;
}

export interface MediaItem {
	type: MediaType;
	/** Direct source. Omit it and provide `resolve` to load on demand. */
	src?: string;
	resolve?: () => Promise<string | GallerySource | null>;
	alt?: string;
	/** Video poster, audio cover, or 3D model thumbnail. */
	poster?: string;
	/** Caption, e.g. the generation prompt. */
	title?: string;
	/** Secondary caption, e.g. the model. */
	subtitle?: string;
	filename?: string;
	mimeType?: string;
	/** Natural size, when known, reserves the frame before media loads. */
	width?: number;
	height?: number;
	/** Opens the source record; the lightbox closes first. */
	onDetails?: () => void;
	actions?: MediaAction[];
	ref?: MediaRef;
}

export type MediaSource =
	| ({ status: "ready" } & GallerySource)
	| { status: "loading" }
	| { status: "error" };

let open = $state(false);
let items = $state.raw<MediaItem[]>([]);
let index = $state(0);
/** Resolved sources by index; `null` marks a failed resolve. */
let resolved = $state.raw<ReadonlyMap<number, GallerySource | null>>(new Map());
let pending = new Set<number>();
/** Bumped per `show`, so a late resolve can't leak into another gallery. */
let session = 0;

function reset(next: MediaItem[], start: number) {
	session += 1;
	pending = new Set();
	resolved = new Map();
	items = next;
	index = Math.min(Math.max(0, start), Math.max(0, next.length - 1));
}

export const mediaLightbox = {
	get open() {
		return open;
	},
	get items() {
		return items;
	},
	get index() {
		return index;
	},
	get current(): MediaItem | undefined {
		return items[index];
	},
	get hasPrev() {
		return index > 0;
	},
	get hasNext() {
		return index < items.length - 1;
	},
	show(item: MediaItem | MediaItem[], startIdx = 0) {
		const next = Array.isArray(item) ? item : [item];
		reset(next, startIdx);
		open = next.length > 0;
	},
	close() {
		open = false;
		reset([], 0);
	},
	go(target: number) {
		if (target >= 0 && target < items.length) index = target;
	},
	source(at: number): MediaSource {
		const item = items[at];
		if (item?.src) return { status: "ready", src: item.src };
		const source = resolved.get(at);
		if (source) return { status: "ready", ...source };
		return item?.resolve && source === undefined
			? { status: "loading" }
			: { status: "error" };
	},
	load(at: number) {
		const item = items[at];
		if (!item?.resolve || item.src || pending.has(at)) return;
		const cached = resolved.get(at);
		if (cached !== undefined && (cached?.urlExpiresAt ?? Infinity) > Date.now())
			return;
		const owner = session;
		pending.add(at);
		const settle = (result: string | GallerySource | null) => {
			if (owner !== session) return;
			pending.delete(at);
			resolved = new Map(resolved).set(
				at,
				typeof result === "string" ? { src: result } : result,
			);
		};
		item.resolve().then(settle, () => settle(null));
	},
};
