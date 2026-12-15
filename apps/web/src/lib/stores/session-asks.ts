import type { Ask } from "@neta-art/cohub";

type Listener = (ask: Ask) => void;
const listeners = new Set<Listener>();

export function announceAsk(ask: Ask) {
	for (const listener of listeners) listener(ask);
}

export function onAskAnnounced(listener: Listener) {
	listeners.add(listener);
	return () => listeners.delete(listener);
}
