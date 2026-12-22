import type { MachinesChangedEvent } from "@neta-art/cohub";
import { ensureAuth } from "#lib/auth.ts";
import * as account from "#lib/features/settings/account-data.ts";
import { sdk } from "#lib/sdk.ts";
import { syncStatus } from "#lib/sync/sync-status.svelte.ts";

let watchers = 0;
let unwatch: (() => void) | null = null;

async function refreshMachines(options?: { force?: boolean }) {
	if (await ensureAuth()) await account.machines.load(options);
}

export function watchMachines(): () => void {
	watchers += 1;
	if (watchers === 1) {
		void refreshMachines();
		const stopEvents = sdk.onUserEvent((event) => {
			if (event.type !== "machines.changed") return;
			const next = event.payload as MachinesChangedEvent["payload"];
			account.machines.update(() => next);
		});
		const stopGap = syncStatus.onGap(
			() => void refreshMachines({ force: true }),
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
