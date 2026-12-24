import {
	type HostAppUpdate,
	hostAppUpdateSchema,
} from "@cohub/protocol/host-bridge";
import {
	callHost,
	onHostEvent,
	readyHost,
	supportsHostCapability,
} from "#lib/host-bridge.ts";

const SEEN_KEY = "cohub:app-update-seen";

let status = $state<HostAppUpdate | null>(null);
let seen = $state<string | null>(null);
let subscribed: Promise<void> | null = null;

function subscribe(): Promise<void> {
	subscribed ??= (async () => {
		if (!(await readyHost()) || !supportsHostCapability("app.update")) return;
		try {
			seen = localStorage.getItem(SEEN_KEY);
		} catch {
			seen = null;
		}
		onHostEvent((event) => {
			if (event.name !== "app.update.changed") return;
			const parsed = hostAppUpdateSchema.safeParse(event.payload);
			if (parsed.success) status = parsed.data;
		});
		const initial = await callHost("app.update.status");
		status ??= initial;
	})().catch(() => undefined);
	return subscribed;
}

export function readyAppUpdate(): string | null {
	void subscribe();
	return status?.ready ?? null;
}

export function appUpdateUnseen(): boolean {
	const ready = readyAppUpdate();
	return ready !== null && ready !== seen;
}

export function markAppUpdateSeen(): void {
	const ready = status?.ready;
	if (!ready || ready === seen) return;
	seen = ready;
	try {
		localStorage.setItem(SEEN_KEY, ready);
	} catch {}
}
