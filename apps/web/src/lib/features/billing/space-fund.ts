import { getAuthToken } from "#lib/auth.ts";
import { getCacheUserKey } from "#lib/cache/keys.ts";
import { createWebClient } from "#lib/sdk.ts";

export const WALLET_RETURN_PARAMS = [
	"wallet_order",
	"wallet_space",
	"cohub_billing",
	"cohub_billing_product",
	"cohub_billing_purchase",
] as const;

export const FUND_INTENT_PARAM = "cohub_fund";

function requestKey(
	kind: "checkout" | "transfer",
	spaceId: string,
	ref: string,
) {
	return `cohub:wallet-${kind}:${getCacheUserKey()}:${spaceId}:${ref}`;
}

// Pin the wallet calls to the credential verified by /api/me. Another tab can
// change the shared session without updating this tab's auth store.
export function walletCheckoutSession(owner: string, spaceId: string) {
	let verified:
		| { token: string; client: ReturnType<typeof createWebClient> }
		| undefined;
	let lastToken: string | null = null;
	return async (refresh = false) => {
		const token = await getAuthToken(
			refresh ? { forceRefresh: true, rejectedToken: lastToken } : undefined,
		);
		lastToken = token;
		if (!token) return null;
		if (refresh || token !== verified?.token) {
			const client = createWebClient({
				getAccessToken: (options) => (options?.forceRefresh ? null : token),
				onUnauthorized: undefined,
			});
			const me = await client.user.getMe({ skipUnauthorizedHandler: true });
			if (me.uuid !== owner || token !== (await getAuthToken())) return null;
			verified = { token, client };
		}
		return verified.client.space(spaceId).wallet;
	};
}

function readCheckout(key: string) {
	const raw = sessionStorage.getItem(key);
	if (!raw) return null;
	// Older tabs stored the request ID alone.
	if (!raw.startsWith("{")) return { id: raw, returnPath: undefined };
	const { id, returnPath } = JSON.parse(raw);
	if (!id || typeof id !== "string" || typeof returnPath !== "string")
		throw new Error("Invalid wallet checkout");
	return { id, returnPath };
}

export function currentCheckoutId(spaceId: string, ref: string) {
	try {
		return readCheckout(requestKey("checkout", spaceId, ref))?.id;
	} catch {
		return null;
	}
}

export function takeCheckoutRequest(spaceId: string, ref: string) {
	const key = requestKey("checkout", spaceId, ref);
	try {
		const existing = readCheckout(key);
		const id = existing?.id ?? crypto.randomUUID();
		const returnPath = existing?.returnPath ?? currentReturnPath();
		if (!existing?.returnPath)
			sessionStorage.setItem(key, JSON.stringify({ id, returnPath }));
		return { id, returnPath, reused: !!existing };
	} catch {
		// Checkout must survive the cross-document redirect.
		return null;
	}
}

// A rejected redirect may be too long. Keep the ID, but let the next
// attempt capture the corrected path just like an older ID-only entry.
export function resetCheckoutPath(spaceId: string, ref: string, id: string) {
	try {
		if (currentCheckoutId(spaceId, ref) === id)
			sessionStorage.setItem(requestKey("checkout", spaceId, ref), id);
	} catch {}
}

export function takeTransferId(spaceId: string, ref: string) {
	const key = requestKey("transfer", spaceId, ref);
	try {
		const existing = sessionStorage.getItem(key);
		if (existing) return existing;
		const id = crypto.randomUUID();
		sessionStorage.setItem(key, id);
		return id;
	} catch {
		return crypto.randomUUID();
	}
}

export function clearRequestId(
	kind: "checkout" | "transfer",
	spaceId: string,
	ref: string,
) {
	try {
		sessionStorage.removeItem(requestKey(kind, spaceId, ref));
	} catch {}
}

export function clearCheckoutOrder(spaceId: string, orderId: string) {
	const prefix = requestKey("checkout", spaceId, "");
	try {
		for (let index = sessionStorage.length - 1; index >= 0; index--) {
			const key = sessionStorage.key(index);
			if (key?.startsWith(prefix) && readCheckout(key)?.id === orderId)
				sessionStorage.removeItem(key);
		}
	} catch {}
}

export function currentReturnPath() {
	const url = new URL(window.location.href);
	for (const param of [...WALLET_RETURN_PARAMS, FUND_INTENT_PARAM])
		url.searchParams.delete(param);
	return `${url.pathname}${url.search}`;
}

export const fundLink = (spaceId: string) =>
	new URL(`/spaces/${spaceId}/fund`, window.location.origin).toString();
