import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { PGlite } from "@electric-sql/pglite";
import { pg_trgm } from "@electric-sql/pglite/contrib/pg_trgm";
import * as schema from "@cohub/db";
import {
  ByokProviderConflictError,
  createByokSecretBox,
  createByokVault,
  listByokProviders,
  listByokRuntimeProviders,
  saveByokProvider,
  type ByokDb,
} from "@cohub/core/byok";
import {
  ByokSignInRequiredError,
  createByokCredentialStore,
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
const codexAccess = jwt({
  "https://api.openai.com/profile": { email: "ada@example.com" },
  "https://api.openai.com/auth": { chatgpt_plan_type: "pro" },
});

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

function fakeOAuth(refresh: (current: OAuthCredential) => Promise<OAuthCredential>) {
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

async function runtimeModels(userId: string, oauth: OAuthAuth, onSignInRequired?: (userId: string) => void) {
  const vault = createByokVault(db, box, { onSignInRequired });
  const refs = new Map((await listByokRuntimeProviders(db, userId)).map((provider) => [provider.name, provider]));
  const model = codexModel("codex");
  const models = createModelsFromRegistry({
    getAvailable: () => [model],
    getApiKey: () => undefined,
    getHeaders: () => undefined,
    byok: { credentials: createByokCredentialStore(vault, refs), oauth: (name) => refs.has(name) ? oauth : undefined },
  });
  return { models, model, vault, refs };
}

test("saving a provider seals the credential and lists account details without secrets", async () => {
  const saved = await saveByokProvider(db, box, { userId: "u-save", name: "codex", kind: "openai-codex", credential: credential(codexAccess, Date.now() + 3_600_000) });
  assert.equal(saved.account, "ada@example.com");
  assert.equal(saved.plan, "pro");
  assert.equal(saved.status, "active");
  assert.ok(saved.models.length > 0);
  assert.ok(!JSON.stringify(saved).includes(codexAccess));

  const [row] = (await client.query<{ secret: string }>("SELECT secret FROM v2.byok_providers WHERE user_id = 'u-save'")).rows;
  assert.ok(row?.secret.startsWith("v1."));
  assert.ok(!row.secret.includes("refresh-"));
  assert.throws(() => box.open(row.secret, { userId: "u-other", name: "codex" }));
  assert.deepEqual((await listByokProviders(db, "u-save")).map((item) => item.name), ["codex"]);
});

test("connecting a taken name of another kind is a conflict; the same kind replaces the sign-in", async () => {
  await saveByokProvider(db, box, { userId: "u-reconnect", name: "codex", kind: "openai-codex", credential: credential("old", Date.now() + 3_600_000) });
  await client.query("UPDATE v2.byok_providers SET status = 'needs_reauth', error = 'expired' WHERE user_id = 'u-reconnect'");
  await client.query("UPDATE v2.byok_providers SET kind = 'other' WHERE user_id = 'u-reconnect'");
  await assert.rejects(
    saveByokProvider(db, box, { userId: "u-reconnect", name: "codex", kind: "openai-codex", credential: credential("new", Date.now() + 3_600_000) }),
    ByokProviderConflictError,
  );
  await client.query("UPDATE v2.byok_providers SET kind = 'openai-codex' WHERE user_id = 'u-reconnect'");

  const saved = await saveByokProvider(db, box, { userId: "u-reconnect", name: "codex", kind: "openai-codex", credential: credential("new", Date.now() + 3_600_000) });
  assert.equal(saved.status, "active");
  assert.equal(saved.error, null);
  const [provider] = await listByokRuntimeProviders(db, "u-reconnect");
  assert.ok(provider);
  assert.equal((await createByokVault(db, box).read(provider.id))?.access, "new");
});

test("model requests sign in with the stored token and refresh it once when it expires", async () => {
  await saveByokProvider(db, box, { userId: "u-runtime", name: "codex", kind: "openai-codex", credential: credential("fresh", Date.now() + 3_600_000) });
  const { oauth, calls } = fakeOAuth(async (current) => credential(`${current.access}-2`, Date.now() + 3_600_000));
  const { models, model, vault, refs } = await runtimeModels("u-runtime", oauth);

  assert.equal((await models.getAuth(model))?.auth.apiKey, "fresh");
  assert.deepEqual(calls, []);

  await client.query("UPDATE v2.byok_providers SET secret = $1 WHERE user_id = 'u-runtime'", [
    box.seal(JSON.stringify(credential("stale", Date.now() - 1_000)), { userId: "u-runtime", name: "codex" }),
  ]);
  const [first, second] = await Promise.all([models.getAuth(model), models.getAuth(model)]);
  assert.equal(first?.auth.apiKey, "stale-2");
  assert.equal(second?.auth.apiKey, "stale-2");
  assert.deepEqual(calls, ["refresh-stale"]);
  assert.equal((await vault.read(refs.get("codex")!.id))?.access, "stale-2");
});

test("a rejected refresh token asks the owner to sign in again; a transient failure keeps the provider", async () => {
  await saveByokProvider(db, box, { userId: "u-revoked", name: "codex", kind: "openai-codex", credential: credential("stale", Date.now() - 1_000) });
  let failure = "OpenAI Codex token refresh error: fetch failed";
  const { oauth } = fakeOAuth(async () => { throw new Error(failure); });
  const changed: string[] = [];
  const { models, model } = await runtimeModels("u-revoked", oauth, (userId) => changed.push(userId));

  await assert.rejects(models.getAuth(model), /fetch failed/);
  assert.equal((await listByokProviders(db, "u-revoked"))[0]?.status, "active");

  failure = 'OpenAI Codex token refresh failed (401): {"error":"refresh_token_reused"}';
  await assert.rejects(models.getAuth(model), /refresh_token_reused/);
  const [provider] = await listByokProviders(db, "u-revoked");
  assert.equal(provider?.status, "needs_reauth");
  assert.match(provider?.error ?? "", /refresh_token_reused/);
  assert.deepEqual(changed, ["u-revoked"]);

  await assert.rejects(models.getAuth(model), (error: Error) => error.message.includes(new ByokSignInRequiredError("codex").message));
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
