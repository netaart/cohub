import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { PGlite } from "@electric-sql/pglite";
import { pg_trgm } from "@electric-sql/pglite/contrib/pg_trgm";
import * as schema from "@cohub/db";
import {
  createByokSecretBox,
  createByokVault,
  deleteByokProvider,
  grantByokProvider,
  leaveByokProvider,
  listByokProviders,
  listByokRuntimeProviders,
  recordByokUsage,
  revokeByokGrant,
  saveByokProvider,
  type ByokDb,
  type ByokRequestError,
} from "@cohub/core/byok";
import {
  createByokCredentialStore,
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
    "INSERT INTO v2.user_profiles (user_uuid, logto_user_id, username, display_name, source) VALUES ($1, $1, $2, $1, '{}')",
    [id, username],
  );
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
    },
  });
  const auth = async (name: string) => (await models.getAuth(codexModel(name)))?.auth.apiKey;
  return { auth, vault, refs, changed };
}

const settle = () => new Promise((resolve) => setTimeout(resolve, 50));

test("saving a provider seals the credential and lists account details without secrets", async () => {
  const saved = await saveByokProvider(db, box, { userId: "u-save", name: "codex", kind: "openai-codex", credential: credential(codexAccess, hour()) });
  assert.equal(saved.account, "ada@example.com");
  assert.equal(saved.plan, "pro");
  assert.equal(saved.status, "active");
  assert.ok(saved.models.length > 0);
  assert.ok(!JSON.stringify(saved).includes(codexAccess));

  const [row] = (await client.query<{ secret: string }>("SELECT secret FROM v2.byok_providers WHERE user_id = 'u-save'")).rows;
  assert.ok(row?.secret.startsWith("v1."));
  assert.ok(!row.secret.includes("refresh-"));
  assert.throws(() => box.open(row.secret, { userId: "u-other", name: "codex" }));
});

test("connecting a taken name of another kind is a conflict; the same kind replaces the sign-in", async () => {
  await saveByokProvider(db, box, { userId: "u-reconnect", name: "codex", kind: "openai-codex", credential: credential("old", hour()) });
  await client.query("UPDATE v2.byok_providers SET status = 'needs_reauth', error = 'expired', kind = 'other' WHERE user_id = 'u-reconnect'");
  await assert.rejects(
    saveByokProvider(db, box, { userId: "u-reconnect", name: "codex", kind: "openai-codex", credential: credential("new", hour()) }),
    (error: ByokRequestError) => error.status === 409,
  );
  await client.query("UPDATE v2.byok_providers SET kind = 'openai-codex' WHERE user_id = 'u-reconnect'");

  const saved = await saveByokProvider(db, box, { userId: "u-reconnect", name: "codex", kind: "openai-codex", credential: credential("new", hour()) });
  assert.equal(saved.status, "active");
  assert.equal(saved.error, null);
  const { auth } = await runtimeFor("u-reconnect", fakeOAuth().oauth);
  assert.equal(await auth("codex"), "new");
});

test("model requests sign in with the stored token and refresh it once when it expires", async () => {
  await saveByokProvider(db, box, { userId: "u-runtime", name: "codex", kind: "openai-codex", credential: credential("fresh", hour()) });
  const { oauth, calls } = fakeOAuth();
  const { auth, vault, refs } = await runtimeFor("u-runtime", oauth);

  assert.equal(await auth("codex"), "fresh");
  assert.deepEqual(calls, []);

  await client.query("UPDATE v2.byok_providers SET secret = $1 WHERE user_id = 'u-runtime'", [
    box.seal(JSON.stringify(credential("stale", Date.now() - 1_000)), { userId: "u-runtime", name: "codex" }),
  ]);
  assert.deepEqual(await Promise.all([auth("codex"), auth("codex")]), ["stale-2", "stale-2"]);
  assert.deepEqual(calls, ["refresh-stale"]);
  const codex = refs.get("codex");
  assert.ok(codex);
  assert.equal((await vault.read(codex))?.access, "stale-2");
});

test("a rejected refresh token asks the owner to sign in again; a transient failure keeps the provider", async () => {
  await saveByokProvider(db, box, { userId: "u-revoked", name: "codex", kind: "openai-codex", credential: credential("stale", Date.now() - 1_000) });
  let failure = "OpenAI Codex token refresh error: fetch failed";
  const { oauth } = fakeOAuth(async () => { throw new Error(failure); });
  const { auth, changed } = await runtimeFor("u-revoked", oauth);

  await assert.rejects(auth("codex"), /fetch failed/);
  assert.equal((await listByokProviders(db, "u-revoked")).providers[0]?.status, "active");

  failure = 'OpenAI Codex token refresh failed (401): {"error":"refresh_token_reused"}';
  await assert.rejects(auth("codex"), /refresh_token_reused/);
  const [provider] = (await listByokProviders(db, "u-revoked")).providers;
  assert.equal(provider?.status, "needs_reauth");
  assert.match(provider?.error ?? "", /refresh_token_reused/);
  await settle();
  assert.deepEqual(changed, [["u-revoked"]]);

  await assert.rejects(auth("codex"), /needs to sign in again in Settings/);
});

test("a shared provider works for its grantee as <owner>/<name> until it is revoked or left", async () => {
  await user("u-alice", "alice");
  await user("u-bob", "bob");
  await user("u-carol", "carol");
  await saveByokProvider(db, box, { userId: "u-alice", name: "codex", kind: "openai-codex", credential: credential("alice-token", hour()) });

  await assert.rejects(grantByokProvider(db, { ownerId: "u-alice", name: "codex", username: "alice" }), /cannot be shared with its owner/);
  await assert.rejects(grantByokProvider(db, { ownerId: "u-alice", name: "codex", username: "nobody" }), (error: ByokRequestError) => error.status === 404);
  await grantByokProvider(db, { ownerId: "u-alice", name: "codex", username: "@Bob" });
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

test("sharing needs the owner's username", async () => {
  await user("u-anon", null);
  await user("u-dave", "dave");
  await saveByokProvider(db, box, { userId: "u-anon", name: "codex", kind: "openai-codex", credential: credential("t", hour()) });
  await assert.rejects(grantByokProvider(db, { ownerId: "u-anon", name: "codex", username: "dave" }), /Set a username/);
});

test("a reached usage limit pauses the provider for everyone until it resets", async () => {
  await user("u-erin", "erin");
  await user("u-finn", "finn");
  await saveByokProvider(db, box, { userId: "u-erin", name: "codex", kind: "openai-codex", credential: credential("erin-token", hour()) });
  await grantByokProvider(db, { ownerId: "u-erin", name: "codex", username: "finn" });

  const resetAt = usageLimitResetAt("You have hit your ChatGPT usage limit (pro plan). Try again in ~42 min.");
  assert.ok(resetAt && Math.abs(resetAt.getTime() - (Date.now() + 43 * 60_000)) < 5_000);
  assert.equal(usageLimitResetAt("rate limited by upstream"), null);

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

test("owners see each user's requests and tokens; deleting a provider removes its grants and usage", async () => {
  await user("u-gus", "gus");
  await user("u-hal", "hal");
  await saveByokProvider(db, box, { userId: "u-gus", name: "codex", kind: "openai-codex", credential: credential("t", hour()) });
  await grantByokProvider(db, { ownerId: "u-gus", name: "codex", username: "hal" });
  const [provider] = await listByokRuntimeProviders(db, "u-gus");
  assert.ok(provider);

  const at = new Date();
  await recordByokUsage(db, { providerId: provider.id, userId: "u-hal", at, requests: 1, errors: 0, usage: { input: 100, output: 20, totalTokens: 120 } });
  await recordByokUsage(db, { providerId: provider.id, userId: "u-hal", at, requests: 2, errors: 1, usage: { input: 10, output: 5, totalTokens: 15 } });
  await recordByokUsage(db, { providerId: provider.id, userId: "u-gus", at, requests: 1, errors: 0, usage: { totalTokens: 7 } });

  const usage = (await listByokProviders(db, "u-gus")).providers[0]?.usage;
  assert.deepEqual(usage?.map((item) => [item.user.username, item.requests, item.totalTokens]), [["hal", 3, 135], ["gus", 1, 7]]);

  assert.deepEqual((await deleteByokProvider(db, "u-gus", "codex")).sort(), ["u-gus", "u-hal"]);
  assert.deepEqual(await listByokRuntimeProviders(db, "u-hal"), []);
  const [left] = (await client.query<{ count: number }>("SELECT count(*)::int AS count FROM v2.byok_provider_usage_daily WHERE provider_id = $1", [provider.id])).rows;
  assert.equal(left?.count, 0);
});

test("BYOK providers join the catalog as user credentials and never replace a platform provider", () => {
  const platform = { providers: { cohub: { models: [{ id: "m" }] } } };
  const merged = withByokProviders(
    { providers: { cohub: { models: [{ id: "m", credential: "platform" as const }] }, codex: { apiKey: "user-key", models: [{ id: "x" }] } } },
    { platform, providers: [{ id: "p1", name: "codex", kind: "openai-codex" }, { id: "p2", name: "cohub", kind: "openai-codex" }] },
  );
  assert.deepEqual(merged.providers.cohub?.models, [{ id: "m", credential: "platform" }]);
  assert.equal(merged.providers.codex?.apiKey, undefined);
  assert.ok(merged.providers.codex?.models?.every((item) => item.credential === "user" && item.cost?.input === 0));
});

test("a usage-limit response from the provider starts the cooldown", async (t) => {
  await saveByokProvider(db, box, { userId: "u-ivy", name: "codex", kind: "openai-codex", credential: credential(jwt({ "https://api.openai.com/auth": { chatgpt_account_id: "acct" } }), hour()) });
  const resetsAt = Math.floor(Date.now() / 1000) + 30 * 60;
  t.mock.method(globalThis, "fetch", async () => new Response(
    JSON.stringify({ error: { type: "usage_limit_reached", plan_type: "pro", resets_at: resetsAt } }),
    { status: 429, headers: { "content-type": "application/json" } },
  ));
  const vault = createByokVault(db, box);
  const refs = new Map((await listByokRuntimeProviders(db, "u-ivy")).map((provider) => [provider.name, provider]));
  const model = codexModel("codex");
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
    },
  });

  const message = await models.streamSimple(model, { messages: [{ role: "user", content: "hi", timestamp: Date.now() }] }, { transport: "sse" }).result();
  assert.equal(message.stopReason, "error");
  assert.match(message.errorMessage ?? "", /usage limit/);
  await settle();
  const cooldown = (await listByokProviders(db, "u-ivy")).providers[0]?.cooldownUntil;
  assert.ok(cooldown && Math.abs(Date.parse(cooldown) - (resetsAt * 1000 + 60_000)) < 90_000);
});
