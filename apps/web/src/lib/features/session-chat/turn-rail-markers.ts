export type TurnRailMarkerAnchor = {
	sequence: number;
	absoluteTop: number;
};

export type TurnRailViewport = {
	scrollTop: number;
	clientHeight: number;
	scrollHeight: number;
};

const CURRENT_TURN_PROBE_RATIO = 0.35;
const CURRENT_TURN_PROBE_MAX_PX = 160;
const BOTTOM_PIN_PX = 2;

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

export type TurnRailSegment = {
	sequence: number;
	top: number;
	height: number;
};

const SEGMENT_MIN_PX = 3;
const SEGMENT_GAP_PX = 2;
const THUMB_MIN_PX = 24;

export function layoutTurnRailSegments(
	anchors: TurnRailMarkerAnchor[],
	contentHeight: number,
	trackHeight: number,
): TurnRailSegment[] {
	if (anchors.length === 0 || contentHeight <= 0 || trackHeight <= 0) return [];
	const scale = trackHeight / contentHeight;
	return anchors.map((anchor, index) => {
		const start = Math.max(0, anchor.absoluteTop);
		const end = Math.max(
			start,
			Math.min(contentHeight, anchors[index + 1]?.absoluteTop ?? contentHeight),
		);
		const top = Math.min(trackHeight - SEGMENT_MIN_PX, start * scale);
		const span = (end - start) * scale;
		return {
			sequence: anchor.sequence,
			top,
			height: Math.max(
				SEGMENT_MIN_PX,
				span > SEGMENT_GAP_PX * 2 ? span - SEGMENT_GAP_PX : span,
			),
		};
	});
}

function turnRailThumbHeight(
	clientHeight: number,
	contentHeight: number,
	trackHeight: number,
) {
	return Math.min(
		trackHeight,
		Math.max(THUMB_MIN_PX, (clientHeight / contentHeight) * trackHeight),
	);
}

export function layoutTurnRailThumb(
	viewport: { scrollTop: number; clientHeight: number },
	contentHeight: number,
	trackHeight: number,
): { top: number; height: number } | null {
	const maxScroll = contentHeight - viewport.clientHeight;
	if (trackHeight <= 0 || maxScroll <= 1) return null;
	const height = turnRailThumbHeight(
		viewport.clientHeight,
		contentHeight,
		trackHeight,
	);
	const progress = Math.min(1, Math.max(0, viewport.scrollTop / maxScroll));
	return { top: progress * (trackHeight - height), height };
}

export function turnRailScrollTopAt(
	thumbTop: number,
	clientHeight: number,
	contentHeight: number,
	trackHeight: number,
) {
	const travel =
		trackHeight - turnRailThumbHeight(clientHeight, contentHeight, trackHeight);
	if (travel <= 0) return 0;
	const progress = Math.min(1, Math.max(0, thumbTop / travel));
	return progress * Math.max(0, contentHeight - clientHeight);
}
