import type { Connection, ConnectionActivity } from "@neta-art/cohub";
import { sdk } from "#lib/sdk.ts";

export class ActivityFeed {
	activity = $state.raw<ConnectionActivity | null>(null);
	failed = $state(false);
	#cache = new Map<string, ConnectionActivity>();
	#shown = $state(0);

	constructor(connection: () => Connection | null) {
		const id = $derived(connection()?.id ?? null);
		const version = $derived.by(() => {
			const current = connection();
			return `${current?.health?.state ?? ""}:${current?.health?.lastInboundAt ? 1 : 0}:${current?.channels.length ?? 0}:${this.#shown}`;
		});

		$effect(() => {
			const onVisible = () => {
				if (document.visibilityState === "visible") this.#shown += 1;
			};
			document.addEventListener("visibilitychange", onVisible);
			return () => document.removeEventListener("visibilitychange", onVisible);
		});

		$effect(() => {
			void version;
			if (!id) return;
			const key = id;
			this.activity = this.#cache.get(key) ?? null;
			this.failed = false;
			let current = true;
			sdk.connections
				.activity(key)
				.then((next) => {
					this.#cache.set(key, next);
					if (current) this.activity = next;
				})
				.catch(() => {
					if (current && !this.activity) this.failed = true;
				});
			return () => {
				current = false;
			};
		});
	}
}
