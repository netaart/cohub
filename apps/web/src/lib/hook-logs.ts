import { getContext, setContext } from "svelte";
import { buildSpaceTaskRoute } from "#lib/space-routes.ts";

const contextKey = Symbol("cohub.chat.hook-logs");

export function provideHookLogs(spaceId: () => string | null) {
	setContext(contextKey, spaceId);
}

export function useHookLogsHref(): (
	taskRunId: string | null | undefined,
) => string | null {
	const spaceId = getContext<(() => string | null) | undefined>(contextKey);
	return (taskRunId) => {
		const space = spaceId?.();
		return space && taskRunId ? buildSpaceTaskRoute(space, taskRunId) : null;
	};
}
