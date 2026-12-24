import { getCacheUserKey } from "#lib/cache/keys.ts";

export type GiftDraft = {
	id: string;
	productKey: string;
	message: string;
	recipient: string;
	orderId?: string | null;
};

const draftKey = (id: string) => `cohub:gift-draft:${getCacheUserKey()}:${id}`;
const codeKey = (id: string) => `cohub:gift-code:${id}`;

function read<T>(key: string): T | null {
	try {
		const value = sessionStorage.getItem(key);
		return value ? (JSON.parse(value) as T) : null;
	} catch {
		return null;
	}
}

function write(key: string, value: unknown) {
	try {
		if (value === null) sessionStorage.removeItem(key);
		else sessionStorage.setItem(key, JSON.stringify(value));
	} catch {}
}

export const saveGiftDraft = (draft: GiftDraft) =>
	write(draftKey(draft.id), draft);
export const readGiftDraft = (id: string) => read<GiftDraft>(draftKey(id));
export const clearGiftDraft = (id: string) => write(draftKey(id), null);

export const stashClaimCode = (id: string, code: string) =>
	write(codeKey(id), code);
export const takeClaimCode = (id: string) => read<string>(codeKey(id));
export const clearClaimCode = (id: string) => write(codeKey(id), null);
