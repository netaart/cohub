import { sdk } from "#lib/sdk.ts";
import { reachability } from "#lib/sync/reachability.ts";
import { syncStatus } from "#lib/sync/sync-status.svelte.ts";

export type SpaceConnectionState =
	| "idle"
	| "connecting"
	| "reconnecting"
	| "open"
	| "closed"
	| "error";

type ConnectionSnapshot = {
	state: SpaceConnectionState;
	connectionId?: string | null;
	recoverable?: boolean;
	willReconnect?: boolean;
};

export function createSpaceRealtimeController(options: {
	onTransportOpen: () => void;
	onConnectionOpened: () => void;
	onConnectionRecovered: () => void;
	onHidden: () => void;
	onVisible: () => void;
	onReconnect: () => void;
	onStatusVisibilityChanged: () => void;
}) {
	let connectionState = $state<SpaceConnectionState>("idle");
	let canRecover = $state(false);
	let pageVisible = $state(true);
	let lastConnectionState: SpaceConnectionState = "idle";
	let hasOpenedOnce = false;
	let disposeConnection: (() => void) | null = null;
	let disposeReconnect: (() => void) | null = null;
	let started = false;

	function markRecovered() {
		canRecover = false;
	}

	function handleConnection(snapshot: ConnectionSnapshot) {
		const previousState = lastConnectionState;
		lastConnectionState = snapshot.state;
		if (snapshot.state === "open") {
			options.onTransportOpen();
			connectionState = "open";
			canRecover = false;
			options.onConnectionOpened();
			const recoveredFromDisconnect =
				hasOpenedOnce &&
				(previousState === "reconnecting" ||
					previousState === "closed" ||
					previousState === "error");
			hasOpenedOnce = true;
			if (recoveredFromDisconnect) options.onConnectionRecovered();
			return;
		}
		if (snapshot.state === "connecting") {
			connectionState = "connecting";
			canRecover = false;
			return;
		}
		if (snapshot.state === "reconnecting") {
			connectionState = "reconnecting";
			canRecover = true;
			return;
		}
		if (snapshot.state === "error") {
			connectionState = "error";
			canRecover = snapshot.recoverable ?? false;
			return;
		}
		if (snapshot.state === "closed") {
			connectionState = "closed";
			canRecover = snapshot.willReconnect ?? false;
		}
	}

	function handleVisibility() {
		pageVisible = !document.hidden;
		if (pageVisible) {
			options.onVisible();
		} else {
			options.onHidden();
		}
		options.onStatusVisibilityChanged();
	}

	function start() {
		if (started || typeof window === "undefined") return;
		started = true;
		pageVisible = !document.hidden;
		disposeConnection = sdk.onConnection((snapshot) => {
			handleConnection(snapshot as ConnectionSnapshot);
		});
		window.addEventListener("visibilitychange", handleVisibility);
		disposeReconnect = reachability.onReconnect(options.onReconnect);
	}

	function dispose() {
		if (!started || typeof window === "undefined") return;
		started = false;
		disposeConnection?.();
		disposeConnection = null;
		window.removeEventListener("visibilitychange", handleVisibility);
		disposeReconnect?.();
		disposeReconnect = null;
	}

	function resetRecoveredConnection() {
		lastConnectionState = "idle";
		hasOpenedOnce = false;
	}

	return {
		get connectionState() {
			return connectionState;
		},
		get canRecover() {
			return canRecover;
		},
		get pageVisible() {
			return pageVisible;
		},
		get pageOnline() {
			return !syncStatus.offline;
		},
		markRecovered,
		resetRecoveredConnection,
		start,
		dispose,
	};
}
