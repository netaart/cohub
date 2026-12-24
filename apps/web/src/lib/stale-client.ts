const DYNAMIC_IMPORT_FAILURE =
	/(?:failed to fetch dynamically imported module|error loading dynamically imported module|importing a module script failed|unable to preload css)/i;

const LEFT_BUILD_KEY = "cohub:stale-client-left";

export function isFailedDynamicImport(error: unknown): boolean {
	const message = error instanceof Error ? error.message : String(error ?? "");
	return DYNAMIC_IMPORT_FAILURE.test(message);
}

let detected = false;

export const staleClient = {
	get detected() {
		return detected;
	},
	mark() {
		detected = true;
	},
};

type LeaveEnv = {
	storage: () => Pick<Storage, "getItem" | "setItem"> | undefined;
	assign: (href: string) => void;
};

const browserEnv: LeaveEnv = {
	storage: () => globalThis.sessionStorage,
	assign: (href) =>
		href === globalThis.location.href
			? globalThis.location.replace(href)
			: globalThis.location.assign(href),
};

const unsavedChecks = new Set<() => boolean>();

export function trackUnsavedWork(unsaved: () => boolean): () => void {
	unsavedChecks.add(unsaved);
	return () => unsavedChecks.delete(unsaved);
}

export function hasUnsavedWork(): boolean {
	for (const unsaved of unsavedChecks) if (unsaved()) return true;
	return false;
}

/** At most once per build, so a stale page served again cannot loop. */
export function leaveStaleClient(
	build: string,
	href: string,
	env: LeaveEnv = browserEnv,
): boolean {
	if (hasUnsavedWork()) return false;
	try {
		const storage = env.storage();
		if (storage?.getItem(LEFT_BUILD_KEY) === build) return false;
		storage?.setItem(LEFT_BUILD_KEY, build);
	} catch {}
	env.assign(href);
	return true;
}
