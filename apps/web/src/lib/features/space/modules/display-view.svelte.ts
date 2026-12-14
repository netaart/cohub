import {
	type DisplayAgentPointer,
	type DisplayConnection,
	type DisplayConnectionStats,
	type DisplayCursor,
	type DisplayFocus,
	type DisplayInfo,
	HttpError,
} from "@neta-art/cohub";
import { sdk } from "#lib/sdk.ts";
import {
	becameReady,
	type DisplayProblem,
	type DisplayReadiness,
	type DisplayRecovery,
	recoverFromClose,
	recoverFromProblem,
} from "./display-recovery.ts";

export type { DisplayProblem } from "./display-recovery.ts";

export type DisplayPhase =
	| { kind: "idle" }
	| { kind: "connecting" }
	| { kind: "live" }
	| { kind: "problem"; problem: DisplayProblem };

const STATS_INTERVAL_MS = 2_000;
const PAUSED_CLOSE_MS = 10 * 60_000;
const FIRST_FRAME_MS = 1_500;

export function problemFromError(error: unknown): DisplayProblem {
	if (!(error instanceof HttpError)) return "failed";
	if (error.code === "sandbox_offline") return "offline";
	if (error.code === "display_unsupported") return "outdated";
	if (error.code === "display_busy") return "busy";
	if (
		error.code === "display_unavailable" ||
		error.code === "display_not_found"
	)
		return "unavailable";
	return "failed";
}

export function createDisplayView(
	spaceId: () => string,
	displayId: () => string,
	control: () => boolean,
) {
	let phase = $state<DisplayPhase>({ kind: "idle" });
	let connection = $state<DisplayConnection | null>(null);
	let display = $state<DisplayInfo | null>(null);
	let stats = $state<DisplayConnectionStats | null>(null);
	let focus = $state<DisplayFocus | null>(null);
	let pointer = $state<DisplayAgentPointer | null>(null);
	let cursors = $state<DisplayCursor[]>([]);
	let inputError = $state(0);
	let wanted = false;
	let opening = false;
	let framed = false;
	let attempt = 0;
	let waiting = false;
	let nudgedWhileOpening = false;
	let readiness: DisplayReadiness | null = null;
	let generation = 0;
	let retryTimer: ReturnType<typeof setTimeout> | null = null;
	let statsTimer: ReturnType<typeof setInterval> | null = null;
	let pauseTimer: ReturnType<typeof setTimeout> | null = null;
	let frameTimer: ReturnType<typeof setTimeout> | null = null;

	function refreshDisplay(current: number) {
		void sdk
			.space(spaceId())
			.displays.list()
			.then(({ displays }) => {
				if (current === generation)
					display = displays.find((item) => item.id === displayId()) ?? null;
			})
			.catch(() => undefined);
	}

	function clearTimers() {
		if (retryTimer) clearTimeout(retryTimer);
		if (statsTimer) clearInterval(statsTimer);
		if (pauseTimer) clearTimeout(pauseTimer);
		if (frameTimer) clearTimeout(frameTimer);
		retryTimer = statsTimer = pauseTimer = frameTimer = null;
	}

	async function open() {
		const current = ++generation;
		opening = true;
		waiting = false;
		framed = false;
		phase = { kind: "connecting" };
		try {
			const next = await sdk
				.space(spaceId())
				.displays.connect(displayId(), { control: control() });
			if (current !== generation) {
				next.close();
				return;
			}
			connection = next;
			display = next.display;
			focus = next.focus;
			if (!wanted) pause();
			next.on("display", (info) => {
				display = info;
			});
			next.on("focus", (value) => {
				if (current === generation) focus = value;
			});
			next.on("pointer", (value) => {
				if (current === generation) pointer = value;
			});
			next.on("cursors", (value) => {
				if (current === generation) cursors = value;
			});
			next.on("error", () => {
				inputError += 1;
			});
			next.on("state", (state) => {
				if (current !== generation) return;
				if (state === "connected") connected(next, current);
				else if (state === "closed") closed(next.closeReason);
			});
		} catch (error) {
			if (current !== generation) return;
			const problem = problemFromError(error);
			recover(recoverFromProblem(problem, attempt));
			if (problem === "unavailable") refreshDisplay(current);
		} finally {
			if (current === generation) opening = false;
		}
	}

	function connected(next: DisplayConnection, current: number) {
		statsTimer ??= setInterval(() => {
			if (next.paused) return;
			void next.stats().then((value) => {
				if (current === generation) stats = value;
			});
		}, STATS_INTERVAL_MS);
		if (framed) phase = { kind: "live" };
		else
			frameTimer = setTimeout(() => {
				frameTimer = null;
				next.requestKeyframe();
			}, FIRST_FRAME_MS);
	}

	function closed(reason: string | null) {
		clearTimers();
		connection = null;
		stats = null;
		focus = null;
		pointer = null;
		cursors = [];
		if (!wanted) {
			phase = { kind: "idle" };
			return;
		}
		const next = recoverFromClose(reason, attempt);
		recover(next);
		if (next.kind !== "retry" && next.problem === "unavailable")
			refreshDisplay(generation);
	}

	function recover(next: DisplayRecovery) {
		if (next.kind === "retry") {
			nudgedWhileOpening = false;
			attempt += 1;
			phase = { kind: "connecting" };
			retryTimer = setTimeout(() => {
				retryTimer = null;
				if (wanted) void open();
			}, next.delayMs);
			return;
		}
		if (next.kind === "wait" && nudgedWhileOpening) {
			nudgedWhileOpening = false;
			attempt = 0;
			void open();
			return;
		}
		waiting = next.kind === "wait";
		phase = { kind: "problem", problem: next.problem };
	}

	function nudge() {
		if (!wanted || connection) return;
		if (opening) {
			nudgedWhileOpening = true;
			return;
		}
		if (!waiting && !retryTimer) return;
		if (retryTimer) clearTimeout(retryTimer);
		retryTimer = null;
		attempt = 0;
		void open();
	}

	function pause() {
		connection?.pause();
		pauseTimer ??= setTimeout(stop, PAUSED_CLOSE_MS);
	}

	function stop() {
		generation += 1;
		opening = false;
		clearTimers();
		const current = connection;
		connection = null;
		stats = null;
		focus = null;
		pointer = null;
		cursors = [];
		waiting = false;
		nudgedWhileOpening = false;
		current?.close();
		phase = { kind: "idle" };
	}

	return {
		get phase() {
			return phase;
		},
		get connection() {
			return connection;
		},
		get display() {
			return display;
		},
		get stats() {
			return stats;
		},
		get focus() {
			return focus;
		},
		get pointer() {
			return pointer;
		},
		get cursors() {
			return cursors;
		},
		get inputError() {
			return inputError;
		},
		setWanted(next: boolean) {
			if (next === wanted) return;
			wanted = next;
			if (!next) {
				pause();
				return;
			}
			if (pauseTimer) clearTimeout(pauseTimer);
			pauseTimer = null;
			if (connection) connection.resume();
			else if (!opening && !retryTimer) {
				attempt = 0;
				void open();
			}
		},
		nudge,
		observe(next: DisplayReadiness | null) {
			const previous = readiness;
			readiness = next;
			if (becameReady(previous, next)) nudge();
		},
		frameShown() {
			framed = true;
			attempt = 0;
			nudgedWhileOpening = false;
			if (frameTimer) clearTimeout(frameTimer);
			frameTimer = null;
			if (connection?.state === "connected") phase = { kind: "live" };
		},
		reconnect() {
			stop();
			if (!wanted) return;
			attempt = 0;
			void open();
		},
		dispose() {
			wanted = false;
			stop();
		},
	};
}
