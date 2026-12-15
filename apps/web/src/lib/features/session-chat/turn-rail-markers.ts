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
