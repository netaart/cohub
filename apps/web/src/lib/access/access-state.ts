import { HttpError } from "@neta-art/cohub";
import { AuthUnavailableError } from "#lib/auth-refresh-coordinator.ts";
import { isFailedDynamicImport } from "#lib/stale-client.ts";
import { isRequestUnanswered, reachability } from "#lib/sync/reachability.ts";

/**
 * Unified access state derived from space/session loads and API errors.
 * Every "limited or no permission" scenario maps to one of these states,
 * so the UI can render a single, consistent surface instead of ad-hoc
 * red error boxes.
 */
export type AccessState =
	| { kind: "loading" }
	| { kind: "full" }
	| { kind: "suspended" }
	| { kind: "minimal" }
	| { kind: "not-found"; resource?: string }
	| { kind: "forbidden"; isAuthenticated: boolean; resource?: string }
	| { kind: "unauthorized"; resource?: string }
	| { kind: "offline" }
	| { kind: "error"; message: string; resource?: string };

export function spaceSuspension(error: unknown) {
	if (!(error instanceof HttpError) || error.code !== "space_suspended")
		return null;
	const id = (error.body as { spaceId?: unknown } | null)?.spaceId;
	return { spaceId: typeof id === "string" ? id : null };
}

export type ClassifyOptions = {
	isAuthenticated?: boolean;
	resource?: string;
};

export function isUnreachableError(error: unknown): boolean {
	if (error instanceof HttpError)
		return error.status >= 502 && error.status <= 504;
	if (error instanceof AuthUnavailableError || isRequestUnanswered(error))
		return true;
	return (
		isFailedDynamicImport(error) &&
		(!reachability.current ||
			(typeof navigator !== "undefined" && navigator.onLine === false))
	);
}

/**
 * Map an arbitrary error (typically from an SDK call) to an AccessState.
 * HttpError status codes are the primary signal:
 *   401 → unauthorized   403 → forbidden   404 → not-found
 * Everything else is a generic error with the message surfaced.
 */
export function classifyAccessError(
	error: unknown,
	options: ClassifyOptions = {},
): AccessState {
	const { isAuthenticated = false, resource } = options;
	if (isUnreachableError(error)) return { kind: "offline" };
	if (error instanceof HttpError) {
		if (spaceSuspension(error)) return { kind: "suspended" };
		if (error.status === 401) return { kind: "unauthorized", resource };
		if (error.status === 403)
			return { kind: "forbidden", isAuthenticated, resource };
		if (error.status === 404) return { kind: "not-found", resource };
	}
	const message =
		error instanceof Error && error.message
			? error.message
			: "Something went wrong";
	return { kind: "error", message, resource };
}

/** Whether this state should completely replace the workspace view. */
export function isBlockingAccessState(state: AccessState): boolean {
	return (
		state.kind === "suspended" ||
		state.kind === "not-found" ||
		state.kind === "forbidden" ||
		state.kind === "unauthorized" ||
		state.kind === "offline" ||
		state.kind === "error"
	);
}
