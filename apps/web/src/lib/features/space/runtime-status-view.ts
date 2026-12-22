import { LOCAL_HARNESSES, type LocalHarness } from "@cohub/protocol/runtime";
import type { RuntimeStatus } from "@neta-art/cohub";

/**
 * Presentation model for a Space Runtime.
 *
 * The header chip and the composer read the same tone/watcher rules so a
 * degraded or disconnected Runtime looks identical everywhere; only the copy
 * lives in the components.
 */

/** `attention` means online but its file monitoring is degraded. */
export type RuntimeTone = "online" | "attention" | "offline" | "unknown";
export type RuntimeWatcher = NonNullable<RuntimeStatus["fileWatcher"]>;

/** File-watcher telemetry older than this is treated as unknown. */
export const RUNTIME_WATCHER_FRESHNESS_MS = 60_000;

/** Whether a heartbeat/telemetry timestamp is missing or expired. */
export function isStale(
	observedAt: string,
	now: number,
	maxAgeMs = RUNTIME_WATCHER_FRESHNESS_MS,
): boolean {
	const at = Date.parse(observedAt);
	return !Number.isFinite(at) || now - at >= maxAgeMs || at - now > maxAgeMs;
}

/** Fresh file-watcher telemetry, or null when absent/expired. */
export function freshWatcher(
	status: RuntimeStatus | null | undefined,
	now: number,
): RuntimeWatcher | null {
	const watcher = status?.fileWatcher;
	if (!watcher || isStale(watcher.observedAt, now)) return null;
	return watcher;
}

/**
 * `offline` when no Runtime is connected, `attention` when it is online but its
 * file monitoring is degraded or unavailable or a connected machine cannot serve
 * the Space, otherwise `online`.
 */
export function runtimeTone(
	status: RuntimeStatus | null | undefined,
	now: number,
): RuntimeTone {
	if (status?.observedAt && isStale(status.observedAt, now)) return "unknown";
	if (!status?.online) return status?.machine?.online ? "attention" : "offline";
	if (
		status.workspace &&
		(!status.workspace.online ||
			!status.workspace.observedAt ||
			isStale(status.workspace.observedAt, now))
	)
		return "attention";
	const watcher = freshWatcher(status, now);
	return watcher && watcher.state !== "running" ? "attention" : "online";
}

/**
 * Whether local Harnesses can run here. A machine whose Cohub predates them, or
 * one its owner shared, serves the Space without reporting any.
 */
export const runsLocalHarnesses = (status: RuntimeStatus | null | undefined) =>
	status?.kind === "local" && !(status.machine && !status.capabilities);

/** Keeps the last reported Harnesses while a local Runtime is away. */
export const mergeRuntimeStatus = (
	status: RuntimeStatus,
	previous: RuntimeStatus | null | undefined,
): RuntimeStatus => ({
	...status,
	capabilities:
		status.capabilities ??
		(status.machine && (status.online || !previous?.machine)
			? null
			: (previous?.capabilities ?? null)),
});

/** Local model counts per Harness, for the capability summary. */
export function harnessModelCounts(
	status: RuntimeStatus | null | undefined,
): Record<LocalHarness, number> {
	const counts = Object.fromEntries(
		LOCAL_HARNESSES.map((harness) => [harness, 0]),
	) as Record<LocalHarness, number>;
	for (const model of status?.capabilities?.models ?? [])
		counts[model.harness] += 1;
	return counts;
}

export type HarnessAvailability = "ready" | "offline" | "missing";

/** Every local Harness is listed, last reported first, so an offline Runtime or an uninstalled CLI reads as a state, not an absence. */
export function localHarnessOptions(
	available: readonly LocalHarness[],
	online: boolean,
): { harness: LocalHarness; availability: HarnessAvailability }[] {
	const reported = LOCAL_HARNESSES.filter((harness) =>
		available.includes(harness),
	);
	return [
		...reported.map((harness) => ({
			harness,
			availability: (online ? "ready" : "offline") as HarnessAvailability,
		})),
		...LOCAL_HARNESSES.filter((harness) => !reported.includes(harness)).map(
			(harness) => ({ harness, availability: "missing" as const }),
		),
	];
}
