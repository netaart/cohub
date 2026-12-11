import {
	type Connection,
	type ConnectionAuthorization,
	type ConnectionAuthorizationStatus,
	type ConnectorId,
	HttpError,
} from "@neta-art/cohub";

/** A QR sign-in as the Connections list shows it. */
export type ConnectionScan = {
	connector: ConnectorId;
	connection: Connection | null;
	url: string;
	step: "pending" | "consented" | "code_required" | "failed";
	sending: boolean;
	error: string;
};

export type ScanUpdate =
	| {
			state: "pending" | "consented" | "code_required";
			problem?: "code_rejected" | "code_unsent";
	  }
	| { state: "completed"; connection: Connection }
	| { state: "failed"; reason: string };

type ScanApi = {
	getAuthorization(id: string): Promise<ConnectionAuthorizationStatus>;
	submitAuthorizationCode(
		id: string,
		code: string,
	): Promise<ConnectionAuthorizationStatus>;
};

const POLL_PAUSE_MS = 1000;
const MAX_FAILED_POLLS = 3;

const sleep = (ms: number) =>
	new Promise<void>((resolve) => setTimeout(resolve, ms));
const isNotFound = (caught: unknown) =>
	caught instanceof HttpError && caught.status === 404;

/**
 * Follows a QR sign-in until it completes, fails, expires or is stopped. The
 * server holds each poll open, so one request runs at a time, and polling
 * rests while the sign-in waits for a code.
 */
export function followScan(
	api: ScanApi,
	authorization: ConnectionAuthorization,
	onUpdate: (update: ScanUpdate) => void,
	pause: (ms: number) => Promise<void> = sleep,
) {
	const expiresAt = Date.parse(authorization.expiresAt);
	let stopped = false;
	let polling = Promise.resolve();

	function end(update: ScanUpdate) {
		stopped = true;
		onUpdate(update);
	}

	/** Reports where the sign-in stands; true while it should keep polling. */
	function report(status: ConnectionAuthorizationStatus) {
		if (status.state === "completed" && status.connection) {
			end({ state: "completed", connection: status.connection });
			return false;
		}
		if (status.state === "completed" || status.state === "failed") {
			end({ state: "failed", reason: status.error ?? "incomplete" });
			return false;
		}
		onUpdate({ state: status.state });
		return status.state !== "code_required";
	}

	async function poll() {
		let failures = 0;
		while (!stopped) {
			if (Date.now() >= expiresAt)
				return end({ state: "failed", reason: "expired" });
			let status: ConnectionAuthorizationStatus;
			try {
				status = await api.getAuthorization(authorization.id);
			} catch (caught) {
				if (stopped) return;
				if (isNotFound(caught))
					return end({ state: "failed", reason: "expired" });
				failures += 1;
				if (failures >= MAX_FAILED_POLLS)
					return end({ state: "failed", reason: "unreachable" });
				await pause(POLL_PAUSE_MS * failures);
				continue;
			}
			failures = 0;
			if (stopped || !report(status)) return;
			await pause(POLL_PAUSE_MS);
		}
	}

	polling = poll();

	return {
		async submitCode(code: string) {
			await polling;
			if (stopped) return;
			let status: ConnectionAuthorizationStatus;
			try {
				status = await api.submitAuthorizationCode(authorization.id, code);
			} catch (caught) {
				if (stopped) return;
				if (isNotFound(caught))
					return end({ state: "failed", reason: "expired" });
				return onUpdate({ state: "code_required", problem: "code_unsent" });
			}
			if (stopped) return;
			if (status.state === "code_required")
				return onUpdate({ state: "code_required", problem: "code_rejected" });
			if (report(status)) polling = poll();
		},
		stop() {
			stopped = true;
		},
	};
}
