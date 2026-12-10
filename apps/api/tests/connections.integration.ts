import assert from "node:assert/strict";
import { after, mock, test } from "node:test";
import { drizzle } from "drizzle-orm/pglite";
import { createExecutionGrantService } from "@cohub/core/security";
import { Hono } from "hono";
import { createTestDatabase } from "../../../scripts/test/database.mjs";

process.env.LOG_LEVEL = "silent";
process.env.APP_ENCRYPTION_KEY = "test-app-key";
process.env.PUBLIC_API_ORIGIN = "https://api.test";
process.env.WEB_ORIGIN = "https://web.test";
process.env.CONNECTION_RETURN_ORIGINS = "https://partner.test";
process.env.DISCORD_CLIENT_ID = "client";
process.env.DISCORD_CLIENT_SECRET = "secret";

const client = await createTestDatabase();
after(() => client.close());

const store = new Map<string, string>();
const redis = {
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
mock.module("../src/channels.js", { namedExports: { dispatchRealtimeEvent: async (event: (typeof published)[number]) => { published.push(event); } } });

const DISCORD_USER = { id: "300000000000000001", username: "carol", global_name: "Carol", avatar: null };
globalThis.fetch = (async (input: string | URL) => {
  const url = new URL(String(input));
  const json = (body: unknown) => new Response(JSON.stringify(body), { status: 200, headers: { "content-type": "application/json" } });
  if (url.pathname === "/api/oauth2/token") return json({ access_token: "access", refresh_token: "refresh", expires_in: 604800, scope: "identify guilds", token_type: "Bearer" });
  if (url.pathname === "/api/v10/users/@me") return json(DISCORD_USER);
  if (url.pathname === "/api/v10/users/@me/guilds") return json([{ id: "1", name: "Cohub", icon: null, owner: false }]);
  return new Response("{}", { status: 404 });
}) as typeof fetch;

const { default: meRouter, connectionsCallbackRouter } = await import("../src/routes/me-connections.route.js");
const { consumeExecutionAuthFromToken } = await import("../src/auth.js");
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

const asUser = (uuid: string) => ({ type: "user", user: { uuid } });
async function asAgent(actorUserId: string, patch: { source?: string; appId?: string; viewerUserId?: string; scopes?: string[] } = {}) {
  const { token } = await grants.createExecutionGrant({ actorUserId, spaceId: "space-1", sessionId: "session-1", turnId: "turn-1", source: "agent_turn", ...patch });
  return { type: "execution", execution: await consumeExecutionAuthFromToken(token) };
}
const call = (principal: Principal, method: string, path: string, body?: unknown) => app.request(path, {
  method,
  headers: { ...(principal ? { "x-principal": JSON.stringify(principal) } : {}), ...(body ? { "content-type": "application/json" } : {}) },
  body: body ? JSON.stringify(body) : undefined,
});

async function consent(userId: string, returnTo?: string) {
  const started = await call(asUser(userId), "POST", "/api/me/connections/authorizations", { connector: "discord", ...(returnTo ? { returnTo } : {}) });
  assert.equal(started.status, 201);
  const { id, url } = await started.json() as { id: string; url: string };
  const authorize = new URL(url);
  assert.equal(authorize.searchParams.get("state"), id);
  assert.equal(authorize.searchParams.get("redirect_uri"), "https://api.test/api/connections/oauth/callback");
  const redirect = await app.request(`/api/connections/oauth/callback?state=${id}&code=the-code`);
  assert.equal(redirect.status, 302);
  const location = new URL(redirect.headers.get("location") as string);
  return { id, location, completion: location.searchParams.get("cohub_connection") as string };
}

const complete = (userId: string, completion: string) =>
  call(asUser(userId), "POST", `/api/me/connections/authorizations/${completion}/complete`);
const statusOf = async (userId: string, id: string) =>
  (await (await call(asUser(userId), "GET", `/api/me/connections/authorizations/${id}`)).json()) as { state: string; error: string | null; connection: { id: string } | null };

test("only the browser the service redirected, signed in as the starter, completes an authorization", async () => {
  const { id, location, completion } = await consent("user-a");
  assert.equal(location.origin + location.pathname, "https://web.test/spaces/connections");
  assert.notEqual(completion, id);
  assert.equal((await app.request(`/api/connections/oauth/callback?state=${id}&code=again`)).headers.get("location"), "https://web.test/spaces/connections?cohub_connection_error=expired");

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
  const list = await (await call(asUser("user-a"), "GET", "/api/me/connections")).json() as { connections: unknown[]; connectors: Array<{ id: string; available: boolean }> };
  assert.equal(list.connections.length, 1);
  assert.deepEqual(list.connectors.map((item) => [item.id, item.available]), [["discord", true]]);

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

  const rejected = await call(asUser("user-c"), "POST", "/api/me/connections/authorizations", { connector: "discord", returnTo: "https://evil.test/" });
  assert.equal(rejected.status, 400);

  const started = await (await call(asUser("user-c"), "POST", "/api/me/connections/authorizations", { connector: "discord" })).json() as { id: string };
  assert.equal((await statusOf("user-c", started.id)).state, "pending");
  const declined = await app.request(`/api/connections/oauth/callback?state=${started.id}&error=access_denied`);
  assert.equal(new URL(declined.headers.get("location") as string).searchParams.get("cohub_connection_error"), "access_denied");
  assert.equal((await statusOf("user-c", started.id)).error, "access_denied");
  const unknown = await app.request("/api/connections/oauth/callback?state=nope&code=x");
  assert.equal(new URL(unknown.headers.get("location") as string).searchParams.get("cohub_connection_error"), "expired");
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
  assert.equal((await call(await asAgent("user-d"), "DELETE", `/api/me/connections/${connectionId}`)).status, 403);
  assert.equal((await run(null)).status, 401);
  const malformed = await app.request(`/api/me/connections/${connectionId}/actions/list_guilds`, {
    method: "POST",
    headers: { "x-principal": JSON.stringify(asUser("user-d")), "content-type": "application/json" },
    body: "{",
  });
  assert.equal(malformed.status, 400);
  assert.equal((await call(asUser("user-d"), "DELETE", `/api/me/connections/${connectionId}`)).status, 200);
});
