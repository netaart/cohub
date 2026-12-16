type Listener = () => void;

let reachable = true;
const changeListeners = new Set<(reachable: boolean) => void>();
const reconnectListeners = new Set<Listener>();
const failures = new WeakSet<object>();

function notifyReconnect() {
	for (const listener of [...reconnectListeners]) listener();
}

export const reachability = {
	get current() {
		return reachable;
	},
	report(answered: boolean) {
		if (answered === reachable) return;
		reachable = answered;
		for (const listener of [...changeListeners]) listener(answered);
		if (answered) notifyReconnect();
	},
	subscribe(listener: (reachable: boolean) => void): () => void {
		changeListeners.add(listener);
		return () => changeListeners.delete(listener);
	},
	onReconnect(listener: Listener): () => void {
		if (reconnectListeners.size === 0 && typeof window !== "undefined")
			window.addEventListener("online", notifyReconnect);
		reconnectListeners.add(listener);
		return () => {
			reconnectListeners.delete(listener);
			if (reconnectListeners.size === 0 && typeof window !== "undefined")
				window.removeEventListener("online", notifyReconnect);
		};
	},
};

export const isRequestUnanswered = (error: unknown) =>
	typeof error === "object" && error !== null && failures.has(error);

export const createReachabilityFetch =
	(fetcher: typeof fetch): typeof fetch =>
	async (input, init) => {
		try {
			const response = await fetcher(input, init);
			reachability.report(response.status < 502 || response.status > 504);
			return response;
		} catch (error) {
			const timedOut =
				error instanceof DOMException && error.name === "TimeoutError";
			if (timedOut || !init?.signal?.aborted) {
				reachability.report(false);
				if (typeof error === "object" && error !== null) failures.add(error);
			}
			throw error;
		}
	};
