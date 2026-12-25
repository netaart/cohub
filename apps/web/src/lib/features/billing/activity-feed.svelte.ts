import { getCacheUserKey } from "#lib/cache/keys.ts";
import { type FeedPage, joinPages } from "#lib/features/billing/feed-pages.ts";
import { AccountResource } from "#lib/features/settings/account-resource.svelte.ts";

export class ActivityFeed<T extends { id: string }> {
	readonly #first: AccountResource<FeedPage<T>>;
	readonly #fetch: (cursor: string | null) => Promise<FeedPage<T>>;
	#loaded = $state.raw<{ owner: string; page: FeedPage<T> } | null>(null);
	#more: Promise<void> | null = null;
	loadingMore = $state(false);
	moreFailed = $state(false);

	constructor(
		name: string,
		fetch: (cursor: string | null) => Promise<FeedPage<T>>,
	) {
		this.#fetch = async (cursor) => {
			let page = await fetch(cursor);
			while (!page.items.length && page.nextCursor)
				page = await fetch(page.nextCursor);
			return page;
		};
		this.#first = new AccountResource(name, () => this.#fetch(null));
	}

	// Not $derived: it would freeze when the component that created the feed is destroyed.
	get #page(): FeedPage<T> {
		const first = this.#first.data ?? { items: [], nextCursor: null };
		return this.#loaded?.owner === getCacheUserKey()
			? joinPages(first, this.#loaded.page)
			: first;
	}

	get items() {
		return this.#page.items;
	}

	get hasMore() {
		return this.#page.nextCursor != null;
	}

	get loading() {
		return this.#first.loading;
	}

	get error() {
		return this.#first.error;
	}

	load(options?: { force?: boolean }) {
		if (this.#loaded)
			this.#loaded = { owner: getCacheUserKey(), page: this.#page };
		return this.#first.load(options);
	}

	refresh() {
		return this.load({ force: true });
	}

	loadMore() {
		if (this.#more || !this.hasMore) return this.#more;
		const owner = getCacheUserKey();
		const shown = this.#page;
		this.loadingMore = true;
		this.moreFailed = false;
		this.#more = this.#fetch(shown.nextCursor)
			.then((page) => {
				if (owner !== getCacheUserKey()) return;
				const seen = new Set(shown.items.map((item) => item.id));
				const older = page.items.filter((item) => !seen.has(item.id));
				this.#loaded = {
					owner,
					page: {
						items: [...shown.items, ...older],
						nextCursor: page.nextCursor,
					},
				};
			})
			.catch(() => {
				this.moreFailed = true;
			})
			.finally(() => {
				this.loadingMore = false;
				this.#more = null;
			});
		return this.#more;
	}
}
