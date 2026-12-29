import type { SetNotificationLocaleOptions } from "@neta-art/cohub";

export type NotificationLocaleSyncOptions = {
	/** True when `locale` comes from OS/browser detection rather than an explicit user choice. */
	system?: boolean;
	/** Bypass localStorage deduplication on an explicit user selection. */
	force?: boolean;
};

type StorageLike = Pick<Storage, "getItem" | "setItem">;

type PendingWrite = {
	locale: string;
	ifUnset: boolean;
	token: string;
	force: boolean;
};

type UserQueue = {
	current: (PendingWrite & { promise: Promise<void> }) | null;
	next: (PendingWrite & { promise: Promise<void>; resolve: () => void }) | null;
};

export function createNotificationLocaleSync(deps: {
	setLocale: (
		locale: string,
		options?: SetNotificationLocaleOptions,
	) => Promise<unknown>;
	getStorage?: () => StorageLike | null;
}) {
	const queues = new Map<string, UserQueue>();
	const memory = new Map<string, string>();
	const storageOf = () =>
		deps.getStorage
			? deps.getStorage()
			: typeof localStorage === "undefined"
				? null
				: localStorage;

	const readStored = (key: string): string | null => {
		if (memory.has(key)) return memory.get(key) ?? null;
		try {
			return storageOf()?.getItem(key) ?? null;
		} catch {
			return null;
		}
	};

	const writeStored = (key: string, value: string) => {
		try {
			const storage = storageOf();
			if (storage) {
				storage.setItem(key, value);
				memory.delete(key);
				return;
			}
		} catch {}
		memory.set(key, value);
	};

	const shouldSkip = (key: string, item: PendingWrite): boolean => {
		if (item.force) return false;
		const stored = readStored(key);
		return (
			stored === item.token ||
			(item.ifUnset && stored === `explicit:${item.locale}`)
		);
	};

	const startCurrent = (
		userUuid: string,
		key: string,
		queue: UserQueue,
		item: PendingWrite,
	): Promise<void> => {
		const promise = deps
			.setLocale(item.locale, item.ifUnset ? { ifUnset: true } : undefined)
			.then(() => {
				writeStored(key, item.token);
			})
			.catch(() => undefined)
			.finally(() => {
				queue.current = null;
				const next = queue.next;
				queue.next = null;
				if (!next) {
					queues.delete(userUuid);
					return;
				}
				if (shouldSkip(key, next)) {
					queues.delete(userUuid);
					next.resolve();
					return;
				}
				void startCurrent(userUuid, key, queue, next).finally(next.resolve);
			});
		queue.current = { ...item, promise };
		return promise;
	};

	return function sync(
		userUuid: string | null | undefined,
		locale: string,
		options: NotificationLocaleSyncOptions = {},
	): Promise<void> {
		if (!userUuid || !locale) return Promise.resolve();
		const key = `cohub:notification-locale:${userUuid}`;
		const system = options.system === true;
		const force = options.force === true;
		const item: PendingWrite = {
			locale,
			ifUnset: system && !force,
			token: system ? locale : `explicit:${locale}`,
			force,
		};

		let queue = queues.get(userUuid);
		if (!queue?.current) {
			if (shouldSkip(key, item)) return Promise.resolve();
			queue ??= { current: null, next: null };
			queues.set(userUuid, queue);
			return startCurrent(userUuid, key, queue, item);
		}

		const tail = queue.next ?? queue.current;
		if (
			tail.locale === item.locale &&
			tail.token === item.token &&
			(!tail.ifUnset || item.ifUnset)
		) {
			return tail.promise;
		}

		if (queue.next) {
			queue.next.locale = item.locale;
			queue.next.ifUnset = item.ifUnset;
			queue.next.token = item.token;
			queue.next.force = item.force;
			return queue.next.promise;
		}

		let resolve!: () => void;
		const promise = new Promise<void>((r) => {
			resolve = r;
		});
		queue.next = { ...item, promise, resolve };
		return promise;
	};
}
