export type FeedPage<T> = { items: T[]; nextCursor: string | null };

export function joinPages<T extends { id: string }>(
	newest: FeedPage<T>,
	loaded: FeedPage<T>,
): FeedPage<T> {
	const fresh = new Set(newest.items.map((item) => item.id));
	const older = loaded.items.filter((item) => !fresh.has(item.id));
	if (older.length === loaded.items.length) return newest;
	return {
		items: [...newest.items, ...older],
		nextCursor: loaded.nextCursor,
	};
}
