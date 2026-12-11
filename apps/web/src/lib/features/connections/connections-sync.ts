import type {
	Connection,
	ConnectionsChangedEvent,
	ConnectionsHealthChangedEvent,
} from "@neta-art/cohub";
import { ensureAuth } from "#lib/auth.ts";
import * as account from "#lib/features/settings/account-data.ts";
import { sdk } from "#lib/sdk.ts";
import { syncStatus } from "#lib/sync/sync-status.svelte.ts";

let watchers = 0;
let unwatch: (() => void) | null = null;

export async function refreshConnections(options?: { force?: boolean }) {
	if (await ensureAuth()) await account.connections.load(options);
}

export function upsertConnection(connection: Connection) {
	account.connections.update((current) => ({
		...current,
		connections: current.connections.some((item) => item.id === connection.id)
			? current.connections.map((item) =>
					item.id === connection.id ? connection : item,
				)
			: [...current.connections, connection],
	}));
}

function applyHealth({
	connectionId,
	health,
}: ConnectionsHealthChangedEvent["payload"]) {
	account.connections.update((current) => ({
		...current,
		connections: current.connections.map((item) =>
			item.id === connectionId && item.channels.length > 0
				? { ...item, health }
				: item,
		),
	}));
}

export function watchConnections(): () => void {
	watchers += 1;
	if (watchers === 1) {
		void refreshConnections();
		const stopEvents = sdk.onUserEvent((event) => {
			if (event.type === "connections.changed") {
				const next = event.payload as ConnectionsChangedEvent["payload"];
				account.connections.update((current) => ({ ...current, ...next }));
			} else if (event.type === "connections.health.changed") {
				applyHealth(event.payload as ConnectionsHealthChangedEvent["payload"]);
			}
		});
		const stopGap = syncStatus.onGap(
			() => void refreshConnections({ force: true }),
		);
		unwatch = () => {
			stopEvents();
			stopGap();
		};
	}
	return () => {
		watchers -= 1;
		if (watchers > 0) return;
		unwatch?.();
		unwatch = null;
	};
}
