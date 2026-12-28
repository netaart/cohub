import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import { after, mock, test } from "node:test";
import { drizzle } from "drizzle-orm/pglite";
import { createExecutionGrantService } from "@cohub/core/security";
import { Hono } from "hono";
import { createTestDatabase } from "../../../scripts/test/database.mjs";

process.env.LOG_LEVEL = "silent";
process.env.APP_ENCRYPTION_KEY = "test-app-key";
process.env.PUBLIC_API_ORIGIN = "https://api.test";
process.env.ENV = "dev";
process.env.WEB_ORIGIN = "https://web.test";
process.env.CONNECTION_RETURN_ORIGINS = "https://partner.test, https://*.preview-dev.example.com";
process.env.GOOGLE_CONNECTOR_CLIENT_ID = "google-client";
process.env.GOOGLE_CONNECTOR_CLIENT_SECRET = "google-secret";
process.env.DISCORD_CLIENT_ID = "client";
process.env.DISCORD_CLIENT_SECRET = "secret";
process.env.GITHUB_APP_CLIENT_ID = "app-client";
process.env.GITHUB_APP_CLIENT_SECRET = "app-secret";
process.env.GITHUB_APP_SLUG = "cohub-test";
process.env.GITHUB_APP_WEBHOOK_SECRET = "github-signing";
process.env.SLACK_CLIENT_ID = "slack-client";
process.env.SLACK_CLIENT_SECRET = "slack-secret";
process.env.SLACK_SIGNING_SECRET = "slack-signing";

const client = await createTestDatabase();
after(() => client.close());

const store = new Map<string, string>();
const routing = new Map<string, string>();
const streams = new Map<string, Array<Record<string, string>>>();
const redis = {
  smembers: async () => [] as string[],
  sadd: async () => 1,
  expire: async () => 1,
  pipeline: () => ({ hgetall() {}, exec: async () => [] }),
  hget: async (key: string, field: string) => (key === "gateway:listener_routing" ? routing.get(field) ?? null : null),
  eval: async (_script: string, _n: number, _route: string, seen: string, id: string, prefix: string, suffix: string, payload: string) => {
    const owner = routing.get(id);
    if (store.has(seen)) return 0;
    if (!owner) return -1;
    store.set(seen, "1");
    await redis.xadd(prefix + owner + suffix, "*", "payload", payload);
    return 1;
  },
  xadd: async (key: string, ...args: string[]) => {
    const fields = args.slice(args.indexOf("*") + 1);
    streams.set(key, [...(streams.get(key) ?? []), Object.fromEntries(fields.flatMap((value, index) => index % 2 ? [] : [[value, fields[index + 1] as string]]))]);
    return "1-0";
  },
  get: async (key: string) => store.get(key) ?? null,
  del: async (key: string) => (store.delete(key) ? 1 : 0),
  set: async (key: string, value: string, ...args: unknown[]) => {
    if (args.includes("NX") && store.has(key)) return null;
    if (args.includes("XX") && !store.has(key)) return null;
    store.set(key, value);
    return "OK";
  },
  multi() {
    const queued: Array<() => Promise<unknown>> = [];
    const pipeline = {
      set: (...args: Parameters<typeof redis.set>) => {
        queued.push(() => redis.set(...args));
        return pipeline;
      },
      exec: async () => {
        const results: Array<[null, unknown]> = [];
        for (const run of queued) results.push([null, await run()]);
        return results;
      },
    };
    return pipeline;
  },
};
const published: Array<{ type: string; rooms: string[]; payload: { connections: unknown[] } }> = [];
mock.module("../src/db/index.js", { namedExports: { db: drizzle(client) } });
mock.module("../src/redis.js", { namedExports: { redisCommandClient: redis, redisBestEffortCommandClient: redis } });
mock.module("../src/channel-listeners.js", { namedExports: { syncListeners: async () => ({ total: 0, bound: 0, skipped: 0, failed: 0 }) } });
mock.module("../src/channels.js", { namedExports: { dispatchRealtimeEvent: async (event: (typeof published)[number]) => { published.push(event); } } });

const DISCORD_USER = { id: "300000000000000001", username: "carol", global_name: "Carol", avatar: null };
const google = { grants: 0, refreshes: 0, account: "google-1" };
const googleDocs = "https://www.googleapis.com/auth/documents";
let githubUserId = 4;
const APP_ID = "cli_a1b2c3d4e5f6a7b8";
const APP_SECRET = "s3cretS3cretS3cretS3cretS3cret00";
const FEISHU_SCOPES = "offline_access im:message im:message.send_as_user docx:document:readonly wiki:node:read bitable:app:readonly";
const feishu = { tenantTokens: 0, userRefreshes: 0, revoked: new Set<string>(), refreshExpired: false, tenantOutage: false, send: null as { status: number; body: Record<string, unknown> } | null };
const feishuCalls: Array<{ path: string; query: URLSearchParams; body: Record<string, unknown> | null; auth: string | null }> = [];

const discordGrants: URLSearchParams[] = [];
const BOT_TOKEN = "MTIzNDU2Nzg5MDEyMzQ1Njc4.GabcDE.abcdefghijklmnopqrstuvwxyz0123456789ab";
const QQ_SECRET = "qqSecretQqSecret0123";
const wechat = { scans: [] as Array<Record<string, string>>, calls: [] as string[] };

globalThis.fetch = (async (input: string | URL, init?: RequestInit) => {
  const url = new URL(String(input));
  const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
  const authorization = new Headers(init?.headers).get("authorization");
  if (url.hostname === "oauth2.googleapis.com" && url.pathname === "/token") {
    const form = init?.body as URLSearchParams;
    assert.equal(form.get("client_id"), "google-client");
    assert.equal(form.get("client_secret"), "google-secret");
    if (form.get("grant_type") === "refresh_token") {
      assert.equal(form.get("refresh_token"), "google-refresh");
      google.refreshes++;
      return json({ access_token: "renewed", expires_in: 3600, scope: `openid email profile ${googleDocs} https://www.googleapis.com/auth/gmail.send` });
    }
    assert.ok(form.get("code_verifier"));
    google.grants++;
    return json({ access_token: "access", expires_in: 3600, refresh_token: google.grants === 1 ? "google-refresh" : undefined,
      scope: `openid email profile ${googleDocs} https://www.googleapis.com/auth/gmail.send` });
  }
  if (url.pathname === "/oauth2/v3/userinfo") return json({ sub: google.account, email: "test@example.com" });
  if (url.hostname === "docs.googleapis.com" && url.pathname === "/v1/documents") return json({ documentId: "doc1" });
  if (url.hostname.endsWith("weixin.qq.com")) {
    wechat.calls.push(`${url.hostname}${url.pathname}${url.search}`);
    if (url.pathname === "/ilink/bot/get_bot_qrcode") return json({ qrcode: "qr-1", qrcode_img_content: "https://liteapp.weixin.qq.com/q/qr-1" });
    return json(wechat.scans.shift() ?? { status: "wait" });
  }
  if (url.hostname === "bots.qq.com") {
    const body = JSON.parse(init?.body as string) as { clientSecret: string };
    return body.clientSecret === QQ_SECRET ? json({ access_token: "qq-access", expires_in: "7200" }) : json({ code: 100016, message: "invalid appid or secret" });
  }
  if (url.hostname === "api.sgroup.qq.com") return json({ id: "qq-bot", username: "Cohub QQ", avatar: "https://img.test/qq.png" });
  if (authorization?.startsWith("Bot ") && authorization !== `Bot ${BOT_TOKEN}`) return json({ message: "401: Unauthorized" }, 401);
  if (url.hostname === "open.feishu.cn") {
    const body = typeof init?.body === "string" ? JSON.parse(init.body) as Record<string, unknown> : null;
    const auth = new Headers(init?.headers).get("authorization");
    feishuCalls.push({ path: url.pathname.replace("/open-apis", ""), query: url.searchParams, body, auth });
    const ok = (extra: Record<string, unknown>) => json({ code: 0, msg: "success", ...extra });
    if (auth && feishu.revoked.has(auth.slice("Bearer ".length))) return json({ code: 99991663, msg: "Invalid access token for authorization" });
    switch (url.pathname.replace("/open-apis", "")) {
      case "/auth/v3/tenant_access_token/internal":
        if (feishu.tenantOutage) return json({ code: 1663999, msg: "internal error" });
        if (body?.app_id !== APP_ID || body?.app_secret !== APP_SECRET) return json({ code: 10014, msg: "app secret invalid" });
        return ok({ tenant_access_token: `t-${++feishu.tenantTokens}`, expire: 7200 });
      case "/bot/v3/info":
        return ok({ bot: { app_name: "Cohub Bot", avatar_url: "https://img.test/bot.png", open_id: "ou_bot" } });
      case "/im/v1/messages":
      case "/im/v1/messages/om_1/reply":
        if (feishu.send) return new Response(JSON.stringify(feishu.send.body), { status: feishu.send.status, headers: { "x-tt-logid": "log-header" } });
        return ok({ data: { message_id: "om_1", chat_id: "oc_1", create_time: "1700000000000" } });
      case "/im/v1/files": {
        const form = init?.body as FormData;
        const file = form.get("file") as File;
        const recorded = feishuCalls.at(-1);
        if (recorded) recorded.body = { file_type: form.get("file_type"), file_name: form.get("file_name"), size: file.size };
        return ok({ data: { file_key: "file_v3_up" } });
      }
      case "/im/v1/images":
        return ok({ data: { image_key: "img_v3_up" } });
      case "/im/v1/messages/om_1/resources/file_v3_up":
        return new Response("report bytes", { headers: { "content-type": "application/pdf", "content-disposition": "attachment; filename=\"q3 report.pdf\"" } });
      case "/authen/v2/oauth/token":
        if (body?.client_id !== APP_ID || body?.client_secret !== APP_SECRET) return json({ code: 20002, error: "invalid_client", error_description: "client secret invalid" }, 400);
        if (body.grant_type === "authorization_code") {
          return ok({ access_token: "u-access-1", refresh_token: "u-refresh-1", expires_in: 7200, refresh_token_expires_in: 604800, scope: FEISHU_SCOPES, token_type: "Bearer" });
        }
        if (feishu.refreshExpired) return json({ code: 20037, error: "invalid_grant", error_description: "The refresh token passed has expired" }, 400);
        feishu.userRefreshes += 1;
        return ok({ access_token: `u-access-${feishu.userRefreshes + 1}`, refresh_token: `u-refresh-${feishu.userRefreshes + 1}`, expires_in: 7200, refresh_token_expires_in: 604800, scope: FEISHU_SCOPES, token_type: "Bearer" });
      case "/authen/v1/user_info":
        return ok({ data: { name: "Dana", open_id: "ou_dana", union_id: "on_dana", avatar_url: "https://img.test/dana.png" } });
      case "/mail/v1/user_mailboxes/me/accessible_mailboxes":
        return ok({ data: { accessible_mailboxes: [{ email_address: "support@example.com", email_type: "public" }, { email_address: "private@example.com", email_type: "user" }] } });
      case "/mail/v1/user_mailboxes/support%40example.com/event/subscription":
        return ok({ data: { event_types: [] } });
      case "/mail/v1/user_mailboxes/support%40example.com/event/subscribe":
        return ok({});
      case "/mail/v1/user_mailboxes/support%40example.com/messages/m1":
        return ok({ data: { message: { message_id: "m1", body_plain_text: Buffer.from("Hello").toString("base64url") } } });
      case "/wiki/v2/spaces/get_node":
        return ok({ data: { node: { obj_token: "doxcnPlan", obj_type: "docx", title: "Plan" } } });
      case "/docx/v1/documents/doxcnPlan":
        return ok({ data: { document: { document_id: "doxcnPlan", title: "Plan", revision_id: 3 } } });
      case "/docx/v1/documents/doxcnPlan/raw_content":
        return ok({ data: { content: "Ship it" } });
    }
    return json({ code: 1254000, msg: "not found" }, 404);
  }
  if (url.hostname === "github.com" && url.pathname === "/login/oauth/access_token") {
    const params = JSON.parse(String(init?.body));
    assert.equal(params.client_id, "app-client");
    return json({ access_token: "ghu-example", refresh_token: "refresh-example", expires_in: 28800, refresh_token_expires_in: 15897600 });
  }
  if (url.hostname === "api.github.com") {
    assert.equal(authorization, "Bearer ghu-example");
    const account = { id: 45, login: "Acme", avatar_url: "https://img.test/acme.png" };
    if (url.pathname === "/user") return json({ login: "carol", id: githubUserId });
    if (url.pathname === "/user/installations") {
      const html_url = "https://github.com/organizations/Acme/settings/installations/123";
      return json({ total_count: 2, installations: [{ id: 123, account, repository_selection: "selected", html_url }, { id: 987, account: { ...account, id: 19 } }] });
    }
    if (url.pathname === "/user/installations/123/repositories") return json({ total_count: 2, repository_selection: "selected", repositories: [] });
    if (url.pathname === "/repos/acme/demo") return json({ full_name: "acme/demo", owner: account, id: 88 });
    if (url.pathname === "/repos/acme/demo/issues/2/comments") return json({ id: 9 });
    return json({ message: "Not found" }, 404);
  }
  if (url.hostname === "slack.com") {
    const params = new URLSearchParams(String(init?.body ?? ""));
    switch (url.pathname) {
      case "/api/oauth.v2.access":
        assert.equal(authorization, `Basic ${Buffer.from("slack-client:slack-secret").toString("base64")}`);
        return params.get("code") === "the-code"
          ? json({ ok: true, access_token: "xoxb-1", token_type: "bot", scope: "channels:history,chat:write", bot_user_id: "U0BOT", team: { id: "T1", name: "Acme" } })
          : json({ ok: false, error: "invalid_code" });
      case "/api/auth.test":
        return json({ ok: true, team_id: "T1", team: "Acme", user_id: "U0BOT", bot_id: "B1", url: "https://acme.slack.com/" });
      case "/api/team.info":
        return json({ ok: true, team: { name: "Acme", icon: { image_88: "https://img.test/acme.png" } } });
    }
    return json({ ok: false, error: "unknown_method" });
  }
  if (url.pathname === "/api/oauth2/token") {
    discordGrants.push(init?.body as URLSearchParams);
    return json({ access_token: "access", refresh_token: "refresh", expires_in: 604800, scope: "identify guilds", token_type: "Bearer" });
  }
  if (url.pathname === "/api/v10/users/@me") return json(DISCORD_USER);
  if (url.pathname === "/api/v10/users/@me/guilds") return json([{ id: "1", name: "Cohub", icon: null, owner: false }]);
  return new Response("{}", { status: 404 });
}) as typeof fetch;

const { default: meRouter, connectionsCallbackRouter } = await import("../src/routes/me-connections.route.js");
const { default: channelsRouter } = await import("../src/routes/spaces/channels.route.js");
const { bindSpaceChannel, updateSpaceChannel } = await import("../src/space-channels.js");
const { consumeExecutionAuthFromToken } = await import("../src/auth.js");
const { connections } = await import("../src/connections.js");
const grants = createExecutionGrantService({ signingKey: "test-app-key" });

type Principal = Record<string, unknown> | null;
const app = new Hono<{ Variables: { principal: Principal } }>();
app.use("*", async (c, next) => {
  const header = c.req.header("x-principal");
  c.set("principal", header ? JSON.parse(header) : null);
  await next();
});
app.route("/api/me", meRouter);
app.route("/api/connections", connectionsCallbackRouter);
app.route("/api/spaces", channelsRouter);

const asUser = (uuid: string) => ({ type: "user", user: { uuid } });
async function asAgent(actorUserId: string, patch: { source?: string; spaceId?: string; appId?: string; viewerUserId?: string; scopes?: string[] } = {}) {
  const { token } = await grants.createExecutionGrant({ actorUserId, spaceId: "space-1", sessionId: "session-1", turnId: "turn-1", source: "agent_turn", ...patch });
  return { type: "execution", execution: await consumeExecutionAuthFromToken(token) };
}
const call = (principal: Principal, method: string, path: string, body?: unknown) => app.request(path, {
  method,
  headers: { ...(principal ? { "x-principal": JSON.stringify(principal) } : {}), ...(body ? { "content-type": "application/json" } : {}) },
  body: body ? JSON.stringify(body) : undefined,
});

async function consent(userId: string, returnTo?: string, start: Record<string, unknown> = { connector: "discord" }) {
  const started = await call(asUser(userId), "POST", "/api/me/connections/authorizations", { ...start, ...(returnTo ? { returnTo } : {}) });
  assert.equal(started.status, 201);
  const { id, url } = await started.json() as { id: string; url: string };
  const authorize = new URL(url);
  assert.equal(authorize.searchParams.get("state"), id);
  assert.equal(authorize.searchParams.get("redirect_uri"), "https://api.test/api/connections/oauth/callback");
  const redirect = await app.request(`/api/connections/oauth/callback?state=${id}&code=the-code`);
  assert.equal(redirect.status, 302);
  const location = new URL(redirect.headers.get("location") as string);
  return { id, location, authorize, completion: location.searchParams.get("cohub_connection") as string };
}

const complete = (userId: string, completion: string) =>
  call(asUser(userId), "POST", `/api/me/connections/authorizations/${completion}/complete`);
const statusOf = async (userId: string, id: string) =>
  (await (await call(asUser(userId), "GET", `/api/me/connections/authorizations/${id}`)).json()) as { state: string; error: string | null; connection: { id: string } | null };

test("only the browser the service redirected, signed in as the starter, completes an authorization", async () => {
  const { id, location, completion } = await consent("user-a");
  assert.equal(location.origin + location.pathname, "https://web.test/connections");
  assert.notEqual(completion, id);
  assert.equal((await app.request(`/api/connections/oauth/callback?state=${id}&code=again`)).headers.get("location"), "https://web.test/connections?cohub_connection_error=expired");

  const byState = await complete("user-a", id);
  assert.equal(byState.status, 404);
  assert.equal((await statusOf("user-a", id)).state, "consented");
  assert.equal((await call(asUser("user-b"), "GET", `/api/me/connections/authorizations/${id}`)).status, 404);

  const done = await complete("user-a", completion);
  assert.equal(done.status, 200);
  const connection = await done.json() as { id: string; accountId: string; label: string; scopes: string[] };
  assert.deepEqual([connection.accountId, connection.label, connection.scopes], [DISCORD_USER.id, "Carol", ["identify", "guilds"]]);
  assert.equal((await (await complete("user-a", completion)).json() as { id: string }).id, connection.id);
  assert.equal((await statusOf("user-a", id)).connection?.id, connection.id);

  assert.equal(published.at(-1)?.type, "connections.changed");
  assert.deepEqual(published.at(-1)?.rooms, ["user:user-a"]);
  const list = await (await call(asUser("user-a"), "GET", "/api/me/connections")).json() as { connections: unknown[]; connectors: Array<{ id: string; available: boolean; connect: string; channel: string | null }>; redirectUri: string };
  assert.equal(list.connections.length, 1);
  assert.ok(list.connectors.every((item) => item.available));
  assert.deepEqual(
    list.connectors.map((item) => [item.id, item.connect, item.channel]),
    [["dingtalk_bot", "credentials", "dingtalk"], ["discord", "oauth", null], ["discord_bot", "credentials", "discord"], ["feishu", "oauth", "feishu"], ["feishu_bot", "credentials", "feishu"], ["github", "oauth", "github"], ["google", "oauth", null], ["qq_bot", "credentials", "qq"], ["slack_bot", "oauth", "slack"], ["telegram_bot", "credentials", "telegram"], ["wechat", "qr", "wechat"]],
  );
  assert.equal(list.redirectUri, "https://api.test/api/connections/oauth/callback");

  const second = await consent("user-b");
  const taken = await complete("user-b", second.completion);
  assert.equal(taken.status, 409);
  assert.equal((await taken.json() as { code: string }).code, "connection_already_linked");
  assert.deepEqual(await statusOf("user-b", second.id), { id: second.id, connector: "discord", state: "failed", connection: null, error: "connection_already_linked" });

  const removed = await call(asUser("user-a"), "DELETE", `/api/me/connections/${connection.id}`);
  assert.deepEqual((await removed.json() as { connections: unknown[] }).connections, []);
});

test("a consent completed in another account's browser is rejected and cannot be reused", async () => {
  const { id, completion } = await consent("user-a");
  const stranger = await complete("user-b", completion);
  assert.equal(stranger.status, 403);
  assert.equal((await stranger.json() as { code: string }).code, "connection_authorization_forbidden");
  assert.equal((await complete("user-a", completion)).status, 404);
  assert.equal((await statusOf("user-a", id)).error, "connection_authorization_forbidden");
});

test("authorizations return only to allowed origins, and a declined consent says so", async () => {
  const partner = await consent("user-c", "https://partner.test/tasks?x=1");
  assert.equal(partner.location.origin, "https://partner.test");
  assert.equal(partner.location.searchParams.get("x"), "1");

  const preview = await consent("user-c", "https://pr-123.preview-dev.example.com/tasks");
  assert.equal(`${preview.location.origin}${preview.location.pathname}`, "https://pr-123.preview-dev.example.com/tasks");

  for (const returnTo of ["https://evil.test/", "https://a.b.preview-dev.example.com/", "https://pr-123.preview-dev.example.com:8443/"]) {
    const rejected = await call(asUser("user-c"), "POST", "/api/me/connections/authorizations", { connector: "discord", returnTo });
    assert.equal(rejected.status, 400, returnTo);
  }

  const started = await (await call(asUser("user-c"), "POST", "/api/me/connections/authorizations", { connector: "discord" })).json() as { id: string };
  assert.equal((await statusOf("user-c", started.id)).state, "pending");
  const declined = await app.request(`/api/connections/oauth/callback?state=${started.id}&error=access_denied`);
  assert.equal(new URL(declined.headers.get("location") as string).searchParams.get("cohub_connection_error"), "access_denied");
  assert.equal((await statusOf("user-c", started.id)).error, "access_denied");
  const unknown = await app.request("/api/connections/oauth/callback?state=nope&code=x");
  assert.equal(new URL(unknown.headers.get("location") as string).searchParams.get("cohub_connection_error"), "expired");
});

test("Discord's app returns a mobile consent, whose code only the starter grants once", async () => {
  const started = await call(asUser("user-m"), "POST", "/api/me/connections/authorizations", { connector: "discord", mobile: true });
  assert.equal(started.status, 201);
  const { id, url } = await started.json() as { id: string; url: string };
  const authorize = new URL(url);
  assert.equal(authorize.searchParams.get("redirect_uri"), "discord-client:/authorize/callback");
  assert.equal(authorize.searchParams.get("code_challenge_method"), "S256");
  const web = await app.request(`/api/connections/oauth/callback?state=${id}&code=the-code`);
  assert.equal(new URL(web.headers.get("location") as string).searchParams.get("cohub_connection_error"), "expired");

  const grant = (userId: string, code: unknown) => call(asUser(userId), "POST", `/api/me/connections/authorizations/${id}/grant`, { code });
  assert.equal((await grant("user-m", "a b")).status, 400);
  assert.equal((await grant("user-n", "app-code")).status, 404);
  const granted = await grant("user-m", "app-code");
  assert.equal(granted.status, 200);
  const connection = await granted.json() as { id: string; accountId: string };
  assert.equal(connection.accountId, DISCORD_USER.id);
  const exchange = discordGrants.at(-1);
  assert.deepEqual([exchange?.get("code"), exchange?.get("redirect_uri"), exchange?.get("code_verifier")?.length], ["app-code", "discord-client:/authorize/callback", 43]);
  assert.equal((await grant("user-m", "app-code")).status, 404);

  const web2 = await consent("user-m");
  const notMobile = await call(asUser("user-m"), "POST", `/api/me/connections/authorizations/${web2.id}/grant`, { code: "app-code" });
  assert.equal(notMobile.status, 400);
  const google = await call(asUser("user-m"), "POST", "/api/me/connections/authorizations", { connector: "google", mobile: true });
  assert.equal(google.status, 400);
  await call(asUser("user-m"), "DELETE", `/api/me/connections/${connection.id}`);
});

test("the user's own agent turns use their connections; Apps and delegated prompts cannot", async () => {
  const { completion } = await consent("user-d");
  const { id: connectionId } = await (await complete("user-d", completion)).json() as { id: string };
  const run = (principal: Principal) => call(principal, "POST", `/api/me/connections/${connectionId}/actions/list_guilds`, { input: {} });

  const ran = await run(await asAgent("user-d"));
  assert.equal(ran.status, 200);
  assert.deepEqual(await ran.json(), { result: { guilds: [{ id: "1", name: "Cohub", iconUrl: null, owner: false }] } });

  const others = [
    await asAgent("user-d", { source: "discord" }),
    await asAgent("user-d", { appId: "app-1" }),
    await asAgent("user-d", { viewerUserId: "viewer" }),
    await asAgent("user-d", { scopes: ["file.view"] }),
    { type: "app_session", appSession: { userUuid: "user-d" } },
  ];
  for (const principal of others) {
    const denied = await run(principal);
    assert.equal(denied.status, 403);
    assert.equal((await denied.json() as { code: string }).code, "connection_access_denied");
  }
  assert.equal((await run(await asAgent("user-e"))).status, 404);
  assert.equal((await call(await asAgent("user-e"), "DELETE", `/api/me/connections/${connectionId}`)).status, 404);
  assert.equal((await run(null)).status, 401);
  const malformed = await app.request(`/api/me/connections/${connectionId}/actions/list_guilds`, {
    method: "POST",
    headers: { "x-principal": JSON.stringify(asUser("user-d")), "content-type": "application/json" },
    body: "{",
  });
  assert.equal(malformed.status, 400);
  assert.equal((await call(await asAgent("user-d"), "DELETE", `/api/me/connections/${connectionId}`)).status, 200);
});

type Row = { status: string; secret: string; renew_at: Date | null };
const rowOf = async (id: string) => (await client.query<Row>("select * from v2.user_connections where id = $1", [id])).rows[0] as Row;
const DAY_MS = 24 * 60 * 60 * 1000;

test("a Feishu bot connects from its app's credentials, which stay on the server", async () => {
  const create = (fields: Record<string, string>) => call(asUser("user-f"), "POST", "/api/me/connections", { connector: "feishu_bot", fields });
  assert.equal((await (await create({ appId: APP_ID, appSecret: "wrongwrongwrong" })).json() as { code: string }).code, "connection_credentials_rejected");

  const created = await call(await asAgent("user-f"), "POST", "/api/me/connections", { connector: "feishu_bot", fields: { appId: APP_ID, appSecret: APP_SECRET } });
  const text = await created.text();
  assert.equal(created.status, 201);
  assert.ok(!text.includes(APP_SECRET));
  const connection = JSON.parse(text) as { id: string; label: string; settings: Record<string, string> };
  assert.deepEqual([connection.label, connection.settings], ["Cohub Bot", { brand: "feishu", appId: APP_ID }]);
  assert.ok(!(await rowOf(connection.id)).secret.includes(APP_SECRET));
  const subscribe = `/api/me/connections/${connection.id}/actions/subscribe_approval_events`;
  assert.equal((await call(await asAgent("user-f"), "POST", subscribe, { input: { approvalCode: "a", confirmed: true } })).status, 403);
  assert.equal((await call(asUser("user-f"), "POST", subscribe, { input: { approvalCode: "a" } })).status, 400);

  const send = (text: string) => call(asUser("user-f"), "POST", `/api/me/connections/${connection.id}/actions/send_message`, { input: { receiveId: "oc_1", text } });
  assert.deepEqual(await (await send("hi")).json(), { result: { messageId: "om_1", chatId: "oc_1", createTime: "1700000000000" } });
  assert.deepEqual(feishuCalls.at(-1)?.body, { receive_id: "oc_1", msg_type: "text", content: "{\"text\":\"hi\"}" });

  feishu.revoked.add(`t-${feishu.tenantTokens}`);
  assert.equal((await send("after a secret reset")).status, 200);
  feishu.revoked.add(`t-${feishu.tenantTokens}`);
  feishu.tenantOutage = true;
  assert.equal((await (await send("during an outage")).json() as { code: string }).code, "connection_provider_error");
  assert.equal((await rowOf(connection.id)).status, "active");
  feishu.tenantOutage = false;
});

test("actions take a file as multipart and hand one back to callers that accept it", async () => {
  const bot = await (await call(asUser("user-u"), "POST", "/api/me/connections", { connector: "feishu_bot", fields: { appId: APP_ID, appSecret: APP_SECRET } })).json() as { id: string };
  const form = new FormData();
  form.set("input", JSON.stringify({ receiveId: "oc_1" }));
  form.set("file", new File(["%PDF-1.7"], "q3.pdf", { type: "application/pdf" }));
  const sent = await app.request(`/api/me/connections/${bot.id}/actions/send_file`, { method: "POST", headers: { "x-principal": JSON.stringify(asUser("user-u")) }, body: form });
  assert.deepEqual(await sent.json(), { result: { messageId: "om_1", chatId: "oc_1", createTime: "1700000000000" } });
  assert.deepEqual(feishuCalls.at(-2)?.body, { file_type: "pdf", file_name: "q3.pdf", size: 8 });
  assert.deepEqual(feishuCalls.at(-1)?.body, { receive_id: "oc_1", msg_type: "file", content: "{\"file_key\":\"file_v3_up\"}" });

  const image = new FormData();
  image.set("input", "{}");
  image.set("file", new File(["png"], "cover.png", { type: "image/png" }));
  const uploaded = await app.request(`/api/me/connections/${bot.id}/actions/upload_file`, { method: "POST", headers: { "x-principal": JSON.stringify(asUser("user-u")) }, body: image });
  assert.deepEqual(await uploaded.json(), { result: { type: "image", imageKey: "img_v3_up" } });

  const missing = await call(asUser("user-u"), "POST", `/api/me/connections/${bot.id}/actions/send_file`, { input: { receiveId: "oc_1" } });
  assert.equal(missing.status, 400);

  const download = (accept: string) => app.request(`/api/me/connections/${bot.id}/actions/download_resource`, {
    method: "POST",
    headers: { "x-principal": JSON.stringify(asUser("user-u")), "content-type": "application/json", accept },
    body: JSON.stringify({ input: { messageId: "om_1", key: "file_v3_up" } }),
  });
  const file = await download("*/*");
  assert.equal(file.headers.get("content-type"), "application/pdf");
  assert.equal(decodeURIComponent(file.headers.get("x-cohub-file-name") ?? ""), "q3 report.pdf");
  assert.equal(await file.text(), "report bytes");
  assert.equal((await download("application/json")).status, 400);

  const before = feishuCalls.length;
  const misdirected = await app.request(`/api/me/connections/${bot.id}/actions/send_message`, {
    method: "POST",
    headers: { "x-principal": JSON.stringify(asUser("user-u")), "content-type": "application/json", accept: "application/octet-stream" },
    body: JSON.stringify({ input: { receiveId: "oc_1", text: "not sent" } }),
  });
  assert.equal(misdirected.status, 400);
  assert.equal(feishuCalls.length, before);
});

test("a Space runs on a bot only the actions its owner allows, as hooks for its messages do", async () => {
  const bot = await (await call(asUser("user-s"), "POST", "/api/me/connections", { connector: "feishu_bot", fields: { appId: APP_ID, appSecret: APP_SECRET } })).json() as { id: string };
  const spaceId = (await client.query<{ id: string }>("insert into v2.spaces (user_uuid, name) values ('user-s', 'Support') returning id")).rows[0]?.id as string;
  await client.query("insert into v2.space_members (space_id, user_id, role, created_by, updated_by) values ($1, 'user-s', 'host', 'user-s', 'user-s')", [spaceId]);
  await bindSpaceChannel({ userId: "user-s", spaceId, connectionId: bot.id, config: null, scope: null });
  const run = (principal: Principal, action = "send_message") =>
    call(principal, "POST", `/api/spaces/${spaceId}/channels/${bot.id}/actions/${action}`, { input: { receiveId: "oc_1", text: "On it" } });
  const allow = (userId: string, actions: string[]) => updateSpaceChannel({ userId, spaceId, connectionId: bot.id, patch: { actions } });

  const refusal = await run(asUser("user-s"));
  assert.equal(refusal.status, 403);
  assert.match((await refusal.json() as { message: string }).message, /does not allow send_message. Allowed: none/);
  await assert.rejects(allow("user-t", ["send_message"]), { status: 403 });
  await assert.rejects(allow("user-s", ["delete_everything"]), { status: 400 });
  await assert.rejects(allow("user-s", ["resubmit_approval_task"]), { status: 400 });
  assert.deepEqual((await allow("user-s", ["send_message"])).actions, ["send_message"]);

  const hook = await asAgent("user-s", { spaceId, source: "connection_hook" });
  assert.deepEqual(await (await run(hook)).json(), { result: { messageId: "om_1", chatId: "oc_1", createTime: "1700000000000" } });
  assert.equal((await run(hook, "list_chats")).status, 403);
  assert.equal((await run(asUser("user-s"))).status, 200);
  assert.equal((await run(await asAgent("user-s", { spaceId }))).status, 200);

  for (const outsider of [
    asUser("user-t"),
    await asAgent("user-s", { source: "connection_hook" }),
    await asAgent("user-s", { spaceId, source: "feishu" }),
    await asAgent("user-s", { spaceId, appId: "app-1" }),
    await asAgent("user-s", { spaceId, viewerUserId: "user-t" }),
    await asAgent("user-s", { spaceId, scopes: ["command.execute"] }),
  ]) {
    assert.equal((await run(outsider)).status, 403);
  }
  const widen = await call(hook, "PATCH", `/api/spaces/${spaceId}/channels/${bot.id}`, { actions: ["send_message", "list_chats"] });
  assert.equal((await widen.json() as { code: string }).code, "connection_access_denied");
  const direct = await call(hook, "POST", `/api/me/connections/${bot.id}/actions/send_message`, { input: { receiveId: "oc_1", text: "hi" } });
  assert.equal((await direct.json() as { code: string }).code, "connection_access_denied");
});

test("mail hooks can use only granted mailboxes and never inherit other Feishu actions", async () => {
  const userId = "user-s";
  const { completion } = await consent(userId, undefined, { connector: "feishu", fields: { appId: APP_ID, appSecret: APP_SECRET } });
  const { id } = await (await complete(userId, completion)).json() as { id: string };
  const { CONNECTORS } = await import("@cohub/core/connections");
  const { mailTargets, syncMailSubscriptions } = await import("../src/feishu-mail.js");
  const scopes = ["get_email", "subscribe_mail_events"].flatMap((name) => CONNECTORS.feishu.actions[name]?.scopes ?? []);
  await client.query("update v2.user_connections set scopes = $2::jsonb where id = $1", [id, JSON.stringify(scopes)]);
  const spaceId = (await client.query<{ id: string }>("insert into v2.spaces (user_uuid, name) values ('user-s', 'Mail') returning id")).rows[0]?.id as string;
  const bot = await (await call(asUser(userId), "POST", "/api/me/connections", { connector: "feishu_bot", fields: { appId: APP_ID, appSecret: APP_SECRET } })).json() as { id: string };
  await bindSpaceChannel({ userId, spaceId, connectionId: bot.id, scope: ["oc_mail"], config: null });
  const bind = { userId, spaceId, connectionId: id, config: null, scope: ["Support@example.com"], actions: ["get_email", "list_mailboxes"] };
  await assert.rejects(bindSpaceChannel({ ...bind, scope: null }), { status: 400 });
  await assert.rejects(bindSpaceChannel({ ...bind, actions: ["get_me"] }), { status: 400 });
  await bindSpaceChannel(bind);
  assert.equal(await syncMailSubscriptions(id), null);
  assert.deepEqual(feishuCalls.at(-1)?.body, { event_type: 1 });
  assert.deepEqual(await mailTargets(bot.id, "support@example.com", ["ou_dana"]), [{ id, spaceId }]);
  assert.deepEqual(await mailTargets(bot.id, "support@example.com", ["ou_other"]), []);
  assert.deepEqual(await mailTargets(bot.id, "private@example.com", ["ou_dana"]), []);
  const run = (action: string, input = {}) => connections.run({ id, userId, channelSpace: spaceId, action, input });
  assert.equal((await run("get_email", { messageId: "m1" }) as { text: string }).text, "Hello");
  await assert.rejects(run("get_email", { mailbox: "private@example.com", messageId: "m1" }), { status: 403 });
  await assert.rejects(run("get_me"), { status: 403 });
  assert.deepEqual(await run("list_mailboxes"), { mailboxes: [{ address: "support@example.com", type: "public", name: undefined }] });
  await updateSpaceChannel({ ...bind, patch: { scope: [...bind.scope, "private@example.com"] } });
  await assert.rejects(run("get_email", { messageId: "m1" }), { status: 403 });
});

test("bots connect from their credentials, and a refused credential says so", async () => {
  const create = (connector: string, fields: Record<string, string>) => call(asUser("user-b"), "POST", "/api/me/connections", { connector, fields });
  const rejected = async (response: Response) => (await response.json() as { code: string }).code;
  assert.equal(await rejected(await create("discord_bot", { token: BOT_TOKEN.replace("Gabc", "Gxyz") })), "connection_credentials_rejected");
  assert.equal(await rejected(await create("qq_bot", { appId: "102012345", clientSecret: "wrongwrongwrong" })), "connection_credentials_rejected");

  const discord = await (await create("discord_bot", { token: BOT_TOKEN })).json() as { accountId: string; label: string; settings: Record<string, string> };
  assert.deepEqual([discord.accountId, discord.label, discord.settings], [DISCORD_USER.id, "Carol", { applicationId: DISCORD_USER.id, messageContent: "unknown", guildMembers: "unknown" }]);
  const qq = await (await create("qq_bot", { appId: "102012345", clientSecret: QQ_SECRET })).json() as { accountId: string; label: string };
  assert.deepEqual([qq.accountId, qq.label], ["102012345", "Cohub QQ"]);
});

test("WeChat connects by scanning a code, which whoever started it follows to the connection", async () => {
  const started = await call(asUser("user-w"), "POST", "/api/me/connections/authorizations", { connector: "wechat" });
  assert.equal(started.status, 201);
  const { id, url } = await started.json() as { id: string; url: string };
  assert.equal(url, "https://liteapp.weixin.qq.com/q/qr-1");
  assert.equal((await call(asUser("user-x"), "GET", `/api/me/connections/authorizations/${id}`)).status, 404);

  wechat.scans.push({ status: "wait" }, { status: "scaned_but_redirect", redirect_host: "sz.weixin.qq.com" }, { status: "need_verifycode" });
  assert.equal((await statusOf("user-w", id)).state, "pending");
  assert.equal((await statusOf("user-w", id)).state, "consented");
  assert.equal((await statusOf("user-w", id)).state, "code_required");
  const polls = wechat.calls.length;
  assert.equal((await statusOf("user-w", id)).state, "code_required");
  assert.equal(wechat.calls.length, polls);

  wechat.scans.push({ status: "confirmed", bot_token: "wx-bot-token", ilink_bot_id: "bot-1@im.bot", ilink_user_id: "user-1@im.wechat", baseurl: "https://evil.example" });
  const code = await call(asUser("user-w"), "POST", `/api/me/connections/authorizations/${id}/code`, { code: "123456" });
  const text = await code.text();
  assert.equal(wechat.calls.at(-1), "sz.weixin.qq.com/ilink/bot/get_qrcode_status?qrcode=qr-1&verify_code=123456");
  assert.ok(!text.includes("wx-bot-token"));
  const { state, connection } = JSON.parse(text) as { state: string; connection: { id: string; accountId: string; settings: Record<string, string> } };
  assert.deepEqual([state, connection.accountId, connection.settings], ["completed", "bot-1@im.bot", { accountId: "bot-1@im.bot", baseUrl: "https://ilinkai.weixin.qq.com", userId: "user-1@im.wechat" }]);
  assert.ok(!(await rowOf(connection.id)).secret.includes("wx-bot-token"));
  assert.equal((await statusOf("user-w", id)).connection?.id, connection.id);

  const again = await (await call(asUser("user-w"), "POST", "/api/me/connections/authorizations", { connector: "wechat" })).json() as { id: string };
  wechat.scans.push({ status: "binded_redirect" });
  assert.equal((await statusOf("user-w", again.id)).connection?.id, connection.id);
  const expired = await (await call(asUser("user-w"), "POST", "/api/me/connections/authorizations", { connector: "wechat" })).json() as { id: string };
  wechat.scans.push({ status: "expired" });
  assert.deepEqual([(await statusOf("user-w", expired.id)).error, (await statusOf("user-w", expired.id)).state], ["expired", "failed"]);
});

test("Google trusts partial grants, upgrades the same account and retains offline access", async () => {
  const user = "user-google";
  const first = await consent(user, undefined, { connector: "google", scopes: [`${googleDocs}.readonly`, "https://www.googleapis.com/auth/drive.readonly"] });
  assert.equal(first.authorize.searchParams.get("access_type"), "offline");
  assert.equal(first.authorize.searchParams.get("code_challenge_method"), "S256");
  const connection = await (await complete(user, first.completion)).json() as { id: string; scopes: string[]; accountId: string };
  assert.equal(connection.accountId, google.account);
  assert.deepEqual(connection.scopes, ["openid", "https://www.googleapis.com/auth/userinfo.email", "https://www.googleapis.com/auth/userinfo.profile", `${googleDocs}.readonly`]);
  const create = () => call(asUser(user), "POST", `/api/me/connections/${connection.id}/actions/create_document`, { input: { title: "New" } });
  assert.equal((await create()).status, 403);
  const upgrade = () => consent(user, undefined, { connector: "google", connection: connection.id, scopes: [googleDocs] });
  const next = await upgrade();
  assert.ok(!next.authorize.searchParams.get("scope")?.includes(`${googleDocs}.readonly`));
  assert.equal(((await (await complete(user, next.completion)).json()) as { id: string }).id, connection.id);
  google.account = "google-2";
  assert.equal((await complete(user, (await upgrade()).completion)).status, 409);
  await client.query("update v2.user_connections set expires_at = now() where id = $1", [connection.id]);
  assert.equal((await create()).status, 200);
  assert.equal(google.refreshes, 1);
  assert.ok(!(await connections.get(user, connection.id)).scopes.includes("https://www.googleapis.com/auth/gmail.send"));
});

test("a Feishu user connects with their own app; renewal keeps it signed in until Feishu refuses", async () => {
  const fields = { appId: APP_ID, appSecret: APP_SECRET };
  const { completion } = await consent("user-g", undefined, { connector: "feishu", fields });
  assert.ok(![...store.values()].some((value) => value.includes(APP_SECRET)));
  const connection = await (await complete("user-g", completion)).json() as { id: string; label: string };
  assert.equal(connection.label, "Dana");
  assert.ok(Math.abs(((await rowOf(connection.id)).renew_at as Date).getTime() - Date.now() - 5 * DAY_MS) < 60_000);

  const run = (action: string, input = {}) => call(asUser("user-g"), "POST", `/api/me/connections/${connection.id}/actions/${action}`, { input });
  const read = await run("read_document", { document: "https://example.feishu.cn/wiki/wikcnPlan?from=share" });
  assert.deepEqual(await read.json(), { result: { documentId: "doxcnPlan", title: "Plan", revisionId: 3, content: "Ship it" } });
  const otherApp = { connector: "feishu", connection: connection.id, fields: { appId: "cli_otherapp0001" } };
  assert.equal((await call(asUser("user-g"), "POST", "/api/me/connections/authorizations", otherApp)).status, 400);

  const due = () => client.query("update v2.user_connections set renew_at = now() - interval '1 minute' where id = $1", [connection.id]);
  await due();
  assert.deepEqual(await connections.renewDue(), { due: 1, renewed: 1, failed: 0 });
  feishu.revoked.add("u-access-2");
  assert.equal((await run("get_me")).status, 200);
  assert.equal(feishuCalls.at(-1)?.auth, "Bearer u-access-3");

  await due();
  feishu.refreshExpired = true;
  assert.deepEqual(await connections.renewDue(), { due: 1, renewed: 0, failed: 1 });
  assert.equal((await rowOf(connection.id)).status, "needs_reauth");
  feishu.refreshExpired = false;
});

test("a message Feishu refuses comes back with its code and log id, apart from an outage", async () => {
  const { completion } = await consent("user-r", undefined, { connector: "feishu", fields: { appId: APP_ID, appSecret: APP_SECRET } });
  const { id } = await (await complete("user-r", completion)).json() as { id: string };
  const failure = async (status: number, body: Record<string, unknown>) => {
    feishu.send = { status, body };
    const response = await call(asUser("user-r"), "POST", `/api/me/connections/${id}/actions/reply_message`, { input: { messageId: "om_1", text: "hi" } });
    const { code, upstream } = await response.json() as { code: string; upstream?: unknown };
    return [response.status, code, upstream];
  };
  assert.deepEqual(await failure(400, { code: 230027, msg: "access denied" }),
    [400, "connection_provider_rejected", { code: 230027, message: "access denied", logId: "log-header" }]);
  assert.deepEqual((await failure(200, { code: 1663999, msg: "internal error" })).slice(0, 2), [502, "connection_provider_error"]);
  feishu.send = null;
});

test("a Slack workspace installs the app, and its signed events reach the node listening for it", async () => {
  const { id, completion } = await consent("user-s", undefined, { connector: "slack_bot" });
  assert.ok(id);
  const connection = await (await complete("user-s", completion)).json() as { id: string; accountId: string; label: string; scopes: string[] };
  assert.deepEqual([connection.accountId, connection.label, connection.scopes], ["T1", "Acme", ["channels:history", "chat:write"]]);

  const deliver = (body: string, secret = "slack-signing") => {
    const timestamp = String(Math.floor(Date.now() / 1000));
    return app.request("/api/connections/webhooks/slack_bot", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "x-slack-request-timestamp": timestamp,
        "x-slack-signature": `v0=${createHmac("sha256", secret).update(`v0:${timestamp}:${body}`).digest("hex")}`,
      },
      body,
    });
  };
  const challenge = await deliver(JSON.stringify({ type: "url_verification", challenge: "c-1" }));
  assert.deepEqual([challenge.status, await challenge.json()], [200, { challenge: "c-1" }]);
  assert.equal((await deliver(JSON.stringify({ type: "url_verification", challenge: "c-1" }), "forged")).status, 401);
  assert.equal((await app.request("/api/connections/webhooks/discord", { method: "POST", body: "{}" })).status, 404);

  const event = { type: "event_callback", team_id: "T1", event_id: "Ev1", event: { type: "message", channel: "C1", user: "U1", text: "hi", ts: "1.1" } };
  assert.equal((await deliver(JSON.stringify(event))).status, 200);
  assert.equal(streams.size, 0, "nobody listens yet, so nothing is queued");

  const spaceId = (await client.query<{ id: string }>("insert into v2.spaces (user_uuid, name) values ('user-s', 'Slack') returning id")).rows[0]?.id as string;
  await bindSpaceChannel({ userId: "user-s", spaceId, connectionId: connection.id, config: null, scope: null });
  const next = { ...event, event_id: "Ev2" };
  assert.equal((await deliver(JSON.stringify(next))).status, 503, "a bound workspace without a gateway route needs redelivery");
  routing.set(connection.id, "node-7");
  assert.equal((await deliver(JSON.stringify(next))).status, 200);
  assert.equal((await deliver(JSON.stringify(next))).status, 200);
  assert.equal((await deliver(JSON.stringify({ ...next, event_id: "Ev3", team_id: "T-other" }))).status, 200);
  const queued = streams.get("stream:gateway:node:node-7:webhooks") ?? [];
  assert.equal(queued.length, 1, "a delivery Slack retries is passed on once");
  const entry = JSON.parse(queued[0]?.payload ?? "") as { connectionId: string; payload: unknown };
  assert.deepEqual([entry.connectionId, entry.payload], [connection.id, next]);
});

test("GitHub validates the installation, limits channel actions to its repositories and sends only signed events", async () => {
  const owner = asUser("user-gh");
  const install = async (installation: string) => {
    const start = await call(owner, "POST", "/api/me/connections/authorizations", { connector: "github" });
    const { url, id } = await start.json() as { url: string; id: string };
    assert.equal(url, `https://github.com/apps/cohub-test/installations/new?state=${id}`);
    const result = await app.request(`/api/connections/oauth/callback?state=${id}&code=authorized&installation_id=${installation}`);
    const completion = new URL(result.headers.get("location") as string).searchParams.get("cohub_connection");
    return complete("user-gh", completion as string);
  };
  assert.equal((await install("456")).status, 403);
  const connected = await install("123");
  assert.equal(connected.status, 200);
  const connection = await connected.json() as { id: string; accountId: string };
  assert.equal(connection.accountId, "123");
  assert.equal((await install("123")).status, 200);
  githubUserId = 5;
  const switched = await install("123");
  assert.equal(switched.status, 409);
  assert.equal((await switched.json() as { code: string }).code, "connection_account_mismatch");
  assert.equal((await connections.get("user-gh", connection.id)).settings.userId, "4");
  githubUserId = 4;
  assert.equal(await connections.listenerSignIn(connection.id), null);
  assert.deepEqual(await (await call(owner, "GET", `/api/me/connections/${connection.id}/repository-access`)).json(),
    { access: { selection: "selected", count: 2, manageUrl: "https://github.com/organizations/Acme/settings/installations/123" } });
  assert.equal(await connections.mayHearRepository(connection.id, "acme/demo", 88), true);
  assert.equal(await connections.mayHearRepository(connection.id, "acme/demo", 99), false);
  const spaceId = (await client.query<{ id: string }>("insert into v2.spaces (user_uuid, name) values ('user-gh', 'Development') returning id")).rows[0]?.id as string;
  await client.query("insert into v2.space_members (space_id, user_id, role, created_by, updated_by) values ($1, 'user-gh', 'host', 'user-gh', 'user-gh')", [spaceId]);
  const path = `/api/spaces/${spaceId}/channels/${connection.id}`;
  const grant = await call(owner, "POST", path, { scope: ["Acme/Demo"], actions: ["create_comment"] });
  assert.equal(grant.status, 201);
  assert.deepEqual((await grant.json() as { config: unknown }).config, { inbound: { chat: false } });
  const hook = await asAgent("user-gh", { spaceId, source: "connection_hook" });
  const comment = (repo: string) => call(hook, "POST", `${path}/actions/create_comment`, { input: { repo, number: 2, body: "Approved" } });
  assert.equal((await comment("acme/other")).status, 403);
  assert.equal((await comment("acme/demo")).status, 200);
  assert.equal((await call(owner, "PATCH", path, { config: { inbound: { chat: true } } })).status, 400);

  routing.set(connection.id, "gh-node");
  const body = JSON.stringify({ installation: { id: 123 }, repository: { full_name: "Acme/Demo", owner: { login: "Acme" }, id: 88 }, sender: { id: 87, login: "alex" }, action: "closed", pull_request: { number: 2, merged: true } });
  const send = (secret: string) => app.request("/api/connections/webhooks/github", { method: "POST", body, headers: {
    "x-github-event": "pull_request", "x-github-delivery": "delivery-id", "x-hub-signature-256": `sha256=${createHmac("sha256", secret).update(body).digest("hex")}`,
  } });
  assert.equal((await send("incorrect")).status, 401);
  assert.equal((await send("github-signing")).status, 200);
  assert.equal((await send("github-signing")).status, 200);
  const jobs = streams.get("stream:gateway:node:gh-node:webhooks");
  assert.equal(jobs?.length, 1);
  const { payload } = JSON.parse(jobs?.[0]?.payload ?? "");
  assert.deepEqual([payload.type, payload.scope, payload.data.number], ["pull_request.merged", ["acme/demo", "acme"], 2]);
});
