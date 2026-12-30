import assert from "node:assert/strict";
import { test } from "node:test";
import { Hono } from "hono";
import { getCookie } from "hono/cookie";
import { config } from "../config.js";
import {
  createPreviewSessionToken,
  hasPreviewSessionPermission,
  PREVIEW_SESSION_TTL_SECONDS,
  verifyPreviewSessionToken,
} from "../preview-sessions.js";
import { createPreviewRouter } from "./preview-router.js";

function createTestApp(previewHostnames: readonly string[] = ["preview.test"]) {
  const app = new Hono();
  app.route("/", createPreviewRouter({
    getPreviewSessionPrincipal: (c) => verifyPreviewSessionToken(getCookie(c, "__preview_session") ?? ""),
    hasPreviewSessionPermission,
    previewHostnames: () => previewHostnames,
    previewSessionTtlSeconds: PREVIEW_SESSION_TTL_SECONDS,
    requireValidId: (value) => Boolean(value),
    resolveSpaceFileDownload: async () => ({
      kind: "local", name: "index.html", size: 2, mimeType: "text/html", open: () => new Blob(["ok"]).stream(),
    }),
    spaceFsJsonError: () => ({
      status: 500,
      body: { code: "FILE_ERROR", message: "file error" },
    }),
    streamSpaceFile: async () => {
      throw new Error("unexpected file access");
    },
    verifyPreviewSessionToken,
  }));
  app.get("/internal/ping", (c) => c.json({ ok: true }));
  app.notFound((c) => c.json({ message: "not found" }, 404));
  return app;
}

test("preview routes remain preview-host only and never intercept later routes", async () => {
  const app = createTestApp();
  const ping = await app.request("/internal/ping", {
    headers: { host: "api-dev.cohub.run" },
  });
  assert.equal(ping.status, 200);
  assert.deepEqual(await ping.json(), { ok: true });

  const response = await app.request("/__session", {
    headers: { host: "api-dev.cohub.run" },
  });
  assert.equal(response.status, 404);
  assert.deepEqual(await response.json(), { message: "not found" });
});

test("all configured preview hostnames are accepted", async () => {
  const app = createTestApp(["preview.cohub.live", "preview.cohub.run"]);

  for (const host of ["preview.cohub.live", "preview.cohub.run"]) {
    const response = await app.request("/__session", { headers: { host } });
    assert.equal(response.status, 401);
  }
});

test("direct preview query tokens stay bound to their space", async () => {
  const previousKey = config.appEncryptionKey;
  config.appEncryptionKey = "preview-route-test-key";
  try {
    const app = createTestApp();
    const token = createPreviewSessionToken({
      userUuid: "10000000-0000-4000-8000-000000000001",
      spaceId: "20000000-0000-4000-8000-000000000002",
    });
    const response = await app.request(
      `/s/30000000-0000-4000-8000-000000000003/index.html?token=${encodeURIComponent(token)}`,
      { headers: { host: "preview.test" } },
    );

    assert.equal(response.status, 403);
    assert.deepEqual(await response.json(), { message: "forbidden" });
  } finally {
    config.appEncryptionKey = previousKey;
  }
});

test("preview renewal keeps the same clean file URL usable after the original session expires", async (t) => {
  const previousKey = config.appEncryptionKey;
  config.appEncryptionKey = "preview-route-test-key";
  t.after(() => { config.appEncryptionKey = previousKey; });
  t.mock.timers.enable({ apis: ["Date"], now: Date.now() });
  const app = createTestApp();
  const spaceId = "20000000-0000-4000-8000-000000000002";
  const input = { userUuid: "10000000-0000-4000-8000-000000000001", spaceId };
  const renew = (token: string, host = "preview.test") => app.request("/__session", {
    method: "POST", headers: { host, authorization: `Bearer ${token}` },
  });
  const token = createPreviewSessionToken({ ...input, ttlSeconds: 120 });
  assert.equal((await renew(token, "api.test")).status, 404);
  assert.equal((await renew(createPreviewSessionToken({ ...input, ttlSeconds: -1 }))).status, 401);
  assert.equal((await renew(createPreviewSessionToken({ ...input, scopes: [] }))).status, 403);

  t.mock.timers.tick(10_000);
  const response = await renew(token);
  assert.equal(response.status, 204);
  assert.equal(response.headers.get("location"), null);
  const cookie = response.headers.get("set-cookie") ?? "";
  assert.ok(cookie.startsWith(`__preview_session=${token};`));
  assert.ok(cookie.includes("Path=/s/;"));
  assert.match(cookie, /Max-Age=110;/);
  assert.match(cookie, /HttpOnly/);
  assert.match(cookie, /Secure/);
  assert.match(cookie, /SameSite=None/);
  assert.match(cookie, /Partitioned/);

  const path = `/s/${spaceId}/index.html`;
  const read = (session: string) => app.request(path, {
    headers: { host: "preview.test", cookie: session.split(";")[0] ?? "" },
  });
  assert.equal((await read(cookie)).status, 200);
  const other = await renew(createPreviewSessionToken({ ...input, spaceId: "30000000-0000-4000-8000-000000000003" }));
  const otherCookie = other.headers.get("set-cookie") ?? "";
  assert.ok(otherCookie.includes("Path=/s/;"));
  assert.equal((await read(otherCookie)).status, 403);
  t.mock.timers.tick(100_000);
  const renewed = await renew(createPreviewSessionToken(input));
  t.mock.timers.tick(11_000);
  assert.equal((await read(cookie)).status, 401);
  assert.equal(await (await read(renewed.headers.get("set-cookie") ?? "")).text(), "ok");
});

test("legacy preview session ingress still redirects to a clean file URL", async () => {
  const previousKey = config.appEncryptionKey;
  config.appEncryptionKey = "preview-route-test-key";
  try {
    const app = createTestApp();
    const spaceId = "20000000-0000-4000-8000-000000000002";
    const token = createPreviewSessionToken({
      userUuid: "10000000-0000-4000-8000-000000000001",
      spaceId,
    });
    const response = await app.request(
      `/__session?token=${encodeURIComponent(token)}&next=${encodeURIComponent(`/s/${spaceId}/index.html`)}`,
      { headers: { host: "preview.test" }, redirect: "manual" },
    );

    assert.equal(response.status, 302);
    assert.equal(response.headers.get("location"), `/s/${spaceId}/index.html`);
    assert.match(response.headers.get("set-cookie") ?? "", /__preview_session=/);
  } finally {
    config.appEncryptionKey = previousKey;
  }
});
