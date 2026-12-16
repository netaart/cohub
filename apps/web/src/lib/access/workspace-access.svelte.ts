import {
	type AccessState,
	classifyAccessError,
} from "#lib/access/access-state.ts";
import { subscribeSpaceChannel } from "#lib/features/session-chat/space-channel.ts";
import { chatsInbox } from "#lib/features/sessions/chats-inbox.svelte.ts";
import { sdk } from "#lib/sdk.ts";
import { getCachedSpaceList } from "#lib/stores/space-list-cache.ts";

const FULL: AccessState = { kind: "full" };
const SUSPENDED: AccessState = { kind: "suspended" };

// The server rejects every request for a suspended Space, so cached content
// renders right away and only a definite server answer swaps it out.
export function createWorkspaceAccess(spaceId: () => string | null) {
	const id = $derived(spaceId());
	const cachedSuspended = $derived(
		Boolean(
			id &&
				getCachedSpaceList()?.some(
					(space) => space.id === id && space.suspendedAt,
				),
		),
	);
	let result = $state<{ id: string; state: AccessState }>();
	let revision = $state(0);

	$effect(() => {
		const current = id;
		void revision;
		if (!current) return;
		let disposed = false;
		let checking = false;
		let unsubscribe: (() => void) | undefined;
		const verify = async () => {
			if (checking || disposed) return;
			checking = true;
			try {
				await sdk.spaces.availability(current);
				if (disposed) return;
				chatsInbox.markAvailable(current);
				result = { id: current, state: FULL };
				unsubscribe ??= subscribeSpaceChannel(current, (event) => {
					if (event.type === "space.list.changed") void verify();
				});
			} catch (error) {
				if (disposed) return;
				const state = classifyAccessError(error, { resource: "space" });
				if (state.kind === "error" || state.kind === "offline") return;
				if (state.kind === "suspended") chatsInbox.markSuspended(current);
				unsubscribe?.();
				unsubscribe = undefined;
				result = { id: current, state };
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
			clearInterval(timer);
			document.removeEventListener("visibilitychange", refresh);
			unsubscribe?.();
		};
	});

	return {
		get state(): AccessState {
			if (!id) return FULL;
			if (chatsInbox.suspendedSpaces.has(id)) return SUSPENDED;
			if (result?.id === id) return result.state;
			return cachedSuspended ? SUSPENDED : FULL;
		},
		retry: () => {
			revision += 1;
		},
	};
}
