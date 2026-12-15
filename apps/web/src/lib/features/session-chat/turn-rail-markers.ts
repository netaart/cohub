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
const DOT_MAX_PITCH_PX = 16;
const DOT_EDGE_PX = 36;
const DOT_HIT_PX = 24;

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

export function layoutTurnRailDots(count: number, railHeight: number) {
	const available = Math.max(0, railHeight - DOT_EDGE_PX * 2);
	const pitch =
		count > 1 ? Math.min(DOT_MAX_PITCH_PX, available / (count - 1)) : 0;
	return {
		start: DOT_EDGE_PX,
		pitch,
		hitHeight: pitch > 0 ? Math.min(DOT_HIT_PX, pitch) : DOT_HIT_PX,
	};
}
