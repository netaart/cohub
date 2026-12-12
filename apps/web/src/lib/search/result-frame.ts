export type ResultFrame<T> = {
	key: string;
	items: readonly T[];
	provisional?: boolean;
};

export function stabilizeOrder<T>(
	shown: readonly T[],
	next: readonly T[],
	idOf: (item: T) => string,
): T[] {
	const nextById = new Map(next.map((item) => [idOf(item), item]));
	const kept: T[] = [];
	for (const item of shown) {
		const fresh = nextById.get(idOf(item));
		if (fresh === undefined) continue;
		kept.push(fresh);
		nextById.delete(idOf(item));
	}
	return [...kept, ...nextById.values()];
}

export function advanceResultFrame<T>(
	prev: ResultFrame<T> | null,
	key: string,
	next: readonly T[] | null,
	idOf: (item: T) => string,
): ResultFrame<T> | null {
	if (next === null) return prev;
	if (!prev || prev.key !== key || prev.provisional)
		return { key, items: next };
	const items = stabilizeOrder(prev.items, next, idOf);
	const unchanged =
		items.length === prev.items.length &&
		items.every((item, index) => item === prev.items[index]);
	return unchanged ? prev : { key, items };
}

export function pickTypedResults<T>(input: {
	local: readonly T[] | null;
	remote: readonly T[] | null;
	remoteApplicable: boolean;
	fallback: boolean;
	idOf: (item: T) => string;
}): readonly T[] | null {
	const { local, remote } = input;
	if (!input.remoteApplicable) return local;
	if (!input.fallback) return remote;
	if (!local) return remote;
	if (!remote) return local;
	const remoteById = new Map(remote.map((item) => [input.idOf(item), item]));
	const merged = local.map((item) => remoteById.get(input.idOf(item)) ?? item);
	for (const item of merged) remoteById.delete(input.idOf(item));
	return [...merged, ...remoteById.values()];
}
