import type { UserMetadata, UserMetadataUpdate } from "@neta-art/cohub";
import {
	publishCacheMessage,
	subscribeCacheMessages,
} from "#lib/cache/broadcast.ts";
import { createKeyedSerialQueue } from "#lib/cache/keyed-serial-queue.ts";
import { loadedCacheUserKey } from "#lib/cache/keys.ts";
import { MemoryLru } from "#lib/cache/memory-lru.ts";
import { sdk } from "#lib/sdk.ts";

const memory = new MemoryLru<string, UserMetadata>(64);
const run = createKeyedSerialQueue();
const key = (user: string, namespace: string) =>
	JSON.stringify([user, namespace]);

subscribeCacheMessages((message) => {
	if (message.store !== "user_metadata" || !message.key) return;
	const id = key(message.userKey, message.key);
	memory.delete(id);
	void run(id, () => memory.delete(id));
});

export function peekUserMetadata(namespace: string) {
	const user = loadedCacheUserKey();
	if (!user || user === "guest") return undefined;
	return structuredClone(memory.get(key(user, namespace)));
}

function request(namespace: string, patch?: UserMetadataUpdate) {
	const user = loadedCacheUserKey();
	if (!user || user === "guest" || typeof window === "undefined") {
		throw new Error("Signed-in account required");
	}
	const id = key(user, namespace);
	const checkAccount = () => {
		if (loadedCacheUserKey() !== user) throw new Error("Account changed");
	};
	return run(id, async () => {
		checkAccount();
		const value = await (patch
			? sdk.user.updateMetadata(patch)
			: sdk.user.getMetadata(namespace));
		checkAccount();
		memory.set(id, structuredClone(value));
		if (patch) {
			publishCacheMessage({
				type: "cache-scope-invalidated",
				store: "user_metadata",
				key: namespace,
				userKey: user,
				updatedAt: Date.now(),
			});
		}
		return value;
	});
}

export const refreshUserMetadata = (namespace: string) => request(namespace);
export function updateUserMetadata(patch: UserMetadataUpdate) {
	const snapshot = structuredClone(patch);
	return request(snapshot.namespace, snapshot);
}
