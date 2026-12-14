import {
	measureMountedTurnHeights,
	type TurnRailGeometry,
	type TurnRailMarkerAnchor,
} from "./turn-rail-markers.ts";

export type SessionTurnRailGeometry = TurnRailGeometry & {
	sessionId: string | null;
};

export const EMPTY_TURN_RAIL_GEOMETRY: SessionTurnRailGeometry = {
	sessionId: null,
	anchors: [],
	scrollHeight: 0,
	knownHeights: new Map(),
};

export type SessionScrollAnchorKind =
	| "user"
	| "assistant"
	| "process"
	| "compact"
	| "generation";

export type SessionScrollAnchorTarget = {
	itemKey: string;
	turnSequence: number;
	kind: SessionScrollAnchorKind;
};

export type SessionScrollAnchor = SessionScrollAnchorTarget & {
	offset: number;
	updatedAt: number;
};

export function isSessionScrollAnchorKind(
	value: unknown,
): value is SessionScrollAnchorKind {
	return (
		value === "user" ||
		value === "assistant" ||
		value === "process" ||
		value === "compact" ||
		value === "generation"
	);
}

export function isSessionScrollAnchor(
	value: unknown,
): value is SessionScrollAnchor {
	if (!value || typeof value !== "object") return false;
	const anchor = value as Partial<SessionScrollAnchor>;
	return Boolean(
		typeof anchor.itemKey === "string" &&
			anchor.itemKey.trim() &&
			Number.isInteger(anchor.turnSequence) &&
			(anchor.turnSequence ?? 0) > 0 &&
			isSessionScrollAnchorKind(anchor.kind) &&
			typeof anchor.offset === "number" &&
			Number.isFinite(anchor.offset) &&
			typeof anchor.updatedAt === "number" &&
			Number.isFinite(anchor.updatedAt),
	);
}

export function isSessionScrollAnchorTurnLoaded(
	anchor: SessionScrollAnchor,
	turns: Array<{ sequence: number }>,
) {
	return turns.some((turn) => turn.sequence === anchor.turnSequence);
}

export function resolveSessionScrollAnchorTargetIndex(
	anchor: SessionScrollAnchor,
	targets: SessionScrollAnchorTarget[],
) {
	const exactIndex = targets.findIndex(
		(target) => target.itemKey === anchor.itemKey,
	);
	if (exactIndex >= 0) return exactIndex;
	return targets.findIndex(
		(target) =>
			target.turnSequence === anchor.turnSequence &&
			target.kind === anchor.kind,
	);
}

export function resolveSessionScrollRestore(input: {
	anchorTop: number;
	anchorOffset: number;
	scrollHeight: number;
	clientHeight: number;
}) {
	const desiredScrollTop = Math.max(0, input.anchorTop + input.anchorOffset);
	const maxScrollTop = Math.max(0, input.scrollHeight - input.clientHeight);
	return {
		scrollTop: Math.min(desiredScrollTop, maxScrollTop),
		reached: desiredScrollTop <= maxScrollTop + 1,
	};
}

const AUTO_FOLLOW_THRESHOLD_PX = 60;

export function shouldFollowSessionTail(input: {
	shouldAutoFollow: boolean;
	scrollTop: number;
	scrollHeight: number;
	clientHeight: number;
	streamingRegionVisible: boolean;
	threshold?: number;
}) {
	if (input.shouldAutoFollow || input.streamingRegionVisible) return true;
	const distanceFromBottom = Math.max(
		0,
		input.scrollHeight - input.scrollTop - input.clientHeight,
	);
	return distanceFromBottom <= (input.threshold ?? AUTO_FOLLOW_THRESHOLD_PX);
}

const SESSION_SCROLL_ANCHOR_PERSIST_DEBOUNCE_MS = 500;
const MAX_SESSION_SCROLL_ANCHORS = 200;
const TURN_MARKER_CONTENT_MEASURE_MS = 500;
const MAX_KNOWN_TURN_HEIGHT_SESSIONS = 50;

export function createSessionScrollController() {
	let listEl = $state<HTMLDivElement | null>(null);
	let composerHeight = $state(0);
	let chatChromeHeight = $state(0);
	let shouldAutoFollow = $state(true);
	let turnRailGeometry = $state.raw<SessionTurnRailGeometry>(
		EMPTY_TURN_RAIL_GEOMETRY,
	);
	const knownTurnHeightsBySession = new Map<
		string,
		{ width: number; heights: Map<number, number> }
	>();
	let turnMarkerMeasureFrame: number | null = null;
	let turnMarkerMeasureTimer: ReturnType<typeof setTimeout> | null = null;
	let timelineScrollTop = $state(0);
	let timelineScrollHeight = $state(0);
	let timelineClientHeight = $state(0);
	let scrollAnchorBySession = $state.raw(
		new Map<string, SessionScrollAnchor>(),
	);
	let pendingRestoreSessionId = $state<string | null>(null);
	let activeAnchorRestore = $state<
		(SessionScrollAnchor & { sessionId: string }) | null
	>(null);
	let pendingTimelineMarkdownRenders = $state(0);
	let persistSessionScrollAnchorsTimer: ReturnType<typeof setTimeout> | null =
		null;
	let vimScrollFrame: number | null = null;
	let vimScrollVelocity = 0;
	let vimScrollStopTimer: ReturnType<typeof setTimeout> | null = null;
	let vimPendingGTimer: ReturnType<typeof setTimeout> | null = null;

	function loadSessionScrollAnchors(storageKey: string) {
		// A pending trailing write may hold the freshest anchor for the space we
		// are leaving; flush it so the reload below cannot drop it.
		flushPendingSessionScrollAnchorsPersist(storageKey);
		scrollAnchorBySession = new Map();
		try {
			const raw = localStorage.getItem(storageKey);
			if (!raw) return;
			const parsed: unknown = JSON.parse(raw);
			if (!parsed || typeof parsed !== "object" || Array.isArray(parsed))
				return;
			scrollAnchorBySession = trimSessionScrollAnchors(
				new Map(
					Object.entries(parsed).filter(
						(entry): entry is [string, SessionScrollAnchor] =>
							isSessionScrollAnchor(entry[1]),
					),
				),
			);
		} catch {
			// ignore corrupt local scroll cache
		}
	}

	function persistSessionScrollAnchorsNow(storageKey: string) {
		if (persistSessionScrollAnchorsTimer) {
			clearTimeout(persistSessionScrollAnchorsTimer);
			persistSessionScrollAnchorsTimer = null;
		}
		try {
			localStorage.setItem(
				storageKey,
				JSON.stringify(Object.fromEntries(scrollAnchorBySession.entries())),
			);
		} catch {
			// ignore storage failures
		}
	}

	/** Persist only after scrolling settles — no writes during the gesture. */
	function scheduleSessionScrollAnchorsPersist(storageKey: string) {
		if (persistSessionScrollAnchorsTimer) {
			clearTimeout(persistSessionScrollAnchorsTimer);
		}
		persistSessionScrollAnchorsTimer = setTimeout(() => {
			persistSessionScrollAnchorsTimer = null;
			persistSessionScrollAnchorsNow(storageKey);
		}, SESSION_SCROLL_ANCHOR_PERSIST_DEBOUNCE_MS);
	}

	function flushPendingSessionScrollAnchorsPersist(storageKey: string) {
		if (!persistSessionScrollAnchorsTimer) return;
		clearTimeout(persistSessionScrollAnchorsTimer);
		persistSessionScrollAnchorsTimer = null;
		persistSessionScrollAnchorsNow(storageKey);
	}

	/** Bound growth: stale positions are not worth unbounded storage writes. */
	function trimSessionScrollAnchors(map: Map<string, SessionScrollAnchor>) {
		if (map.size <= MAX_SESSION_SCROLL_ANCHORS) return map;
		const entries = [...map.entries()].sort(
			(a, b) => a[1].updatedAt - b[1].updatedAt,
		);
		const excess = map.size - MAX_SESSION_SCROLL_ANCHORS;
		for (let i = 0; i < excess; i += 1) map.delete(entries[i][0]);
		return map;
	}

	function setSessionScrollAnchor(
		storageKey: string,
		sessionId: string,
		anchor: SessionScrollAnchor,
	) {
		const next = new Map(scrollAnchorBySession);
		next.set(sessionId, anchor);
		trimSessionScrollAnchors(next);
		// Reassign so `$state.raw` consumers observe the write.
		scrollAnchorBySession = next;
		scheduleSessionScrollAnchorsPersist(storageKey);
	}

	function getSessionScrollAnchor(sessionId: string) {
		return scrollAnchorBySession.get(sessionId);
	}

	function clearSessionScrollAnchor(storageKey: string, sessionId: string) {
		if (!scrollAnchorBySession.has(sessionId)) return;
		const next = new Map(scrollAnchorBySession);
		next.delete(sessionId);
		scrollAnchorBySession = next;
		scheduleSessionScrollAnchorsPersist(storageKey);
	}

	function getMessageElementAbsoluteTop(node: HTMLElement) {
		if (!listEl) return 0;
		const containerRect = listEl.getBoundingClientRect();
		const nodeRect = node.getBoundingClientRect();
		return listEl.scrollTop + (nodeRect.top - containerRect.top);
	}

	function updateTimelineScrollMetrics() {
		if (!listEl) {
			if (timelineScrollTop !== 0) timelineScrollTop = 0;
			if (timelineScrollHeight !== 0) timelineScrollHeight = 0;
			if (timelineClientHeight !== 0) timelineClientHeight = 0;
			return;
		}
		const nextTop = listEl.scrollTop;
		const nextHeight = listEl.scrollHeight;
		const nextClient = listEl.clientHeight;
		if (timelineScrollTop !== nextTop) timelineScrollTop = nextTop;
		if (timelineScrollHeight !== nextHeight) timelineScrollHeight = nextHeight;
		if (timelineClientHeight !== nextClient) timelineClientHeight = nextClient;
	}

	function getTimelineBottomScrollTop() {
		if (!listEl) return 0;
		return Math.max(0, listEl.scrollHeight - listEl.clientHeight);
	}

	function updateAutoFollow(threshold = AUTO_FOLLOW_THRESHOLD_PX) {
		if (!listEl) return;
		const distanceFromBottom =
			listEl.scrollHeight - listEl.scrollTop - listEl.clientHeight;
		const next = distanceFromBottom <= threshold;
		if (shouldAutoFollow !== next) shouldAutoFollow = next;
	}

	function shouldPinToBottom(options?: { immediate?: boolean }) {
		return Boolean(listEl && (options?.immediate || shouldAutoFollow));
	}

	function clearTurnMarkers() {
		// A no-op clear must stay reactively silent or repeated timeline effect
		// runs (listEl / hasTimelineItems invalidation) ping-pong until Svelte's
		// depth guard throws.
		if (turnRailGeometry !== EMPTY_TURN_RAIL_GEOMETRY) {
			turnRailGeometry = EMPTY_TURN_RAIL_GEOMETRY;
		}
	}

	function rememberTurnHeights(
		sessionId: string,
		width: number,
		heights: Map<number, number>,
	) {
		let entry = knownTurnHeightsBySession.get(sessionId);
		if (!entry || Math.abs(entry.width - width) > 1) {
			entry = { width, heights: new Map() };
		}
		knownTurnHeightsBySession.delete(sessionId);
		knownTurnHeightsBySession.set(sessionId, entry);
		for (const [sequence, height] of heights)
			entry.heights.set(sequence, height);
		for (const key of knownTurnHeightsBySession.keys()) {
			if (knownTurnHeightsBySession.size <= MAX_KNOWN_TURN_HEIGHT_SESSIONS) {
				break;
			}
			knownTurnHeightsBySession.delete(key);
		}
		return new Map(entry.heights);
	}

	function measureTurnMarkerPositions() {
		if (!listEl) {
			clearTurnMarkers();
			updateTimelineScrollMetrics();
			return;
		}
		updateTimelineScrollMetrics();
		const scrollContainer = listEl;
		const anchors: TurnRailMarkerAnchor[] = [];
		const seen = new Set<number>();
		for (const node of scrollContainer.querySelectorAll<HTMLElement>(
			"[data-turn-sequence]",
		)) {
			const sequence = Number(node.dataset.turnSequence);
			if (!Number.isFinite(sequence) || seen.has(sequence)) continue;
			seen.add(sequence);
			anchors.push({
				sequence,
				absoluteTop: getMessageElementAbsoluteTop(node),
			});
		}
		const sessionId = scrollContainer.dataset.sessionId ?? null;
		const scrollHeight = scrollContainer.scrollHeight;
		const knownHeights = sessionId
			? rememberTurnHeights(
					sessionId,
					scrollContainer.clientWidth,
					measureMountedTurnHeights(anchors, scrollHeight),
				)
			: new Map<number, number>();
		turnRailGeometry = { sessionId, anchors, scrollHeight, knownHeights };
	}

	/** Measure on the next frame; coalesces bursts of layout triggers. */
	function scheduleTurnMarkerMeasure() {
		// Do NOT cancel the throttle timer here: direct schedules (chrome resize,
		// session switch) must not reset the content-growth throttle window, or
		// every markdown render after a chrome change fires an unthrottled measure.
		if (turnMarkerMeasureFrame != null) return;
		turnMarkerMeasureFrame = requestAnimationFrame(() => {
			turnMarkerMeasureFrame = null;
			measureTurnMarkerPositions();
		});
	}

	/**
	 * Content grows continuously while streaming. The leading edge keeps
	 * discrete changes instant; the trailing edge caps steady-state work to
	 * one measurement pass per window.
	 */
	function scheduleTurnMarkerMeasureThrottled() {
		if (turnMarkerMeasureTimer || turnMarkerMeasureFrame != null) return;
		scheduleTurnMarkerMeasure();
		turnMarkerMeasureTimer = setTimeout(() => {
			turnMarkerMeasureTimer = null;
			scheduleTurnMarkerMeasure();
		}, TURN_MARKER_CONTENT_MEASURE_MS);
	}

	function cancelTurnMarkerMeasure() {
		if (turnMarkerMeasureFrame != null) {
			cancelAnimationFrame(turnMarkerMeasureFrame);
			turnMarkerMeasureFrame = null;
		}
		if (turnMarkerMeasureTimer) {
			clearTimeout(turnMarkerMeasureTimer);
			turnMarkerMeasureTimer = null;
		}
	}

	/**
	 * Cached turn-start geometry, ascending by document position. Empty when
	 * the cache belongs to another session; readers never measure so effects
	 * stay write-free.
	 */
	function getTurnAnchorGeometry(sessionId: string) {
		return turnRailGeometry.sessionId === sessionId
			? turnRailGeometry.anchors
			: [];
	}

	function stopVimScroll() {
		vimScrollVelocity = 0;
		if (vimScrollStopTimer) {
			clearTimeout(vimScrollStopTimer);
			vimScrollStopTimer = null;
		}
		if (vimScrollFrame != null) {
			cancelAnimationFrame(vimScrollFrame);
			vimScrollFrame = null;
		}
	}

	function runVimScrollFrame() {
		if (!listEl || vimScrollVelocity === 0) {
			stopVimScroll();
			return;
		}
		listEl.scrollTop = Math.min(
			Math.max(0, listEl.scrollHeight - listEl.clientHeight),
			Math.max(0, listEl.scrollTop + vimScrollVelocity),
		);
		vimScrollFrame = requestAnimationFrame(runVimScrollFrame);
	}

	function scrollTimelineByLines(
		direction: 1 | -1,
		beginUserScroll: () => void,
	) {
		if (!listEl) return;
		beginUserScroll();
		vimScrollVelocity = direction * 10;
		if (vimScrollFrame == null) {
			vimScrollFrame = requestAnimationFrame(runVimScrollFrame);
		}
		if (vimScrollStopTimer) clearTimeout(vimScrollStopTimer);
		vimScrollStopTimer = setTimeout(stopVimScroll, 110);
	}

	function clearPendingVimG() {
		if (!vimPendingGTimer) return;
		clearTimeout(vimPendingGTimer);
		vimPendingGTimer = null;
	}

	function armPendingVimG(timeoutMs = 550) {
		vimPendingGTimer = setTimeout(() => {
			vimPendingGTimer = null;
		}, timeoutMs);
	}

	function scrollTimelineToTop(
		beginUserScroll: () => void,
		setProgrammaticScrollTop: (scrollTop: number) => void,
		onScrolled?: () => void,
	) {
		if (!listEl) return;
		beginUserScroll();
		shouldAutoFollow = false;
		setProgrammaticScrollTop(0);
		requestAnimationFrame(() => onScrolled?.());
	}

	function scrollTimelineToBottom(scrollToBottomNow: () => void) {
		if (!listEl) return;
		shouldAutoFollow = true;
		stopVimScroll();
		scrollToBottomNow();
	}

	function resetSessionScrollUi() {
		clearTurnMarkers();
		cancelTurnMarkerMeasure();
		if (timelineScrollTop !== 0) timelineScrollTop = 0;
		if (timelineScrollHeight !== 0) timelineScrollHeight = 0;
		if (timelineClientHeight !== 0) timelineClientHeight = 0;
		pendingRestoreSessionId = null;
		activeAnchorRestore = null;
		pendingTimelineMarkdownRenders = 0;
		shouldAutoFollow = true;
	}

	return {
		get listEl() {
			return listEl;
		},
		set listEl(value: HTMLDivElement | null) {
			listEl = value;
		},
		get composerHeight() {
			return composerHeight;
		},
		set composerHeight(value: number) {
			composerHeight = value;
		},
		get chatChromeHeight() {
			return chatChromeHeight;
		},
		set chatChromeHeight(value: number) {
			chatChromeHeight = value;
		},
		get shouldAutoFollow() {
			return shouldAutoFollow;
		},
		set shouldAutoFollow(value: boolean) {
			shouldAutoFollow = value;
		},
		get turnRailGeometry() {
			return turnRailGeometry;
		},
		clearTurnMarkers,
		get timelineScrollTop() {
			return timelineScrollTop;
		},
		set timelineScrollTop(value: number) {
			timelineScrollTop = value;
		},
		get timelineScrollHeight() {
			return timelineScrollHeight;
		},
		set timelineScrollHeight(value: number) {
			timelineScrollHeight = value;
		},
		get timelineClientHeight() {
			return timelineClientHeight;
		},
		set timelineClientHeight(value: number) {
			timelineClientHeight = value;
		},
		get scrollAnchorBySession() {
			return scrollAnchorBySession;
		},
		set scrollAnchorBySession(value: Map<string, SessionScrollAnchor>) {
			scrollAnchorBySession = value;
		},
		get pendingRestoreSessionId() {
			return pendingRestoreSessionId;
		},
		set pendingRestoreSessionId(value: string | null) {
			pendingRestoreSessionId = value;
		},
		get activeAnchorRestore() {
			return activeAnchorRestore;
		},
		set activeAnchorRestore(value:
			| (SessionScrollAnchor & { sessionId: string })
			| null,) {
			activeAnchorRestore = value;
		},
		get pendingTimelineMarkdownRenders() {
			return pendingTimelineMarkdownRenders;
		},
		set pendingTimelineMarkdownRenders(value: number) {
			pendingTimelineMarkdownRenders = value;
		},
		get vimPendingGActive() {
			return Boolean(vimPendingGTimer);
		},
		loadSessionScrollAnchors,
		persistSessionScrollAnchorsNow,
		setSessionScrollAnchor,
		getSessionScrollAnchor,
		clearSessionScrollAnchor,
		getMessageElementAbsoluteTop,
		updateTimelineScrollMetrics,
		getTimelineBottomScrollTop,
		updateAutoFollow,
		shouldPinToBottom,
		scheduleTurnMarkerMeasure,
		scheduleTurnMarkerMeasureThrottled,
		cancelTurnMarkerMeasure,
		getTurnAnchorGeometry,
		stopVimScroll,
		scrollTimelineByLines,
		clearPendingVimG,
		armPendingVimG,
		scrollTimelineToTop,
		scrollTimelineToBottom,
		resetSessionScrollUi,
	};
}
