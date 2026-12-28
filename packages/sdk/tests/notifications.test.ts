import assert from "node:assert/strict";
import { test } from "node:test";
import { CohubHttpClient } from "../src/http.js";

test("notification requests preserve legacy calls and scope version guards to a login", async () => {
  const requests: { url: URL; body: Record<string, unknown>; init?: RequestInit }[] = [];
  let session = 1;
  const client = new CohubHttpClient({
    baseUrl: "https://api.example.test",
    getAuthSessionVersion: () => session,
    getAccessToken: () => "user-token",
    fetch: async (url, init) => {
      requests.push({ url: new URL(String(url)), body: JSON.parse(String(init?.body ?? "{}")), init });
      return Response.json({ ok: true, bindingVersion: requests.length, expiresAt: null });
    },
  });
  const api = client.notifications;
  const device = { deviceId: "device-123", transport: "fcm", token: "first" } as const;
  await api.registerPushTarget(device);
  assert.deepEqual(requests.at(-1)?.body, device);
  await api.unregisterPushTarget(device.deviceId);
  assert.equal(requests.at(-1)?.url.search, "");
  const target = { ...device, app: "neta", environment: "production", firebaseProjectId: "netaart-f07b7" } as const;
  const first = await api.registerPushTarget(target);
  const next = await api.registerPushTarget({ ...target, token: "next" });
  assert.equal(requests.at(-1)?.body.expectedBindingVersion, first.bindingVersion);
  session++;
  await api.registerPushTarget(target);
  assert.equal(requests.at(-1)?.body.expectedBindingVersion, undefined);
  session--;
  await api.unregisterPushTarget(device.deviceId);
  assert.equal(requests.at(-1)?.url.searchParams.get("bindingVersion"), String(next.bindingVersion));
  assert.equal(requests.at(-1)?.url.searchParams.get("app"), "neta");
  const fullTarget = { ...target, bindingVersion: next.bindingVersion };
  await api.unregisterPushTarget(device.deviceId, fullTarget);
  assert.equal(requests.at(-1)?.url.searchParams.has("token"), false);
  await client.inbox.list({ app: "neta", unread: true });
  assert.equal(requests.at(-1)?.url.searchParams.get("app"), "neta");
  await client.inbox.summary({ app: "neta" });
  assert.equal(requests.at(-1)?.url.searchParams.get("app"), "neta");
  await client.inbox.markRead({ app: "neta", all: true });
  assert.deepEqual(requests.at(-1)?.body, { app: "neta", all: true });
  await api.preferences({ scopeType: "space", scopeId: "one" });
  assert.equal(requests.at(-1)?.url.searchParams.get("scopeId"), "one");
  const patch = { overrides: { "neta.new": { push: false } } };
  await api.updatePreferences(patch);
  assert.deepEqual(requests.at(-1)?.body, patch);
  await api.send({ idempotencyKey: "key", items: [{
    kind: "neta.new", recipientId: "recipient", groupKey: "group", payload: {},
    delivery: { defaults: { email: false, push: false, inbox: true } },
  }] }, "service-secret");
  const headers = new Headers(requests.at(-1)?.init?.headers);
  assert.equal(headers.get("authorization"), null);
  assert.equal(headers.get("x-notification-secret"), "service-secret");
  assert.equal(requests.at(-1)?.init?.redirect, "error");

  const netaClient = new CohubHttpClient({
    baseUrl: "https://api.example.test",
    notificationApp: "neta",
    getAuthSessionVersion: () => session,
    getAccessToken: () => "user-token",
    fetch: async (url, init) => {
      requests.push({ url: new URL(String(url)), body: JSON.parse(String(init?.body ?? "{}")), init });
      return Response.json({
        ok: true,
        app: "neta",
        environment: "production",
        firebaseProjectId: "netaart-f07b7",
        bindingVersion: requests.length,
        expiresAt: "2027-01-01T00:00:00.000Z",
      });
    },
  });
  const reg1 = await netaClient.notifications.registerPushTarget({ deviceId: "studio-dev-1", transport: "fcm", token: "tok-1", locale: "zh-CN" });
  assert.equal(requests.at(-1)?.body.app, "neta");
  assert.equal(requests.at(-1)?.body.expectedBindingVersion, undefined);
  const reg2 = await netaClient.notifications.registerPushTarget({ deviceId: "studio-dev-1", transport: "fcm", token: "tok-2", locale: "zh-CN" });
  assert.equal(requests.at(-1)?.body.expectedBindingVersion, reg1.bindingVersion);
  assert.equal(requests.at(-1)?.body.firebaseProjectId, "netaart-f07b7");
  await netaClient.notifications.unregisterPushTarget("studio-dev-1");
  assert.equal(requests.at(-1)?.url.searchParams.get("app"), "neta");
  assert.equal(requests.at(-1)?.url.searchParams.get("environment"), "production");
  assert.equal(requests.at(-1)?.url.searchParams.get("firebaseProjectId"), "netaart-f07b7");
  assert.equal(requests.at(-1)?.url.searchParams.get("bindingVersion"), String(reg2.bindingVersion));
  await netaClient.inbox.summary();
  assert.equal(requests.at(-1)?.url.searchParams.get("app"), "neta");
  await netaClient.inbox.list({ unread: true });
  assert.equal(requests.at(-1)?.url.searchParams.get("app"), "neta");
  await netaClient.inbox.markRead({ all: true });
  assert.deepEqual(requests.at(-1)?.body, { all: true, app: "neta" });
});
