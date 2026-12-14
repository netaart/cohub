export type TurnRailMarkerAnchor = {
	sequence: number;
	absoluteTop: number;
};

export type TurnRailGeometry = {
	anchors: TurnRailMarkerAnchor[];
	scrollHeight: number;
	knownHeights: ReadonlyMap<number, number>;
};

export type TurnRailMarkerLayout = { top: number; height: number };

export type TurnRailLayout = {
	total: number;
	mountedOffset: number;
	markers: Map<number, TurnRailMarkerLayout>;
};

export type TurnRailViewport = {
	scrollTop: number;
	clientHeight: number;
	scrollHeight: number;
};

const CURRENT_TURN_PROBE_RATIO = 0.35;
const CURRENT_TURN_PROBE_MAX_PX = 160;
const BOTTOM_PIN_PX = 2;
const MIN_MARKER_PX = 8;
const MAX_MARKER_PX = 22;
const MIN_THUMB_PERCENT = 6;

export function findCurrentTurnAnchorSequence(
	anchors: TurnRailMarkerAnchor[],
	viewport: TurnRailViewport,
): number | null {
	if (anchors.length === 0) return null;
	const distanceFromBottom =
		viewport.scrollHeight - viewport.scrollTop - viewport.clientHeight;
	if (distanceFromBottom <= BOTTOM_PIN_PX)
		return anchors[anchors.length - 1].sequence;
	const probe =
		viewport.scrollTop +
		Math.min(
			CURRENT_TURN_PROBE_MAX_PX,
			viewport.clientHeight * CURRENT_TURN_PROBE_RATIO,
		);
	let low = 0;
	let high = anchors.length - 1;
	let candidate = -1;
	while (low <= high) {
		const mid = (low + high) >> 1;
		if (anchors[mid].absoluteTop <= probe) {
			candidate = mid;
			low = mid + 1;
		} else {
			high = mid - 1;
		}
	}
	return anchors[Math.max(candidate, 0)].sequence;
}

export function measureMountedTurnHeights(
	anchors: TurnRailMarkerAnchor[],
	scrollHeight: number,
): Map<number, number> {
	const heights = new Map<number, number>();
	anchors.forEach((anchor, index) => {
		const end = anchors[index + 1]?.absoluteTop ?? scrollHeight;
		heights.set(anchor.sequence, Math.max(0, end - anchor.absoluteTop));
	});
	return heights;
}

function median(values: number[]) {
	if (values.length === 0) return 0;
	const sorted = [...values].sort((a, b) => a - b);
	const mid = sorted.length >> 1;
	return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

function clamp(value: number, min: number, max: number) {
	return Math.min(max, Math.max(min, value));
}

function toPercent(value: number, total: number) {
	return Math.round(clamp((value / total) * 100, 0, 100) * 10) / 10;
}

export function buildTurnRailLayout(
	sequences: number[],
	geometry: TurnRailGeometry,
): TurnRailLayout {
	const anchors = geometry.anchors;
	const markers = new Map<number, TurnRailMarkerLayout>();
	if (anchors.length === 0) {
		sequences.forEach((sequence, index) => {
			markers.set(sequence, {
				top: toPercent(index, Math.max(1, sequences.length - 1)),
				height: MIN_MARKER_PX,
			});
		});
		return {
			total: Math.max(1, geometry.scrollHeight),
			mountedOffset: 0,
			markers,
		};
	}
	const mountedHeights = measureMountedTurnHeights(
		anchors,
		geometry.scrollHeight,
	);
	const estimate =
		median([...mountedHeights.values()].filter((height) => height > 0)) ||
		median([...geometry.knownHeights.values()]) ||
		1;
	const weightOf = (sequence: number) =>
		geometry.knownHeights.get(sequence) ?? estimate;

	const firstMounted = anchors[0].sequence;
	const lastMounted = anchors[anchors.length - 1].sequence;
	const mountedSpan = Math.max(0, geometry.scrollHeight);

	const raw: { sequence: number; top: number; height: number }[] = [];
	let cursor = 0;
	for (const sequence of sequences) {
		if (sequence >= firstMounted) break;
		const height = weightOf(sequence);
		raw.push({ sequence, top: cursor, height });
		cursor += height;
	}
	const mountedOffset = cursor;
	let anchorCursor = 0;
	for (const sequence of sequences) {
		if (sequence < firstMounted || sequence > lastMounted) continue;
		while (anchors[anchorCursor].sequence < sequence) anchorCursor += 1;
		const anchor = anchors[anchorCursor];
		raw.push({
			sequence,
			top: mountedOffset + anchor.absoluteTop,
			height:
				anchor.sequence === sequence ? (mountedHeights.get(sequence) ?? 0) : 0,
		});
	}
	cursor = mountedOffset + mountedSpan;
	for (const sequence of sequences) {
		if (sequence <= lastMounted) continue;
		const height = weightOf(sequence);
		raw.push({ sequence, top: cursor, height });
		cursor += height;
	}

	const total = Math.max(1, cursor);
	for (const marker of raw) {
		markers.set(marker.sequence, {
			top: toPercent(marker.top, total),
			height: Math.round(
				clamp((marker.height / total) * 100, MIN_MARKER_PX, MAX_MARKER_PX),
			),
		});
	}
	return { total, mountedOffset, markers };
}

function thumbHeightPercent(layout: TurnRailLayout, clientHeight: number) {
	return clamp((clientHeight / layout.total) * 100, MIN_THUMB_PERCENT, 100);
}

export function turnRailThumb(
	layout: TurnRailLayout,
	viewport: Pick<TurnRailViewport, "scrollTop" | "clientHeight">,
): { top: number; height: number } {
	const height = thumbHeightPercent(layout, viewport.clientHeight);
	const range = layout.total - viewport.clientHeight;
	const fraction =
		range > 0
			? clamp((layout.mountedOffset + viewport.scrollTop) / range, 0, 1)
			: 0;
	return { top: fraction * (100 - height), height };
}

export function scrollTopForTurnRailThumbTop(
	layout: TurnRailLayout,
	topPercent: number,
	viewport: TurnRailViewport,
): number {
	const usable = 100 - thumbHeightPercent(layout, viewport.clientHeight);
	const fraction = usable > 0 ? clamp(topPercent / usable, 0, 1) : 0;
	const viewTop = fraction * Math.max(0, layout.total - viewport.clientHeight);
	return clamp(
		viewTop - layout.mountedOffset,
		0,
		Math.max(0, viewport.scrollHeight - viewport.clientHeight),
	);
}

export function stickyTurnMarkerTop(
	layout: TurnRailLayout,
	sequences: number[],
	sequence: number,
	thumbTop: number,
): number | null {
	const top = layout.markers.get(sequence)?.top;
	if (top == null) return null;
	const next = sequences[sequences.indexOf(sequence) + 1];
	const nextTop = next == null ? 100 : (layout.markers.get(next)?.top ?? 100);
	return Math.min(Math.max(top, thumbTop), nextTop);
}
