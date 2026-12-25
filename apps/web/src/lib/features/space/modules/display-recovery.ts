import type { RuntimeStatus } from "@neta-art/cohub";

export type DisplayProblem =
	| "unavailable"
	| "offline"
	| "off"
	| "outdated"
	| "busy"
	| "failed";

export type DisplayRecovery =
	| { kind: "retry"; delayMs: number }
	| { kind: "wait"; problem: DisplayProblem }
	| { kind: "stop"; problem: DisplayProblem };

const RETRY_DELAYS_MS = [500, 1_000, 2_000, 4_000, 8_000];
const LINK_CLOSES = new Set([
	"failed",
	"connect_timeout",
	"idle",
	"lost",
	"shutdown",
]);

function backoff(attempt: number, problem: DisplayProblem): DisplayRecovery {
	const delayMs = RETRY_DELAYS_MS[attempt];
	return delayMs === undefined
		? { kind: "wait", problem }
		: { kind: "retry", delayMs };
}

export function recoverFromClose(
	reason: string | null,
	attempt: number,
): DisplayRecovery {
	if (reason === "off" || reason === "busy" || reason === "outdated")
		return { kind: "stop", problem: reason };
	if (
		reason === "display_ended" ||
		reason === "closed" ||
		reason === "unavailable"
	)
		return { kind: "wait", problem: "unavailable" };
	if (reason && LINK_CLOSES.has(reason)) return backoff(attempt, "failed");
	return { kind: "stop", problem: "failed" };
}

export function recoverFromProblem(
	problem: DisplayProblem,
	attempt: number,
): DisplayRecovery {
	if (problem === "failed") return backoff(attempt, problem);
	if (problem === "off" || problem === "outdated" || problem === "busy")
		return { kind: "stop", problem };
	return { kind: "wait", problem };
}

export type DisplayReadiness = {
	online: boolean;
	listed: boolean;
	needs: number;
};

export function displayReadiness(
	status: RuntimeStatus | null,
	displayId: string,
): DisplayReadiness | null {
	if (!status) return null;
	const display = status.displays?.find((item) => item.id === displayId);
	return {
		online: status.online,
		listed: Boolean(display),
		needs: display?.needs?.length ?? 0,
	};
}

export function becameReady(
	previous: DisplayReadiness | null,
	next: DisplayReadiness | null,
): boolean {
	if (!previous || !next) return false;
	return (
		(!previous.online && next.online) ||
		(!previous.listed && next.listed) ||
		(next.listed && next.needs < previous.needs)
	);
}
