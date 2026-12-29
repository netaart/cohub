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

test("system sync uses ifUnset, preserves explicit choices, and updates when Follow system is explicitly chosen", async () => {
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

	await sync("u1", "zh-CN", { force: true });
	assert.equal(store.get("cohub:notification-locale:u1"), "explicit:zh-CN");
	await Promise.all([
		sync("u1", "en", { system: true, force: true }),
		sync("u1", "en", { system: true }),
	]);
	assert.deepEqual(calls.slice(3), [{ locale: "zh-CN" }, { locale: "en" }]);
	assert.equal(store.get("cohub:notification-locale:u1"), "en");
});

test("rapid A -> B -> A explicit selections serialize per user and finish on A", async () => {
	const store = new Map<string, string>();
	const pending: Array<{ locale: string; resolve: () => void }> = [];
	const sync = createNotificationLocaleSync({
		getStorage: () => ({
			getItem: (key) => store.get(key) ?? null,
			setItem: (key, value) => {
				store.set(key, value);
			},
		}),
		setLocale: (locale) =>
			new Promise<void>((resolve) => {
				pending.push({ locale, resolve });
			}),
	});

	const first = sync("u1", "en", { force: true });
	assert.equal(pending.length, 1);
	pending[0]?.resolve();
	await first;

	const second = sync("u1", "zh-CN", { force: true });
	const third = sync("u1", "en", { force: true });
	assert.equal(pending.length, 2);
	assert.equal(pending[1]?.locale, "zh-CN");
	pending[1]?.resolve();
	await second;
	assert.equal(pending.length, 3);
	assert.equal(pending[2]?.locale, "en");
	pending[2]?.resolve();
	await third;
	assert.equal(store.get("cohub:notification-locale:u1"), "explicit:en");
});

test("failed locale sync retries and blocked localStorage falls back to in-memory dedup", async () => {
	const { store, calls, sync, failOnce } = createFixture();
	failOnce();
	await sync("u1", "zh-CN", { system: true });
	assert.equal(store.has("cohub:notification-locale:u1"), false);
	await sync("u1", "zh-CN", { system: true });
	assert.equal(calls.length, 2);
	assert.equal(store.get("cohub:notification-locale:u1"), "zh-CN");

	const blockedCalls: Array<{
		locale: string;
		options?: SetNotificationLocaleOptions;
	}> = [];
	const blockedSync = createNotificationLocaleSync({
		getStorage: () => ({
			getItem: () => {
				throw new Error("SecurityError");
			},
			setItem: () => {
				throw new Error("SecurityError");
			},
		}),
		setLocale: async (locale, options) => {
			blockedCalls.push({ locale, ...(options ? { options } : {}) });
		},
	});
	await blockedSync("u1", "en", { system: true });
	await blockedSync("u1", "en", { system: true });
	assert.deepEqual(blockedCalls, [
		{ locale: "en", options: { ifUnset: true } },
	]);

	const quotaCalls: string[] = [];
	let allowWrite = false;
	const quotaStore = new Map<string, string>();
	const quotaSync = createNotificationLocaleSync({
		getStorage: () => ({
			getItem: (key) => quotaStore.get(key) ?? null,
			setItem: (key, value) => {
				if (!allowWrite) throw new Error("QuotaExceededError");
				quotaStore.set(key, value);
			},
		}),
		setLocale: async (locale) => {
			quotaCalls.push(locale);
		},
	});
	await quotaSync("u1", "en", { system: true });
	await quotaSync("u1", "en", { system: true });
	assert.deepEqual(quotaCalls, ["en"]);
	allowWrite = true;
	await quotaSync("u1", "zh-CN", { force: true });
	assert.equal(
		quotaStore.get("cohub:notification-locale:u1"),
		"explicit:zh-CN",
	);
});

test("push registration sync serializes A -> B -> A refreshes, tolerates failed refreshes, and cleans up immediately on sign-out during a stalled refresh", async () => {
	const { createPushRegistrationSync } = await import(
		"#lib/notifications/push-sync.ts"
	);
	let currentLocale = "en";
	let disabled = false;
	const events: string[] = [];
	const pendingUpdates: Array<{
		locale: string;
		resolve: () => void;
		reject: (error: Error) => void;
	}> = [];

	const push = createPushRegistrationSync({
		getDeviceId: () => "device_12345678",
		getLocale: () => currentLocale,
		isDisabled: () => disabled,
		registerTarget: async (target) => {
			events.push(`register:${target.locale}`);
		},
		updateTargetLocale: (_deviceId, locale) =>
			new Promise<void>((resolve, reject) => {
				events.push(`update:start:${locale}`);
				pendingUpdates.push({ locale, resolve, reject });
			}),
		unregisterTarget: async (deviceId) => {
			events.push(`unregister:${deviceId}`);
		},
		unsubscribeLocal: async () => {
			events.push("unsubscribe");
		},
		forgetTimeoutMs: 50,
		onRefreshError: () => {
			events.push("refresh:error");
		},
	});

	await push.enqueue(() =>
		push.register(
			{ deviceId: "device_12345678", transport: "fcm", token: "tok_1" },
			push.epoch,
		),
	);
	assert.equal(push.registeredLocale, "en");

	currentLocale = "zh-CN";
	push.syncLocale("zh-CN");
	await new Promise((r) => setTimeout(r, 0));
	assert.equal(pendingUpdates.length, 1);
	assert.equal(pendingUpdates[0]?.locale, "zh-CN");

	currentLocale = "en";
	push.syncLocale("en");
	pendingUpdates[0]?.resolve();
	await new Promise((r) => setTimeout(r, 0));
	assert.equal(pendingUpdates.length, 2);
	assert.equal(pendingUpdates[1]?.locale, "en");
	pendingUpdates[1]?.resolve();
	await new Promise((r) => setTimeout(r, 0));
	assert.equal(push.registeredLocale, "en");

	currentLocale = "zh-CN";
	push.syncLocale("zh-CN");
	await new Promise((r) => setTimeout(r, 0));
	pendingUpdates[2]?.reject(new Error("offline"));
	await new Promise((r) => setTimeout(r, 0));
	assert.equal(push.registeredLocale, "en");
	assert.equal(events.includes("refresh:error"), true);

	push.syncLocale("zh-CN");
	await new Promise((r) => setTimeout(r, 0));
	assert.equal(pendingUpdates.length, 4);
	events.length = 0;
	disabled = true;
	await push.forget();
	assert.deepEqual(events, ["unsubscribe", "unregister:device_12345678"]);

	disabled = false;
	currentLocale = "en";
	let resolveInitialRegister!: () => void;
	const push2Events: string[] = [];
	const push2Updates: Array<{ locale: string; resolve: () => void }> = [];
	const push2 = createPushRegistrationSync({
		getDeviceId: () => "device_12345678",
		getLocale: () => currentLocale,
		isDisabled: () => disabled,
		registerTarget: (target) =>
			new Promise<void>((resolve) => {
				push2Events.push(`register:${target.locale}`);
				resolveInitialRegister = resolve;
			}),
		updateTargetLocale: (_deviceId, locale) =>
			new Promise<void>((resolve) => {
				push2Events.push(`update:${locale}`);
				push2Updates.push({ locale, resolve });
			}),
		unregisterTarget: async () => {},
		unsubscribeLocal: async () => {},
		forgetTimeoutMs: 50,
	});

	const registering = push2.enqueue(() =>
		push2.register(
			{ deviceId: "device_12345678", transport: "fcm", token: "tok_1" },
			push2.epoch,
		),
	);
	await new Promise((r) => setTimeout(r, 0));
	currentLocale = "zh-CN";
	push2.syncLocale("zh-CN");
	resolveInitialRegister();
	await registering;
	await new Promise((r) => setTimeout(r, 0));
	assert.deepEqual(push2Events, ["register:en", "update:zh-CN"]);
	push2Updates[0]?.resolve();
	await new Promise((r) => setTimeout(r, 0));
	assert.equal(push2.registeredLocale, "zh-CN");

	disabled = false;
	const reEnableEpoch = push.nextEpoch();
	await push.enqueue(() =>
		push.register(
			{ deviceId: "device_12345678", transport: "fcm", token: "tok_1" },
			reEnableEpoch,
		),
	);
	assert.equal(push.registeredLocale, "zh-CN");
	pendingUpdates[3]?.resolve();
	await new Promise((r) => setTimeout(r, 0));
	assert.equal(push.registeredLocale, "zh-CN");
});
