import { untrack } from "svelte";
import { advanceResultFrame, type ResultFrame } from "./result-frame.ts";

export class StableResults<T> {
	#frame = $state.raw<ResultFrame<T> | null>(null);
	readonly #idOf: (item: T) => string;

	constructor(idOf: (item: T) => string) {
		this.#idOf = idOf;
	}

	get items(): readonly T[] {
		return this.#frame?.items ?? [];
	}

	get key() {
		return this.#frame?.key ?? null;
	}

	settledFor(key: string) {
		return this.#frame?.key === key && !this.#frame.provisional;
	}

	present(key: string, next: readonly T[] | null) {
		const prev = untrack(() => this.#frame);
		this.#frame = advanceResultFrame(prev, key, next, this.#idOf);
	}

	preview(key: string, items: readonly T[]) {
		this.#frame = { key, items, provisional: true };
	}

	reset() {
		this.#frame = null;
	}
}
