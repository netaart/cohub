import type { PushTargetInput } from "@neta-art/cohub";

export function createPushRegistrationSync(deps: {
	getDeviceId: () => string;
	getLocale: () => string;
	isDisabled: () => boolean;
	registerTarget: (target: PushTargetInput) => Promise<unknown>;
	updateTargetLocale: (deviceId: string, locale: string) => Promise<unknown>;
	unregisterTarget: (deviceId: string) => Promise<unknown>;
	unsubscribeLocal: () => Promise<unknown>;
	forgetTimeoutMs: number;
	onRefreshError?: (error: unknown) => void;
}) {
	let queue: Promise<void> = Promise.resolve();
	let registerInFlight: Promise<void> | null = null;
	let registeredLocale: string | null = null;
	let desiredLocale: string | null = null;
	let inFlightLocale: string | null = null;
	let active = false;
	let epoch = 0;

	const enqueue = <T>(fn: () => Promise<T>): Promise<T> => {
		const run = queue.then(fn, fn);
		queue = run.then(
			() => undefined,
			() => undefined,
		);
		return run;
	};

	const resetEpoch = () => {
		queue = Promise.resolve();
		inFlightLocale = null;
		return ++epoch;
	};

	const syncLocale = (locale: string) => {
		desiredLocale = locale;
		if (!active) return;
		if (registeredLocale === locale && inFlightLocale === null) return;
		if (inFlightLocale === locale) return;
		const runEpoch = epoch;
		void enqueue(async () => {
			const nextLocale = desiredLocale;
			if (
				runEpoch !== epoch ||
				!active ||
				deps.isDisabled() ||
				!nextLocale ||
				registeredLocale === nextLocale
			) {
				return;
			}
			inFlightLocale = nextLocale;
			try {
				await deps.updateTargetLocale(deps.getDeviceId(), nextLocale);
				if (runEpoch === epoch && active) {
					registeredLocale = nextLocale;
				}
			} catch (error) {
				deps.onRefreshError?.(error);
			} finally {
				if (runEpoch === epoch && inFlightLocale === nextLocale) {
					inFlightLocale = null;
				}
			}
		});
	};

	return {
		get epoch() {
			return epoch;
		},
		get registeredLocale() {
			return registeredLocale;
		},
		nextEpoch: resetEpoch,
		enqueue,
		async register(
			target: Omit<PushTargetInput, "locale">,
			runEpoch: number,
		): Promise<boolean> {
			if (runEpoch !== epoch) return false;
			const locale = desiredLocale ?? deps.getLocale();
			inFlightLocale = locale;
			const request = deps.registerTarget({ ...target, locale }).then(() => {
				if (runEpoch === epoch) {
					active = true;
					registeredLocale = locale;
				}
			});
			const tracked: Promise<void> = request
				.catch(() => undefined)
				.finally(() => {
					if (runEpoch === epoch && inFlightLocale === locale) {
						inFlightLocale = null;
					}
					if (registerInFlight === tracked) registerInFlight = null;
				});
			registerInFlight = tracked;
			await request;
			if (runEpoch !== epoch) return false;
			if (desiredLocale && desiredLocale !== locale) {
				syncLocale(desiredLocale);
			}
			return true;
		},
		syncLocale,
		async forget() {
			const forgetEpoch = resetEpoch();
			active = false;
			registeredLocale = null;
			const deviceId = deps.getDeviceId();
			const pendingRegister = registerInFlight;
			const unsubscribe = deps.unsubscribeLocal();
			const unregister = deps.unregisterTarget(deviceId);
			const followUp = pendingRegister
				? pendingRegister.then(() =>
						epoch === forgetEpoch ? deps.unregisterTarget(deviceId) : undefined,
					)
				: Promise.resolve();
			const timeout = new Promise<void>((resolve) =>
				setTimeout(resolve, deps.forgetTimeoutMs),
			);
			await Promise.race([
				Promise.allSettled([unsubscribe, unregister, followUp]),
				timeout,
			]);
		},
	};
}
