import {
	type AccessState,
	classifyAccessError,
} from "#lib/access/access-state.ts";
import { subscribeSpaceChannel } from "#lib/features/session-chat/space-channel.ts";
import { chatsInbox } from "#lib/features/sessions/chats-inbox.svelte.ts";
import { sdk } from "#lib/sdk.ts";

// The sidebar, theme and workspace can all render cached data independently.
export function createWorkspaceAccess(spaceId: () => string | null) {
	let result = $state<{ id: string; state: AccessState }>();
	let revision = $state(0);

	$effect(() => {
		const id = spaceId();
		void revision;
		if (!id) return;
		let disposed = false;
		let checking = false;
		let unsubscribe: (() => void) | undefined;
		const verify = async () => {
			if (checking || disposed) return;
			checking = true;
			try {
				await sdk.spaces.availability(id);
				if (disposed) return;
				chatsInbox.markAvailable(id);
				result = { id, state: { kind: "full" } };
				unsubscribe ??= subscribeSpaceChannel(id, (event) => {
					if (event.type === "space.list.changed") void verify();
				});
			} catch (error) {
				if (disposed) return;
				const state = classifyAccessError(error, { resource: "space" });
				if (state.kind === "suspended") chatsInbox.markSuspended(id);
				if (state.kind === "error" && result?.id === id) return;
				unsubscribe?.();
				unsubscribe = undefined;
				result = { id, state };
			} finally {
				checking = false;
			}
		};
		const refresh = () => {
			if (!document.hidden) void verify();
		};
		void verify();
		const timer = setInterval(refresh, 60_000);
		document.addEventListener("visibilitychange", refresh);
		return () => {
			disposed = true;
			result = undefined;
			clearInterval(timer);
			document.removeEventListener("visibilitychange", refresh);
			unsubscribe?.();
		};
	});

	return {
		get state(): AccessState {
			const id = spaceId();
			if (!id) return { kind: "full" };
			return result?.id === id ? result.state : { kind: "loading" };
		},
		retry: () => {
			revision += 1;
		},
	};
}
