import { untrack } from "svelte";
import { sdk } from "#lib/sdk.ts";

export class AppScopes {
	scopes = $state<string[] | null>(null);
	checking = $state(false);
	readonly #id: () => string;

	constructor(id: () => string) {
		this.#id = id;
		$effect(() => {
			this.#id();
			untrack(() => {
				this.scopes = null;
				void this.refresh();
			});
		});
	}

	async refresh() {
		if (this.checking) return;
		const id = this.#id();
		this.checking = true;
		const scopes = await sdk.connections.appScopes(id).catch(() => null);
		this.checking = false;
		if (id === this.#id()) this.scopes = scopes;
	}
}
