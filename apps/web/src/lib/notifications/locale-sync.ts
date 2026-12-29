import type { SetNotificationLocaleOptions } from "@neta-art/cohub";

export type NotificationLocaleSyncOptions = {
	/** True when `locale` comes from OS/browser detection rather than an explicit user choice. */
	system?: boolean;
	/** Bypass localStorage deduplication on an explicit user selection. */
	force?: boolean;
};

type StorageLike = Pick<Storage, "getItem" | "setItem">;

export function createNotificationLocaleSync(deps: {
	setLocale: (
		locale: string,
		options?: SetNotificationLocaleOptions,
	) => Promise<unknown>;
	getStorage?: () => StorageLike | null;
}) {
	const inflight = new Map<string, Promise<void>>();
	const storageOf = () =>
		deps.getStorage
			? deps.getStorage()
			: typeof localStorage === "undefined"
				? null
				: localStorage;

	return function sync(
		userUuid: string | null | undefined,
		locale: string,
		options: NotificationLocaleSyncOptions = {},
	): Promise<void> {
		if (!userUuid || !locale) return Promise.resolve();
		const key = `cohub:notification-locale:${userUuid}`;
		const system = options.system === true;
		const explicitToken = `explicit:${locale}`;
		const token = system ? locale : explicitToken;

		if (!options.force) {
			try {
				const storage = storageOf();
				if (!storage) return Promise.resolve();
				const stored = storage.getItem(key);
				if (stored === token || (system && stored === explicitToken)) {
					return Promise.resolve();
				}
			} catch {
				return Promise.resolve();
			}
		}

		const inflightKey = `${userUuid}:${token}`;
		const existing = inflight.get(inflightKey);
		if (existing) return existing;

		const task = deps
			.setLocale(locale, system ? { ifUnset: true } : undefined)
			.then(() => {
				try {
					storageOf()?.setItem(key, token);
				} catch {}
			})
			.catch(() => undefined)
			.finally(() => {
				if (inflight.get(inflightKey) === task) inflight.delete(inflightKey);
			});
		inflight.set(inflightKey, task);
		return task;
	};
}
