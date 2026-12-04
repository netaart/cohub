import { sanitizeTaskRunForList } from "@cohub/protocol/task";
import type { TaskRunRecord } from "@neta-art/cohub";
import { getContext, setContext, untrack } from "svelte";
import { backgroundCommandToolCall } from "#lib/resource-kit/task-run.ts";
import { sdk } from "#lib/sdk.ts";
import {
	getCachedTaskRuns,
	onTaskRunsCacheUpdated,
	patchCachedTaskRuns,
	restoreCachedTaskRuns,
} from "#lib/stores/task-runs-cache.ts";

export type BackgroundCommands = {
	byToolCall(toolCallId: string): TaskRunRecord | null;
	runningIn(turnId: string): readonly TaskRunRecord[];
	stopping(runId: string): boolean;
	stopError(runId: string): string;
	stop(run: TaskRunRecord): Promise<void>;
};

const SESSION_COMMANDS_LIMIT = 50;
const STOP_RETRY_MS = 15_000;
const NONE: readonly TaskRunRecord[] = [];
const backgroundCommandsKey = Symbol("cohub.chat.background-commands");

export const isCommandRunning = (run: TaskRunRecord) =>
	run.status === "pending" || run.status === "running";

export function createBackgroundCommands(
	space: () => string,
	session: () => string | null,
): BackgroundCommands {
	let byToolCall = $state<ReadonlyMap<string, TaskRunRecord>>(new Map());
	let runningByTurn = $state<ReadonlyMap<string, TaskRunRecord[]>>(new Map());
	let stopping = $state<ReadonlySet<string>>(new Set());
	let stopErrors = $state<ReadonlyMap<string, string>>(new Map());

	const merge = (spaceId: string, runs: readonly TaskRunRecord[]) =>
		patchCachedTaskRuns(spaceId, (current) => {
			const byId = new Map(current.map((run) => [run.id, run]));
			for (const run of runs) {
				const known = byId.get(run.id);
				if (
					!known ||
					Date.parse(known.updatedAt ?? "") <= Date.parse(run.updatedAt ?? "")
				)
					byId.set(run.id, run);
			}
			return [...byId.values()];
		});

	const index = (spaceId: string, sessionId: string) => {
		const calls = new Map<string, TaskRunRecord>();
		const running = new Map<string, TaskRunRecord[]>();
		for (const run of getCachedTaskRuns(spaceId)) {
			const toolCallId =
				run.sessionId === sessionId ? backgroundCommandToolCall(run) : null;
			if (!toolCallId) continue;
			calls.set(toolCallId, run);
			if (run.turnId && isCommandRunning(run))
				running.set(run.turnId, [...(running.get(run.turnId) ?? []), run]);
		}
		byToolCall = calls;
		runningByTurn = running;
		const stillStopping = [...stopping].filter((id) =>
			[...calls.values()].some((run) => run.id === id && isCommandRunning(run)),
		);
		if (stillStopping.length !== stopping.size)
			stopping = new Set(stillStopping);
	};

	$effect(() => {
		const spaceId = space();
		const sessionId = session();
		if (!spaceId || !sessionId) {
			byToolCall = new Map();
			runningByTurn = new Map();
			return;
		}
		let live = true;
		let listed = false;
		const fetched = new Set<string>();
		// Realtime events carry no payload or result, so a command started or ended meanwhile is fetched once.
		const refresh = () => {
			index(spaceId, sessionId);
			if (!listed) return;
			for (const run of getCachedTaskRuns(spaceId)) {
				if (run.sessionId !== sessionId || run.taskType !== "run_command")
					continue;
				const result = run.result as { inferred?: unknown } | null;
				if (
					run.payload &&
					(isCommandRunning(run) || (result && !result.inferred))
				)
					continue;
				const key = `${run.id}:${run.updatedAt}`;
				if (fetched.has(key)) continue;
				fetched.add(key);
				void sdk.tasks
					.get(run.id)
					.then(({ run: detail }) => {
						if (live) merge(spaceId, [sanitizeTaskRunForList(detail)]);
					})
					.catch((error) =>
						console.warn("[background-commands] task fetch failed", error),
					);
			}
		};
		untrack(refresh);
		const off = onTaskRunsCacheUpdated((event) => {
			if (live && event.spaceId === spaceId) refresh();
		});
		void restoreCachedTaskRuns(spaceId, sessionId).then(() => {
			if (live) refresh();
		});
		const list = (status?: "active") =>
			sdk.tasks
				.list({
					spaceId,
					sessionId,
					taskType: "run_command",
					status,
					limit: SESSION_COMMANDS_LIMIT,
				})
				.then(({ runs }) => runs)
				.catch((error) => {
					console.warn("[background-commands] refresh failed", error);
					return [];
				});
		void Promise.all([list(), list("active")])
			.then((pages) => {
				const runs = pages.flat();
				for (const run of runs) fetched.add(`${run.id}:${run.updatedAt}`);
				if (live && runs.length > 0) merge(spaceId, runs);
			})
			.finally(() => {
				listed = true;
				if (live) refresh();
			});
		return () => {
			live = false;
			off();
		};
	});

	return {
		byToolCall: (toolCallId) => byToolCall.get(toolCallId) ?? null,
		runningIn: (turnId) => runningByTurn.get(turnId) ?? NONE,
		stopping: (runId) => stopping.has(runId),
		stopError: (runId) => stopErrors.get(runId) ?? "",
		stop: async (run) => {
			if (stopping.has(run.id)) return;
			stopping = new Set([...stopping, run.id]);
			if (stopErrors.has(run.id))
				stopErrors = new Map([...stopErrors].filter(([id]) => id !== run.id));
			try {
				await sdk.tasks.stop(run.id);
				setTimeout(() => {
					if (stopping.has(run.id))
						stopping = new Set([...stopping].filter((id) => id !== run.id));
				}, STOP_RETRY_MS);
			} catch (error) {
				stopping = new Set([...stopping].filter((id) => id !== run.id));
				stopErrors = new Map([
					...stopErrors,
					[run.id, error instanceof Error ? error.message : String(error)],
				]);
			}
		},
	};
}

export function provideBackgroundCommands(commands: BackgroundCommands) {
	setContext(backgroundCommandsKey, commands);
}

export function useBackgroundCommands(): BackgroundCommands | undefined {
	return getContext<BackgroundCommands | undefined>(backgroundCommandsKey);
}
