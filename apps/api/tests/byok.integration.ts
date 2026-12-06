import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { test, type TestContext } from "node:test";
import { openaiCodexProvider } from "@earendil-works/pi-ai/providers/openai-codex";
import { fileURLToPath } from "node:url";
import { PGlite } from "@electric-sql/pglite";
import { pg_trgm } from "@electric-sql/pglite/contrib/pg_trgm";
import { recordModelUsage } from "@cohub/core/model-usage";
import { llmMessageUsageRecords } from "@cohub/core/sessions";
import * as schema from "@cohub/db";
import {
  BYOK_REFRESH_LEAD_MS,
  createByokSecretBox,
  saveByokModels,
  createByokVault,
  deleteByokProvider,
  grantByokProvider,
  leaveByokProvider,
  listByokProviders,
  listByokRuntimeProviders,
  refreshByokLimits,
  revokeByokGrant,
  saveByokProvider,
  type ByokDb,
  type ByokRequestError,
} from "@cohub/core/byok";
import {
  ByokCallbackError,
  byokOAuth,
  completeByokAuthorization,
  createByokAuthSource,
  createByokAuthorization,
  createByokCredentialStore,
  describeByokCredential,
  discoverByokModels,
  refreshByokProvider,
  runByokDeviceLogin,
  usageLimitResetAt,
  withByokProviders,
  type OAuthCredential,
} from "@cohub/model-runtime/byok";
import { createModelsFromRegistry } from "@cohub/model-runtime/pi-models-adapter";
import type { Api, Model, OAuthAuth } from "@earendil-works/pi-ai";
import { drizzle } from "drizzle-orm/pglite";

const migrations = join(dirname(fileURLToPath(import.meta.url)), "../drizzle/v2");
const client = new PGlite({ extensions: { pg_trgm } });
const journal = JSON.parse(readFileSync(join(migrations, "meta/_journal.json"), "utf8")) as { entries: Array<{ tag: string }> };
for (const entry of journal.entries) {
  await client.exec(readFileSync(join(migrations, `${entry.tag}.sql`), "utf8").replaceAll("--> statement-breakpoint", ""));
}
const db = drizzle(client, { schema }) as unknown as ByokDb;
const box = createByokSecretBox("test-app-key");

const jwt = (claims: Record<string, unknown>) => `e30.${Buffer.from(JSON.stringify(claims)).toString("base64url")}.sig`;
const credential = (access: string, expires: number): OAuthCredential => ({ type: "oauth", access, refresh: `refresh-${access}`, expires });
const hour = () => Date.now() + 3_600_000;
const codexAccess = jwt({
  "https://api.openai.com/profile": { email: "ada@example.com" },
  "https://api.openai.com/auth": { chatgpt_plan_type: "pro" },
});

async function user(id: string, username: string | null = id) {
  await client.query(
    "INSERT INTO v2.user_profiles (user_uuid, logto_user_id, username, display_name, source) VALUES ($1, $1, $2, $1, '{}') ON CONFLICT DO NOTHING",
    [id, username],
  );
}

/** Connect a provider for a user whose username is their ID unless set before. */
async function connect(input: Parameters<typeof saveByokProvider>[2]) {
  await user(input.userId);
  return saveByokProvider(db, box, input);
}

const codexModel = (provider: string): Model<Api> => ({
  id: "gpt-6-sol",
  name: "GPT-6 Sol",
  api: "openai-codex-responses",
  provider,
  baseUrl: "https://chatgpt.com/backend-api",
  reasoning: true,
  input: ["text"],
  cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
  contextWindow: 272_000,
  maxTokens: 128_000,
});

function fakeOAuth(refresh: (current: OAuthCredential) => Promise<OAuthCredential> = async (current) => credential(`${current.access}-2`, hour())) {
  const calls: string[] = [];
  const oauth = {
    name: "Fake",
    login: async () => { throw new Error("unused"); },
    refresh: async (current: OAuthCredential) => {
      calls.push(current.refresh);
      return refresh(current);
    },
    toAuth: async (current: OAuthCredential) => ({ apiKey: current.access }),
  } satisfies OAuthAuth;
  return { oauth, calls };
}

/** What a user's agent sees: their catalog's BYOK providers, signing in through the vault. */
async function runtimeFor(userId: string, oauth: OAuthAuth) {
  const changed: string[][] = [];
  const vault = createByokVault(db, box, { onChanged: (userIds) => changed.push(userIds) });
  const refs = new Map((await listByokRuntimeProviders(db, userId)).map((provider) => [provider.name, provider]));
  const models = createModelsFromRegistry({
    getAvailable: () => [...refs.keys()].map(codexModel),
    getApiKey: () => undefined,
    getHeaders: () => undefined,
    byok: {
      credentials: createByokCredentialStore(vault, refs),
      oauth: (name) => refs.has(name) ? oauth : undefined,
      reportUsageLimit: (name, until) => {
        const ref = refs.get(name);
        if (ref) void vault.setCooldown(ref, until);
      },
      reportUnauthorized: (name, accessToken) => {
        const ref = refs.get(name);
        if (ref) void vault.rejectAccess(ref, accessToken);
      },
    },
  });
  const auth = async (name: string) => (await models.getAuth(codexModel(name)))?.auth.apiKey;
  const prompt = (name: string) => models.streamSimple(codexModel(name), { messages: [{ role: "user", content: "hi", timestamp: Date.now() }] }, { transport: "sse" }).result();
  return { auth, prompt, vault, refs, changed };
}

const settle = () => new Promise((resolve) => setTimeout(resolve, 50));

type FetchCall = { url: string; headers: Headers; body: string };

/** Answer every fetch with `respond`; returns the requests made. */
function stubFetch(t: TestContext, respond: (call: FetchCall) => Response | Promise<Response>) {
  const calls: FetchCall[] = [];
  t.mock.method(globalThis, "fetch", async (input: string | URL | Request, init?: RequestInit) => {
    const call = { url: String(input instanceof Request ? input.url : input), headers: new Headers(init?.headers), body: String(init?.body ?? "") };
    calls.push(call);
    return respond(call);
  });
  return calls;
}

const idToken = jwt({ email: "ada@example.com", "https://api.openai.com/auth": { chatgpt_plan_type: "plus", chatgpt_account_id: "acct-1" } });
const tokens = (access: string) => Response.json({ access_token: access, refresh_token: `refresh-${access}`, id_token: idToken, expires_in: 864_000 });
const stateOf = async (userId: string) => (await client.query<{ status: string; error: string | null; refresh_claim: string | null }>(
  "SELECT status, error, refresh_claim FROM v2.byok_providers WHERE user_id = $1",
  [userId],
)).rows[0];

test("saving a provider seals the credential and lists account details without secrets", async () => {
  const saved = await connect({ userId: "u-save", name: "codex", kind: "openai-codex", credential: credential(codexAccess, hour()), models: ["gpt-6-sol"] });
  assert.equal(saved.account, "ada@example.com");
  assert.equal(saved.plan, "pro");
  assert.equal(saved.status, "active");
  assert.deepEqual(saved.models.map((model) => model.id), ["gpt-6-sol"]);
  assert.ok(!JSON.stringify(saved).includes(codexAccess));

  const [row] = (await client.query<{ secret: string }>("SELECT secret FROM v2.byok_providers WHERE user_id = 'u-save'")).rows;
  assert.ok(row?.secret.startsWith("v1."));
  assert.ok(!row.secret.includes("refresh-"));
  assert.throws(() => box.open(row.secret, { userId: "u-other", name: "codex" }));
});

test("connecting a taken name of another kind is a conflict; the same kind replaces the sign-in", async () => {
  await connect({ userId: "u-reconnect", name: "codex", kind: "openai-codex", credential: credential("old", hour()), models: null });
  await client.query("UPDATE v2.byok_providers SET status = 'needs_reauth', error = 'expired', kind = 'other' WHERE user_id = 'u-reconnect'");
  await assert.rejects(
    connect({ userId: "u-reconnect", name: "codex", kind: "openai-codex", credential: credential("new", hour()), models: null }),
    (error: ByokRequestError) => error.status === 409,
  );
  await client.query("UPDATE v2.byok_providers SET kind = 'openai-codex' WHERE user_id = 'u-reconnect'");

  const saved = await connect({ userId: "u-reconnect", name: "codex", kind: "openai-codex", credential: credential("new", hour()), models: null });
  assert.equal(saved.status, "active");
  assert.equal(saved.error, null);
  const { auth } = await runtimeFor("u-reconnect", fakeOAuth().oauth);
  assert.equal(await auth("u-reconnect/codex"), "new");
});

test("model requests sign in with the stored token and refresh it once when it expires", async () => {
  await connect({ userId: "u-runtime", name: "codex", kind: "openai-codex", credential: credential("fresh", hour()), models: null });
  const { oauth, calls } = fakeOAuth();
  const { auth, vault, refs } = await runtimeFor("u-runtime", oauth);

  assert.equal(await auth("u-runtime/codex"), "fresh");
  assert.deepEqual(calls, []);

  await client.query("UPDATE v2.byok_providers SET secret = $1 WHERE user_id = 'u-runtime'", [
    box.seal(JSON.stringify(credential("stale", Date.now() - 1_000)), { userId: "u-runtime", name: "codex" }),
  ]);
  assert.deepEqual(await Promise.all([auth("u-runtime/codex"), auth("u-runtime/codex")]), ["stale-2", "stale-2"]);
  assert.deepEqual(calls, ["refresh-stale"]);
  const codex = refs.get("u-runtime/codex");
  assert.ok(codex);
  assert.equal((await vault.read(codex))?.access, "stale-2");
});

test("a refresh that never reached OpenAI keeps the sign-in and retries", async (t) => {
  await connect({ userId: "u-presend", name: "codex", kind: "openai-codex", credential: credential("stale", Date.now() - 1_000), models: null });
  let reachable = false;
  const calls = stubFetch(t, () => {
    if (reachable) return tokens("fresh");
    throw new TypeError("fetch failed", { cause: Object.assign(new Error("connect ECONNREFUSED"), { code: "ECONNREFUSED" }) });
  });
  const { auth } = await runtimeFor("u-presend", byokOAuth("openai-codex"));

  await assert.rejects(auth("u-presend/codex"));
  assert.deepEqual(await stateOf("u-presend"), { status: "active", error: null, refresh_claim: null });

  reachable = true;
  assert.equal(await auth("u-presend/codex"), "fresh");
  assert.equal(new URLSearchParams(calls.at(-1)?.body).get("refresh_token"), "refresh-stale");
  const [provider] = (await listByokProviders(db, "u-presend")).providers;
  assert.deepEqual([provider?.account, provider?.plan], ["ada@example.com", "plus"]);
});

test("a rejected refresh stops the provider at once; after an unknown outcome its token serves until it expires; neither is resent", async (t) => {
  let answer = () => new Response("", { status: 500 });
  const calls = stubFetch(t, () => answer());
  for (const [userId, response, expires, serves] of [
    ["u-rejected", () => new Response('{"error":{"code":"refresh_token_reused"}}', { status: 400 }), hour(), false],
    ["u-unknown", () => new Response("upstream connect error", { status: 502 }), hour(), true],
    ["u-unknown-expiring", () => new Response("upstream connect error", { status: 502 }), Date.now() + 3 * 60_000, true],
    ["u-unknown-expired", () => new Response("upstream connect error", { status: 502 }), Date.now() - 1_000, false],
  ] as const) {
    answer = response;
    await connect({ userId, name: "codex", kind: "openai-codex", credential: credential("live", expires), models: null });
    const { auth, vault, refs, changed } = await runtimeFor(userId, byokOAuth("openai-codex"));
    const ref = refs.get(`${userId}/codex`);
    assert.ok(ref);
    await refreshByokProvider(vault, ref, BYOK_REFRESH_LEAD_MS).catch(() => false);
    const state = await stateOf(userId);
    assert.equal(state?.status, "needs_reauth");
    assert.equal(state?.refresh_claim, null);
    await settle();
    assert.deepEqual(changed, [[userId]]);

    const sent = calls.length;
    if (serves) assert.equal(await auth(`${userId}/codex`), "live");
    else await assert.rejects(auth(`${userId}/codex`), /needs to sign in again in Settings/);
    await refreshByokProvider(vault, ref, BYOK_REFRESH_LEAD_MS).catch(() => false);
    assert.equal(calls.length, sent);
  }
});

test("a refresh claim left by a process that never reported back requires a new sign-in; a live token still serves", async (t) => {
  await connect({ userId: "u-claimed", name: "codex", kind: "openai-codex", credential: credential("stale", Date.now() - 1_000), models: null });
  await client.query("UPDATE v2.byok_providers SET refresh_claim = 'x', refresh_claimed_at = now() - interval '2 minutes' WHERE user_id = 'u-claimed'");
  const calls = stubFetch(t, () => tokens("fresh"));
  const { auth } = await runtimeFor("u-claimed", byokOAuth("openai-codex"));

  await assert.rejects(auth("u-claimed/codex"), /needs to sign in again/);
  assert.equal(calls.length, 0);
  assert.match((await stateOf("u-claimed"))?.error ?? "", /did not report back/);

  await connect({ userId: "u-claimed-live", name: "codex", kind: "openai-codex", credential: credential("live", Date.now() + 3 * 60_000), models: null });
  await client.query("UPDATE v2.byok_providers SET refresh_claim = 'x', refresh_claimed_at = now() - interval '2 minutes' WHERE user_id = 'u-claimed-live'");
  const live = await runtimeFor("u-claimed-live", byokOAuth("openai-codex"));
  assert.equal(await live.auth("u-claimed-live/codex"), "live");
  assert.equal((await stateOf("u-claimed-live"))?.status, "needs_reauth");
  assert.equal(calls.length, 0);
});

test("a shared provider works for its grantee as <owner>/<name> until it is revoked or left", async () => {
  await user("u-alice", "alice");
  await user("u-bob", "bob");
  await user("u-carol", "carol");
  await connect({ userId: "u-alice", name: "codex", kind: "openai-codex", credential: credential("alice-token", hour()), models: null });

  await assert.rejects(grantByokProvider(db, { ownerId: "u-alice", name: "codex", username: "alice" }), /cannot be shared with its owner/);
  await assert.rejects(grantByokProvider(db, { ownerId: "u-alice", name: "codex", username: "nobody" }), (error: ByokRequestError) => error.status === 404);
  const granted = await grantByokProvider(db, { ownerId: "u-alice", name: "codex", username: "@Bob" });
  assert.deepEqual([granted.created, granted.granteeId, granted.catalogName], [true, "u-bob", "alice/codex"]);
  assert.equal((await grantByokProvider(db, { ownerId: "u-alice", name: "codex", username: "bob" })).created, false);
  await grantByokProvider(db, { ownerId: "u-alice", name: "codex", username: "carol" });

  const bob = await runtimeFor("u-bob", fakeOAuth().oauth);
  assert.deepEqual([...bob.refs.keys()], ["alice/codex"]);
  assert.equal(await bob.auth("alice/codex"), "alice-token");

  const lists = await listByokProviders(db, "u-bob");
  assert.deepEqual(lists.providers, []);
  assert.equal(lists.shared[0]?.name, "alice/codex");
  assert.equal(lists.shared[0]?.owner.username, "alice");
  assert.ok(!JSON.stringify(lists).includes("alice-token"));
  assert.deepEqual((await listByokProviders(db, "u-alice")).providers[0]?.grants.map((grant) => grant.user.username), ["bob", "carol"]);

  await revokeByokGrant(db, { ownerId: "u-alice", name: "codex", granteeId: "u-bob" });
  await assert.rejects(bob.auth("alice/codex"), /no longer shared with you/);

  const carol = await runtimeFor("u-carol", fakeOAuth().oauth);
  assert.equal(await carol.auth("alice/codex"), "alice-token");
  assert.deepEqual(await leaveByokProvider(db, { userId: "u-carol", name: "alice/codex" }), { ownerId: "u-alice" });
  await assert.rejects(carol.auth("alice/codex"), /no longer shared with you/);
  assert.deepEqual((await listByokProviders(db, "u-alice")).providers[0]?.grants, []);
});

test("providers are named <owner>/<name>, so connecting and sharing need a username", async () => {
  await user("u-anon", null);
  await user("u-dave", "dave");
  await assert.rejects(
    saveByokProvider(db, box, { userId: "u-anon", name: "codex", kind: "openai-codex", credential: credential("t", hour()), models: null }),
    (error: ByokRequestError) => error.status === 400 && /Set a username before connecting/.test(error.message),
  );
  await client.query("UPDATE v2.user_profiles SET username = 'anon' WHERE user_uuid = 'u-anon'");
  await connect({ userId: "u-anon", name: "codex", kind: "openai-codex", credential: credential("t", hour()), models: null });
  assert.deepEqual((await listByokRuntimeProviders(db, "u-anon")).map((provider) => provider.name), ["anon/codex"]);

  await client.query("UPDATE v2.user_profiles SET username = NULL WHERE user_uuid = 'u-anon'");
  assert.deepEqual(await listByokRuntimeProviders(db, "u-anon"), []);
  await assert.rejects(grantByokProvider(db, { ownerId: "u-anon", name: "codex", username: "dave" }), /Set a username/);
});

test("a reached usage limit pauses the provider for everyone until it resets", async () => {
  await user("u-erin", "erin");
  await user("u-finn", "finn");
  await connect({ userId: "u-erin", name: "codex", kind: "openai-codex", credential: credential("erin-token", hour()), models: null });
  await grantByokProvider(db, { ownerId: "u-erin", name: "codex", username: "finn" });

  const resetAt = usageLimitResetAt("You have hit your ChatGPT usage limit (pro plan). Try again in ~42 min.");
  assert.ok(resetAt && Math.abs(resetAt.getTime() - (Date.now() + 43 * 60_000)) < 5_000);
  assert.equal(usageLimitResetAt("rate limited by upstream"), null);
  assert.equal(usageLimitResetAt("You have hit your ChatGPT usage limit."), null);

  const finn = await runtimeFor("u-finn", fakeOAuth().oauth);
  const shared = finn.refs.get("erin/codex");
  assert.ok(shared && resetAt);
  await finn.vault.setCooldown(shared, resetAt);
  await settle();
  assert.deepEqual(finn.changed, [["u-erin", "u-finn"]]);
  await assert.rejects(finn.auth("erin/codex"), /reached its usage limit; try again in ~43 min/);
  assert.ok((await listByokProviders(db, "u-erin")).providers[0]?.cooldownUntil);

  await client.query("UPDATE v2.byok_providers SET cooldown_until = now() - interval '1 minute' WHERE user_id = 'u-erin'");
  assert.equal(await finn.auth("erin/codex"), "erin-token");
  assert.equal((await listByokProviders(db, "u-finn")).shared[0]?.cooldownUntil, null);
});

test("owners see each user's session usage recorded under <owner>/<name>; a provider connected again starts without it", async () => {
  await user("u-gus", "gus");
  await user("u-hal", "hal");
  await connect({ userId: "u-gus", name: "codex", kind: "openai-codex", credential: credential("t", hour()), models: null });
  await grantByokProvider(db, { ownerId: "u-gus", name: "codex", username: "hal" });

  const space = "00000000-0000-4000-8000-000000000001";
  const session = "00000000-0000-4000-8000-00000000000a";
  const record = (userId: string | null, provider: string, totalTokens: number, message: { role?: string; meta?: Record<string, unknown>; errorMessage?: string } = {}) => recordModelUsage(
    db,
    llmMessageUsageRecords(
      {
        id: crypto.randomUUID(),
        sessionId: session,
        role: message.role ?? "assistant",
        provider,
        model: "gpt-6-sol",
        usage: { totalTokens },
        meta: { credential: "user", ...message.meta },
        errorMessage: message.errorMessage ?? null,
        stopReason: message.errorMessage ? "error" : "stop",
        createdAt: new Date(),
      },
      { spaceId: space, userId, attribution: null },
    ),
  );
  await record("u-hal", "gus/codex", 120);
  await record("u-hal", "gus/codex", 15, { errorMessage: "failed" });
  await record("u-hal", "gus/codex", 30, { role: "system", meta: { messageKind: "compacted", compaction: { providerCallCount: 2 } } });
  await record("u-gus", "gus/codex", 7);
  await record("u-hal", "codex", 500);
  await record(null, "gus/codex", 1_000);

  const usage = (await listByokProviders(db, "u-gus")).providers[0]?.usage;
  assert.deepEqual(usage?.map((item) => [item.user.username, item.requests, item.totalTokens]), [["hal", 4, 165], ["gus", 1, 7]]);

  assert.deepEqual((await deleteByokProvider(db, "u-gus", "codex")).sort(), ["u-gus", "u-hal"]);
  assert.deepEqual(await listByokRuntimeProviders(db, "u-hal"), []);
  await client.query("UPDATE v2.model_usage_stats_hourly SET bucket_start_at = bucket_start_at - interval '1 hour'");
  await connect({ userId: "u-gus", name: "codex", kind: "openai-codex", credential: credential("t", hour()), models: null });
  assert.deepEqual((await listByokProviders(db, "u-gus")).providers[0]?.usage, []);
});

test("BYOK providers join the catalog as user credentials and never replace a platform provider", () => {
  const platform = { providers: { cohub: { models: [{ id: "m" }] } } };
  const merged = withByokProviders(
    { providers: { cohub: { models: [{ id: "m", credential: "platform" as const }] }, codex: { apiKey: "user-key", models: [{ id: "x" }] } } },
    { platform, providers: [{ id: "p1", name: "codex", kind: "openai-codex", models: ["gpt-6-sol"] }, { id: "p2", name: "cohub", kind: "openai-codex" }] },
  );
  assert.deepEqual(merged.providers.cohub?.models, [{ id: "m", credential: "platform" }]);
  assert.equal(merged.providers.codex?.apiKey, undefined);
  assert.deepEqual(merged.providers.codex?.models?.map((item) => [item.id, item.credential, item.cost?.input]), [["gpt-6-sol", "user", 0]]);
  assert.ok(createByokAuthSource(merged, createByokVault(db, box))?.oauth("codex"));
});

test("a byok reference written into a models.json is not trusted", () => {
  const forged = JSON.parse(JSON.stringify(withByokProviders({ providers: {} }, { platform: null, providers: [{ id: "p1", name: "codex", kind: "openai-codex" }] })));
  assert.ok(forged.providers.codex.byok.id);
  assert.equal(createByokAuthSource(forged, createByokVault(db, box)), undefined);
});

test("a usage-limit response from the provider starts the cooldown", async (t) => {
  await connect({ userId: "u-ivy", name: "codex", kind: "openai-codex", credential: credential(jwt({ "https://api.openai.com/auth": { chatgpt_account_id: "acct" } }), hour()), models: ["gpt-6-sol"] });
  const resetsAt = Math.floor(Date.now() / 1000) + 30 * 60;
  const calls = stubFetch(t, () => Response.json({ error: { type: "usage_limit_reached", plan_type: "pro", resets_at: resetsAt } }, { status: 429 }));
  const vault = createByokVault(db, box);
  const refs = new Map((await listByokRuntimeProviders(db, "u-ivy")).map((provider) => [provider.name, provider]));
  const provider = withByokProviders({ providers: {} }, { platform: null, providers: [...refs.values()] }).providers["u-ivy/codex"];
  const def = provider?.models?.find((item) => item.id === "gpt-6-sol");
  assert.ok(provider && def);
  const model = { ...codexModel("u-ivy/codex"), headers: provider.headers };
  const { oauth } = fakeOAuth();
  const models = createModelsFromRegistry({
    getAvailable: () => [model],
    getApiKey: () => undefined,
    getHeaders: () => undefined,
    byok: {
      credentials: createByokCredentialStore(vault, refs),
      oauth: () => oauth,
      reportUsageLimit: (name, until) => {
        const ref = refs.get(name);
        if (ref) void vault.setCooldown(ref, until);
      },
      reportUnauthorized: (name, accessToken) => {
        const ref = refs.get(name);
        if (ref) void vault.rejectAccess(ref, accessToken);
      },
    },
  });

  const message = await models.streamSimple(model, { messages: [{ role: "user", content: "hi", timestamp: Date.now() }] }, { transport: "sse" }).result();
  assert.equal(message.stopReason, "error");
  assert.match(message.errorMessage ?? "", /usage limit/);
  assert.equal(calls[0]?.headers.get("originator"), "codex-tui");
  assert.match(calls[0]?.headers.get("user-agent") ?? "", /^codex-tui\/0\.169\.0 /);
  await settle();
  const cooldown = (await listByokProviders(db, "u-ivy")).providers[0]?.cooldownUntil;
  assert.ok(cooldown && Math.abs(Date.parse(cooldown) - (resetsAt * 1000 + 60_000)) < 90_000);
});

const upstreamModel = (slug: string, extra: Record<string, unknown> = {}) => ({
  slug,
  visibility: "list",
  supported_in_api: true,
  available_in_plans: ["plus", "pro"],
  minimal_client_version: "0.144.0",
  priority: 5,
  ...extra,
});

test("models are pi's catalog entries for what the account lists on its plan, in its order, and none until discovered", async (t) => {
  const calls = stubFetch(t, () => Response.json({
    models: [
      upstreamModel("gpt-6-sol", { priority: 8 }),
      upstreamModel("gpt-6.1-terra", { priority: 2, minimal_client_version: "0.166.0" }),
      upstreamModel("gpt-6-luna", { visibility: "hide" }),
      upstreamModel("gpt-5.6-sol", { available_in_plans: ["pro"] }),
      upstreamModel("gpt-6-astra", { minimal_client_version: "0.200.0" }),
      upstreamModel("gpt-9-unknown", { priority: 1 }),
    ],
  }));
  const account = credential(jwt({ "https://api.openai.com/auth": { chatgpt_plan_type: "plus", chatgpt_account_id: "acct-1" } }), hour());
  const models = await discoverByokModels("openai-codex", account);

  assert.deepEqual(models, ["gpt-9-unknown", "gpt-6.1-terra", "gpt-6-sol"]);
  assert.match(calls[0]?.url ?? "", /\/backend-api\/codex\/models\?client_version=0\.169\.0$/);
  assert.equal(calls[0]?.headers.get("chatgpt-account-id"), "acct-1");
  assert.equal(calls[0]?.headers.get("originator"), "codex-tui");

  const saved = await connect({ userId: "u-models", name: "codex", kind: "openai-codex", credential: account, models });
  assert.deepEqual(saved.models, [{ id: "gpt-6.1-terra", name: "GPT-6.1 Terra" }, { id: "gpt-6-sol", name: "GPT-6 Sol" }]);
  const [ref] = await listByokRuntimeProviders(db, "u-models");
  assert.ok(ref);
  const sol = withByokProviders({ providers: {} }, { platform: null, providers: [ref] }).providers["u-models/codex"]?.models?.[1];
  const piSol = openaiCodexProvider().getModels().find((model) => model.id === "gpt-6-sol");
  assert.deepEqual(
    [sol?.api, sol?.contextWindow, sol?.thinkingLevelMap, sol?.compat],
    [piSol?.api, piSol?.contextWindow, piSol?.thinkingLevelMap, piSol?.compat],
  );

  assert.equal(await saveByokModels(db, ref.id, models), false);
  assert.equal(await saveByokModels(db, ref.id, models.slice(1)), true);
  const undiscovered = await connect({ userId: "u-models", name: "codex", kind: "openai-codex", credential: account, models: null });
  assert.deepEqual(undiscovered.models, []);
});

test("a sign-in link completes with the address it redirected to", async (t) => {
  const authorization = createByokAuthorization("openai-codex");
  const link = new URL(authorization.url);
  assert.equal(link.searchParams.get("redirect_uri"), "http://localhost:1455/auth/callback");
  assert.equal(link.searchParams.get("code_challenge"), createHash("sha256").update(authorization.verifier).digest("base64url"));
  const calls = stubFetch(t, () => tokens("linked"));

  await assert.rejects(completeByokAuthorization("openai-codex", "code=abc", authorization), ByokCallbackError);
  await assert.rejects(
    completeByokAuthorization("openai-codex", "http://localhost:1455/auth/callback?code=abc&state=other", authorization),
    /different sign-in/,
  );
  await assert.rejects(
    completeByokAuthorization("openai-codex", `http://localhost:1455/auth/callback?error=access_denied&state=${authorization.state}`, authorization),
    /not approved: access_denied/,
  );
  assert.equal(calls.length, 0);

  const signedIn = await completeByokAuthorization("openai-codex", `http://localhost:1455/auth/callback?code=abc&state=${authorization.state}`, authorization);
  const sent = new URLSearchParams(calls[0]?.body);
  assert.deepEqual([sent.get("code"), sent.get("code_verifier"), sent.get("redirect_uri")], ["abc", authorization.verifier, "http://localhost:1455/auth/callback"]);
  assert.equal(signedIn.access, "linked");
  assert.deepEqual(describeByokCredential("openai-codex", signedIn), { account: "ada@example.com", plan: "plus" });
});

test("a device code sign-in shows the code, waits for approval and exchanges it", async (t) => {
  let polls = 0;
  const calls = stubFetch(t, ({ url }) => {
    if (url.endsWith("/deviceauth/usercode")) return Response.json({ device_auth_id: "dev-1", user_code: "ABCD-1234", interval: 0.01 });
    if (url.endsWith("/deviceauth/token")) {
      polls += 1;
      return polls < 2 ? new Response("pending", { status: 403 }) : Response.json({ authorization_code: "auth-code", code_verifier: "device-verifier" });
    }
    return tokens("device");
  });
  const codes: string[] = [];
  const signedIn = await runByokDeviceLogin("openai-codex", {
    signal: AbortSignal.timeout(5_000),
    onDeviceCode: (code) => codes.push(`${code.userCode} ${code.verificationUri}`),
  });

  assert.deepEqual(codes, ["ABCD-1234 https://auth.openai.com/codex/device"]);
  assert.equal(polls, 2);
  const exchange = new URLSearchParams(calls.at(-1)?.body);
  assert.deepEqual([exchange.get("code"), exchange.get("code_verifier"), exchange.get("redirect_uri")], ["auth-code", "device-verifier", "https://auth.openai.com/deviceauth/callback"]);
  assert.equal(signedIn.access, "device");
});

const accessToken = (label: string) => jwt({ label, "https://api.openai.com/auth": { chatgpt_account_id: "acct-1" } });

test("an access token the provider rejects is refreshed once; rejected again, or with no refresh left, it stops", async (t) => {
  const calls = stubFetch(t, ({ url }) => url.endsWith("/oauth/token")
    ? Response.json({ access_token: accessToken("fresh"), refresh_token: "refresh-fresh", id_token: idToken, expires_in: 864_000 })
    : Response.json({ error: { message: "Your authentication token has been invalidated." } }, { status: 401 }));
  const refreshes = () => calls.filter((call) => call.url.endsWith("/oauth/token")).length;
  await connect({ userId: "u-401", name: "codex", kind: "openai-codex", credential: credential(accessToken("live"), hour()), models: null });
  const { auth, prompt } = await runtimeFor("u-401", byokOAuth("openai-codex"));

  const replies = await Promise.all([prompt("u-401/codex"), prompt("u-401/codex")]);
  assert.deepEqual(replies.map((reply) => reply.stopReason), ["error", "error"]);
  await settle();
  assert.equal(refreshes(), 1);
  assert.equal(await auth("u-401/codex"), accessToken("fresh"));

  await prompt("u-401/codex");
  await settle();
  assert.equal(refreshes(), 1);
  assert.equal((await stateOf("u-401"))?.status, "needs_reauth");
  await assert.rejects(auth("u-401/codex"), /needs to sign in again/);

  await connect({ userId: "u-401-unknown", name: "codex", kind: "openai-codex", credential: credential(accessToken("live"), hour()), models: null });
  await client.query("UPDATE v2.byok_providers SET status = 'needs_reauth' WHERE user_id = 'u-401-unknown'");
  const unknown = await runtimeFor("u-401-unknown", byokOAuth("openai-codex"));
  assert.equal(await unknown.auth("u-401-unknown/codex"), accessToken("live"));
  await unknown.prompt("u-401-unknown/codex");
  await settle();
  assert.equal(refreshes(), 1);
  await assert.rejects(unknown.auth("u-401-unknown/codex"), /needs to sign in again/);
});

test("quotas are read as they are looked at: one read per stale window for owner and grantees, for display only", async (t) => {
  await user("u-gwen", "gwen");
  await user("u-hank", "hank");
  await connect({ userId: "u-gwen", name: "codex", kind: "openai-codex", credential: credential("gwen-token", hour()), models: null });
  await grantByokProvider(db, { ownerId: "u-gwen", name: "codex", username: "hank" });
  const resetsAt = Math.floor(Date.now() / 1000) + 3_600;
  const calls = stubFetch(t, () => Response.json({
    plan_type: "pro",
    rate_limit: { primary_window: { used_percent: 100, limit_window_seconds: 18_000, reset_at: resetsAt }, secondary_window: { used_percent: 20.4, limit_window_seconds: 604_800, reset_after_seconds: 86_400 } },
    additional_rate_limits: [{ limit_name: "GPT-5.3-Codex-Spark", metered_feature: "codex_bengalfox", rate_limit: { primary_window: { used_percent: 3 } } }, { rate_limit: null }],
  }));
  const vault = createByokVault(db, box);

  const [byOwner, byGrantee] = await Promise.all([refreshByokLimits(db, vault, "u-gwen"), refreshByokLimits(db, vault, "u-hank")]);
  assert.equal(calls.length, 1, "concurrent viewers share one read");
  assert.match(calls[0]?.url ?? "", /\/backend-api\/wham\/usage$/);
  assert.equal(calls[0]?.headers.get("authorization"), "Bearer gwen-token");
  assert.equal(byOwner.length + byGrantee.length, 1);

  const [owned] = (await listByokProviders(db, "u-gwen")).providers;
  assert.deepEqual(owned?.limits?.windows.map((window) => [window.id, window.minutes, window.usedPercent, window.label]), [
    ["codex:primary", 300, 100, undefined], ["codex:secondary", 10_080, 20, undefined], ["codex_bengalfox:primary", null, 3, "GPT-5.3-Codex-Spark"],
  ]);
  assert.equal(owned?.limits?.plan, "pro");
  assert.equal(owned?.cooldownUntil, null, "only a refused request pauses the provider");
  assert.deepEqual((await listByokProviders(db, "u-hank")).shared[0]?.limits, owned?.limits);

  assert.deepEqual(await refreshByokLimits(db, vault, "u-hank"), [], "a fresh read is not repeated");
  assert.equal(calls.length, 1);

  await connect({ userId: "u-gwen", name: "codex", kind: "openai-codex", credential: credential("gwen-new", hour()), models: null });
  assert.equal((await listByokProviders(db, "u-gwen")).providers[0]?.limits, null, "a new sign-in may be another account");
});

