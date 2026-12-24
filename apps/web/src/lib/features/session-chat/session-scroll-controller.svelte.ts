import {
	isSessionScrollTail,
	type SessionScrollRecord,
	type SessionScrollRestoreTarget,
} from "./session-scroll-policy.ts";
import type { TurnRailMarkerAnchor } from "./turn-rail-markers.ts";

export type TurnAnchorGeometry = {
	sessionId: string | null;
	anchors: TurnRailMarkerAnchor[];
	contentHeight: number;
};

export const EMPTY_TURN_ANCHOR_GEOMETRY: TurnAnchorGeometry = {
	sessionId: null,
	anchors: [],
	contentHeight: 0,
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

export function createSessionScrollController() {
	let listEl = $state<HTMLDivElement | null>(null);
	let composerHeight = $state(0);
	let chatChromeHeight = $state(0);
	let shouldAutoFollow = $state(true);
	let turnAnchorGeometry = $state.raw<TurnAnchorGeometry>(
		EMPTY_TURN_ANCHOR_GEOMETRY,
	);
	let turnMarkerMeasureFrame: number | null = null;
	let turnMarkerMeasureTimer: ReturnType<typeof setTimeout> | null = null;
	let timelineScrollTop = $state(0);
	let timelineScrollHeight = $state(0);
	let timelineClientHeight = $state(0);
	let scrollAnchorBySession = $state.raw(
		new Map<string, SessionScrollRecord>(),
	);
	let pendingRestoreSessionId = $state<string | null>(null);
	let activeAnchorRestore = $state<SessionScrollRestoreTarget | null>(null);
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
						(entry): entry is [string, SessionScrollRecord] =>
							isSessionScrollAnchor(entry[1]) || isSessionScrollTail(entry[1]),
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
	function trimSessionScrollAnchors(map: Map<string, SessionScrollRecord>) {
		if (map.size <= MAX_SESSION_SCROLL_ANCHORS) return map;
		const entries = [...map.entries()].sort(
			(a, b) => a[1].updatedAt - b[1].updatedAt,
		);
		const excess = map.size - MAX_SESSION_SCROLL_ANCHORS;
		for (let i = 0; i < excess; i += 1) map.delete(entries[i][0]);
		return map;
	}

	function setSessionScrollRecord(
		storageKey: string,
		sessionId: string,
		record: SessionScrollRecord,
	) {
		const next = new Map(scrollAnchorBySession);
		next.set(sessionId, record);
		trimSessionScrollAnchors(next);
		// Reassign so `$state.raw` consumers observe the write.
		scrollAnchorBySession = next;
		scheduleSessionScrollAnchorsPersist(storageKey);
	}

	function setSessionScrollAnchor(
		storageKey: string,
		sessionId: string,
		anchor: SessionScrollAnchor,
	) {
		setSessionScrollRecord(storageKey, sessionId, anchor);
	}

	function markSessionScrollTail(storageKey: string, sessionId: string) {
		if (isSessionScrollTail(scrollAnchorBySession.get(sessionId))) return;
		setSessionScrollRecord(storageKey, sessionId, {
			tail: true,
			updatedAt: Date.now(),
		});
	}

	function getSessionScrollRecord(sessionId: string) {
		return scrollAnchorBySession.get(sessionId);
	}

	function getSessionScrollAnchor(sessionId: string) {
		const record = scrollAnchorBySession.get(sessionId);
		return record && !isSessionScrollTail(record) ? record : undefined;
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
		if (turnAnchorGeometry !== EMPTY_TURN_ANCHOR_GEOMETRY) {
			turnAnchorGeometry = EMPTY_TURN_ANCHOR_GEOMETRY;
		}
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
		turnAnchorGeometry = {
			sessionId: scrollContainer.dataset.sessionId ?? null,
			anchors,
			contentHeight: scrollContainer.scrollHeight,
		};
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
		return turnAnchorGeometry.sessionId === sessionId
			? turnAnchorGeometry.anchors
			: [];
	}

	function isTurnAnchorGeometryStale() {
		const first = turnAnchorGeometry.anchors[0];
		if (!listEl || !first) return false;
		const node = listEl.querySelector<HTMLElement>("[data-turn-sequence]");
		if (!node) return false;
		return (
			Number(node.dataset.turnSequence) !== first.sequence ||
			Math.abs(getMessageElementAbsoluteTop(node) - first.absoluteTop) > 1
		);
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
		get turnAnchorGeometry() {
			return turnAnchorGeometry;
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
		set scrollAnchorBySession(value: Map<string, SessionScrollRecord>) {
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
		set activeAnchorRestore(value: SessionScrollRestoreTarget | null) {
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
		markSessionScrollTail,
		getSessionScrollRecord,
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
		isTurnAnchorGeometryStale,
		stopVimScroll,
		scrollTimelineByLines,
		clearPendingVimG,
		armPendingVimG,
		scrollTimelineToTop,
		scrollTimelineToBottom,
		resetSessionScrollUi,
	};
}
