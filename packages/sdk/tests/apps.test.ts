import assert from "node:assert/strict";
import { test } from "node:test";
import { AppsApi, CohubClient } from "@neta-art/cohub";
import type { HttpTransport } from "../src/transport.js";

test("CohubClient reuses App Action execution identity and context", async () => {
  const previous = process.env.COHUB_EXECUTION_TOKEN;
  const payload = Buffer.from(JSON.stringify({ appId: "app-1" })).toString("base64url");
  process.env.COHUB_EXECUTION_TOKEN = `header.${payload}.signature`;
  try {
    const client = new CohubClient({
      fetch: async (request, init) => {
        assert.equal(String(request), "https://api.cohub.live/api/apps/app-1/commerce/entitlements");
        assert.equal(new Headers(init?.headers).get("authorization"), `Bearer header.${payload}.signature`);
        return new Response(JSON.stringify({ entitlements: [], credits: { available: 0, net: 0 }, businessKey: "business-1" }), {
          headers: { "content-type": "application/json" },
        });
      },
    });

    await client.app.commerce.getEntitlements();
  } finally {
    if (previous === undefined) delete process.env.COHUB_EXECUTION_TOKEN;
    else process.env.COHUB_EXECUTION_TOKEN = previous;
  }
});

test("client.apps and client.works point at the same API instance", () => {
	const client = new CohubClient({ getAccessToken: async () => null });
	assert.equal(client.apps, client.works);
	assert.equal(client.desktop, client.ui);
	assert.equal(client.appCommerce, client.workCommerce);
});

test("apps REST request paths use the canonical /api/apps mount", async () => {
  const requests: string[] = [];
  const bodies: Record<string, unknown> = {};
  const signals: unknown[] = [];
  const transport = {
    request: async (path: string, init?: RequestInit) => {
      const request = `${init?.method ?? "GET"} ${path}`;
      requests.push(request);
      if (init?.body) bodies[request] = JSON.parse(String(init.body));
      if (init?.signal) signals.push(init.signal);
      return {};
    },
  } as unknown as HttpTransport;
  const api = new AppsApi(transport);
  const id = "123e4567-e89b-42d3-a456-426614174000";
  const controller = new AbortController();

  await api.listBySpace("space-1");
  await api.get(id);
  await api.getPublicById(id);
  await api.getBySlug("alice", "studio", "launch", { signal: controller.signal });
  await api.create({ spaceId: "space-1", slug: "launch" });
  await api.update(id, { slug: "launch-2" });
  await api.delete(id);
  await api.listVersions(id);
  await api.publishVersion(id);
  await api.createSession(id);
  await api.getStats(id);
  await api.authorize(id, { scopes: ["file.view"], spaceId: "space-2" });
  await api.listMyGrants(id);
  await api.revokeMyGrant(id, "grant-1");
  await api.runAction(id, "summarize", { text: "Hello" });
  await api.createPromotion(id, { name: "Launch", provider: "generic", parameters: { utm_source: "newsletter" } });
  await api.recordPromotionEvent(id, "promotion-1", { eventKey: "ready", eventId: "event-1" });
  await api.recordPromotionRegistration(id, "promotion-1", { fbp: "fbp-1" });

  assert.deepEqual(requests, [
    "GET /api/apps/space/space-1",
    `GET /api/apps/${id}`,
    `GET /api/apps/${id}/public`,
    "GET /api/apps/by-slug/alice/studio/launch",
    "POST /api/apps",
    `PATCH /api/apps/${id}`,
    `DELETE /api/apps/${id}`,
    `GET /api/apps/${id}/versions`,
    `POST /api/apps/${id}/versions`,
    `POST /api/apps/${id}/session`,
    `GET /api/apps/${id}/stats`,
    `POST /api/apps/${id}/authorize`,
    `GET /api/apps/${id}/grants`,
    `DELETE /api/apps/${id}/grants/grant-1`,
    `POST /api/apps/${id}/actions/summarize/run`,
    `POST /api/apps/${id}/promotions`,
    `POST /api/apps/${id}/promotions/promotion-1/events`,
    `POST /api/apps/${id}/promotions/promotion-1/registration`,
  ]);
  assert.deepEqual(signals, [controller.signal]);
  assert.deepEqual(bodies[`POST /api/apps/${id}/authorize`], { scopes: ["file.view"], spaceId: "space-2" });
  assert.deepEqual(bodies[`POST /api/apps/${id}/actions/summarize/run`], { input: { text: "Hello" } });
});

test("AppsApi.authorize only reports offline access the API confirmed", async () => {
  let offlineScopes: string[] | undefined;
  const transport = {
    request: async () => ({ token: "t", expiresIn: 60, grant: { id: "g", spaceId: "s", scopes: ["file.view"], expiresAt: "", ...(offlineScopes ? { offlineScopes } : {}) } }),
  } as unknown as HttpTransport;
  const api = new AppsApi(transport);
  await assert.rejects(api.authorize("app", { scopes: ["file.view"], spaceId: "s", offline: true }), /Offline access was not granted/);
  assert.equal((await api.authorize("app", { scopes: ["file.view"], spaceId: "s" })).grant.offlineScopes, undefined);
  offlineScopes = ["file.view"];
  assert.equal((await api.authorize("app", { scopes: ["file.view.filtered"], spaceId: "s", offline: true })).grant.id, "g", "implied scopes count");
});
