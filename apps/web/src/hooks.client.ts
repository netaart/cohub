import { HttpError } from "@neta-art/cohub";
import type { HandleClientError } from "@sveltejs/kit/hooks";
import { isUnreachableError } from "#lib/access/access-state.ts";
import { installCohubDebuggerConsoleExports } from "#lib/debugger.ts";
import { loadGoogleTagWhenIdle } from "#lib/google-tag.ts";
import {
	hasUnsavedWork,
	isFailedDynamicImport,
	leaveStaleClient,
	staleClient,
} from "#lib/stale-client.ts";
import { version } from "$app/env";
import { PUBLIC_COHUB_ENV } from "$app/env/public";
import { navigating } from "$app/state";

installCohubDebuggerConsoleExports();
if (PUBLIC_COHUB_ENV === "prod") loadGoogleTagWhenIdle(window);

// SvelteKit replaces unknown thrown errors with a generic "Internal Error";
// keep the real SDK HttpError message so error boundaries can classify it.
export const handleError: HandleClientError = ({ kind, error }) => {
	if (kind !== "unknown") return;
	console.error(error);
	if (isUnreachableError(error))
		return {
			message: error instanceof Error ? error.message : "Network unavailable",
			unreachable: true,
		};
	if (error instanceof HttpError) return { message: error.message };
};

function recoverFromStaleImport(error: unknown): boolean {
	if (!isFailedDynamicImport(error) || isUnreachableError(error)) return false;
	staleClient.mark();
	const target = navigating.to?.url.href;
	return target ? leaveStaleClient(version, target) : false;
}

window.addEventListener("vite:preloadError", (event) => {
	if (recoverFromStaleImport(event.payload)) event.preventDefault();
});

window.addEventListener("error", (event) => {
	if (recoverFromStaleImport(event.error)) event.preventDefault();
});

window.addEventListener("unhandledrejection", (event) => {
	if (recoverFromStaleImport(event.reason)) event.preventDefault();
});

window.addEventListener("beforeunload", (event) => {
	if (hasUnsavedWork()) event.preventDefault();
});
