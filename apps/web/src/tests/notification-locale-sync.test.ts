import assert from "node:assert/strict";
import { test } from "node:test";
import type { SetNotificationLocaleOptions } from "@neta-art/cohub";
import { createNotificationLocaleSync } from "#lib/notifications/locale-sync.ts";

function createFixture() {
	const store = new Map<string, string>();
	const calls: Array<{
		locale: string;
		options?: SetNotificationLocaleOptions;
	}> = [];
	let failNext = false;
	const sync = createNotificationLocaleSync({
		getStorage: () => ({
			getItem: (key) => store.get(key) ?? null,
			setItem: (key, value) => {
				store.set(key, value);
			},
		}),
		setLocale: async (locale, options) => {
			calls.push({ locale, ...(options ? { options } : {}) });
			if (failNext) {
				failNext = false;
				throw new Error("network");
			}
		},
	});
	return {
		store,
		calls,
		sync,
		failOnce: () => {
			failNext = true;
		},
	};
}

test("system sync uses ifUnset, honors legacy localStorage, and never swallows a later explicit choice of the same locale", async () => {
	const { store, calls, sync } = createFixture();
	await sync("u1", "en", { system: true });
	assert.deepEqual(calls, [{ locale: "en", options: { ifUnset: true } }]);
	assert.equal(store.get("cohub:notification-locale:u1"), "en");

	await sync("u1", "en", { system: true });
	assert.equal(calls.length, 1);

	await sync("u1", "en");
	assert.deepEqual(calls, [
		{ locale: "en", options: { ifUnset: true } },
		{ locale: "en" },
	]);
	assert.equal(store.get("cohub:notification-locale:u1"), "explicit:en");

	await sync("u1", "en");
	assert.equal(calls.length, 2);
	await Promise.all([
		sync("u1", "en", { force: true }),
		sync("u1", "en", { system: false }),
	]);
	assert.equal(calls.length, 3);
});

test("failed locale sync does not poison localStorage so the next start retries", async () => {
	const { store, calls, sync, failOnce } = createFixture();
	failOnce();
	await sync("u1", "zh-CN", { system: true });
	assert.equal(store.has("cohub:notification-locale:u1"), false);
	await sync("u1", "zh-CN", { system: true });
	assert.equal(calls.length, 2);
	assert.equal(store.get("cohub:notification-locale:u1"), "zh-CN");
});
