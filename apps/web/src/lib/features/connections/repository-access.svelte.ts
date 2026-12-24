import type { ConnectionRepositoryAccess } from "@neta-art/cohub";
import { untrack } from "svelte";
import { sdk } from "#lib/sdk.ts";

export class RepositoryAccess {
	access = $state<ConnectionRepositoryAccess | null>(null);
	readonly #id: () => string;
	#latest = 0;

	constructor(id: () => string) {
		this.#id = id;
		$effect(() => {
			this.#id();
			untrack(() => {
				this.access = null;
				void this.refresh();
			});
		});
		$effect(() => {
			const refresh = () => {
				if (document.visibilityState === "visible") void this.refresh();
			};
			document.addEventListener("visibilitychange", refresh);
			return () => document.removeEventListener("visibilitychange", refresh);
		});
	}

	async refresh() {
		const request = ++this.#latest;
		const access = await sdk.connections
			.repositoryAccess(this.#id())
			.catch(() => undefined);
		if (request === this.#latest && access !== undefined) this.access = access;
	}
}
