import type {
	EstimateGenerationRequest,
	EstimateGenerationResponse,
} from "@neta-art/cohub";
import { getCacheUserKey } from "#lib/cache/keys.ts";
import { onBillingChange } from "#lib/features/billing/refresh.ts";
import { sdk } from "#lib/sdk.ts";

const DEBOUNCE_MS = 500;
const CACHE_TTL_MS = 2 * 60 * 1000;
const CACHE_MAX_ENTRIES = 50;

const cache = new Map<
	string,
	{ value: EstimateGenerationResponse; at: number }
>();

let billingEpoch = $state(0);
if (typeof window !== "undefined") {
	onBillingChange(() => {
		cache.clear();
		billingEpoch += 1;
	});
}

function remember(key: string, value: EstimateGenerationResponse) {
	const now = Date.now();
	for (const [entry, { at }] of cache) {
		if (now - at >= CACHE_TTL_MS || cache.size >= CACHE_MAX_ENTRIES)
			cache.delete(entry);
	}
	cache.set(key, { value, at: now });
}

export type GenerationEstimate = {
	readonly amountUsd: number | null;
	readonly listAmountUsd: number | null;
	readonly refreshing: boolean;
};

export function createGenerationEstimate(
	request: () => EstimateGenerationRequest | null,
): GenerationEstimate {
	let value = $state<EstimateGenerationResponse | null>(null);
	let refreshing = $state(false);

	$effect(() => {
		const next = request();
		void billingEpoch;
		if (!next) {
			value = null;
			refreshing = false;
			return;
		}
		const key = `${getCacheUserKey()}:${JSON.stringify(next)}`;
		const cached = cache.get(key);
		if (cached && Date.now() - cached.at < CACHE_TTL_MS) {
			value = cached.value;
			refreshing = false;
			return;
		}
		const controller = new AbortController();
		const timer = setTimeout(() => {
			refreshing = true;
			sdk.generations
				.estimate(next, { signal: controller.signal })
				.then(
					(result) => {
						remember(key, result);
						value = result;
					},
					() => {
						if (!controller.signal.aborted) value = null;
					},
				)
				.finally(() => {
					if (!controller.signal.aborted) refreshing = false;
				});
		}, DEBOUNCE_MS);
		return () => {
			clearTimeout(timer);
			controller.abort();
		};
	});

	return {
		get amountUsd() {
			return value?.amountUsd ?? null;
		},
		get listAmountUsd() {
			return value?.listAmountUsd ?? null;
		},
		get refreshing() {
			return refreshing;
		},
	};
}
