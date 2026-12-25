import assert from "node:assert/strict";
import { createHash, createHmac, createSecretKey, generateKeyPairSync, randomBytes, randomUUID, verify } from "node:crypto";
import { test } from "node:test";
import { drizzle } from "drizzle-orm/pglite";
import * as schema from "@cohub/db";
import { resolveRuntimeModelsConfig } from "@cohub/infra/config-runtime/models";
import { createOwnerProofIssuer, createSessionProofIssuer, loadOwnerProofIssuer, loadSessionProofIssuer } from "@cohub/model-runtime/acp-session-proof";
import { createTestDatabase } from "../../../../scripts/test/database.mjs";
import type { RequestPrincipal } from "../lib/middleware.js";
import type { PreviewSessionPrincipal } from "../preview-sessions.js";
import { completionRequestInit } from "./completion-fetch.js";
import { completionOwnerFetch, hasCompletionReference, readCompletionOwner } from "./completion-owner.js";
import { CompletionModelRegistry } from "./completion-registry.js";

const { privateKey, publicKey } = generateKeyPairSync("ed25519");
const origin = "https://relay.invalid";
const config = { origin, tenant: randomUUID(), audience: "offline", signingKey: privateKey, aliasKey: createSecretKey(randomBytes(32)) };
const issuer = createOwnerProofIssuer(config);
const owner = { user: randomUUID(), space: randomUUID() };
const model = { id: "gemini-helium", provider: "cohub", api: "google-generative-ai", credential: "platform", baseUrl: `${origin}/v1beta` };
const protocol = "acp-gemini-owner-v1";
const header = "X-ACP-Session-Proof";
const endpoint = `${model.baseUrl}/models/${model.id}:`;
const init = {
  method: "POST", body: ' { "contents": [{"role":"user","parts":[{"text":"π"}]}] }\n',
  headers: {
    "content-type": "application/json", "x-acp-session-proof": "untrusted", "X-ACP-Archive-Proof": "external",
    "X-ACP-Previous-Response-ID": "external", "X-LiteLLM-Track-Extra": "untrusted", "session-id": "untrusted",
    traceparent: "trace", "X-Session-Affinity": "route",
  },
};

test("owner and session switches are independent and fail closed on invalid configuration", () => {
  assert.equal(loadOwnerProofIssuer({}), undefined);
  assert.equal(loadOwnerProofIssuer({ COHUB_ACP_SESSION_PROOF_ENABLED: "true" }), undefined);
  assert.equal(loadSessionProofIssuer({ COHUB_ACP_OWNER_PROOF_ENABLED: "true" }), undefined);
  assert.equal(loadOwnerProofIssuer({ COHUB_ACP_OWNER_PROOF_ENABLED: "false" }), undefined);
  for (const value of ["1", "true"]) assert.throws(() => loadOwnerProofIssuer({ COHUB_ACP_OWNER_PROOF_ENABLED: value }));
});

test("explicit session, archive and response references exclude owner lookup; routing hints do not", () => {
  const hints = new Headers({ "x-session-affinity": "route", "x-litellm-track-extra": "external", [header]: "external" });
  assert.equal(hasCompletionReference({ promptCacheKey: "save", userId: randomUUID() }, hints), false);
  for (const field of ["previousResponseId", "previous_response_id", "sessionId", "session_id"]) {
    assert.ok(hasCompletionReference({ [field]: randomUUID() }, hints));
  }
  for (const name of ["X-ACP-Previous-Response-ID", "X-ACP-Archive-Proof", "session-id", "session_id"]) {
    assert.ok(hasCompletionReference({}, new Headers({ [name]: randomUUID() })));
  }
});

function aliases(request: Request) {
  const proof = request.headers.get(header);
  assert.ok(proof && /^o1:offline:\d{10}(:[0-9a-f]{32}){4}\.[0-9a-f]{128}$/.test(proof));
  const [prefix, signature] = proof.split(".");
  assert.ok(prefix && signature);
  const fields = prefix.split(":");
  assert.ok(fields.slice(3).every((field) => field !== "0".repeat(32)));
  assert.ok(Math.abs(Date.now() / 1000 - Number(fields[2])) < 60);
  return { prefix, signature: Buffer.from(signature, "hex"), nonce: fields[3], scope: fields.slice(4) };
}

test("first turns and follow-ups sign exact bytes with only the owner aliases and fresh nonces", async () => {
  const alias = (field: string, ...ids: string[]) => createHmac("sha256", config.aliasKey)
    .update(JSON.stringify([protocol, config.audience, field, config.tenant, ...ids])).digest("hex").slice(0, 32);
  const expected = [alias("tenant"), alias("user", owner.user), alias("space", owner.space)];
  const nonces = new Set();
  const history = JSON.parse(init.body).contents;
  const followUp = JSON.stringify({ contents: [...history, { role: "model", parts: [{ text: "answer" }] }, ...history] });
  for (const id of ["gemini-4-neon", "gemini-4-carbon", "gemini-4-hydrogen", "gemini-helium"]) {
    for (const action of ["generateContent", "streamGenerateContent?alt=sse"]) {
      const url = new URL(`${model.baseUrl}/models/${id}:${action}`);
      for (const body of [init.body, followUp, followUp]) {
        const out = await issuer.prepare(url.href, { ...model, id }, async () => owner, { ...init, body });
        assert.equal(out.redirect, "error");
        assert.equal(out.headers.get("traceparent"), "trace");
        assert.equal(out.headers.get("x-session-affinity"), "route");
        for (const name of ["X-ACP-Archive-Proof", "X-ACP-Previous-Response-ID", "session-id", "X-LiteLLM-Track-Extra"]) {
          assert.ok(!out.headers.has(name));
        }
        const { prefix, signature, nonce, scope } = aliases(out);
        assert.deepEqual(scope, expected);
        assert.ok(!nonces.has(nonce));
        nonces.add(nonce);
        const bytes = Buffer.from(await out.arrayBuffer());
        assert.deepEqual(bytes, Buffer.from(body));
        const digest = createHash("sha256").update(bytes).digest("hex");
        const message = [protocol, prefix, "POST", url.pathname, url.search.slice(1), digest].join("\n");
        assert.ok(verify(null, Buffer.from(message), publicKey, signature));
        assert.ok(!verify(null, Buffer.from(message.replace(protocol, "acp-gemini-session-v1")), publicKey, signature));
      }
    }
  }
  const chat = await createSessionProofIssuer(config).prepare(`${endpoint}generateContent`, model,
    async () => ({ ...owner, session: randomUUID(), branch: randomUUID() }), init);
  const chatAliases = chat.headers.get(header)?.split(":").slice(4, 7);
  assert.ok(chatAliases?.every((value, index) => value !== expected[index]));
  for (const key of ["user", "space"]) {
    const out = await issuer.prepare(`${endpoint}generateContent`, model, async () => ({ ...owner, [key]: randomUUID() }), init);
    assert.notDeepEqual(aliases(out).scope, expected);
  }
});

test("large JSON is signed and sent with identical UTF-8 boundaries", async () => {
  const body = JSON.stringify([`${"a".repeat(65533)}🌍`, "b".repeat(2 ** 20)]);
  const request = completionRequestInit({ ...init, body });
  assert.ok(request?.body instanceof Blob);
  const url = new URL(`${endpoint}streamGenerateContent?alt=sse`);
  const out = await issuer.prepare(url, model, async () => owner, request);
  const { prefix, signature } = aliases(out);
  const digest = createHash("sha256").update(body).digest("hex");
  assert.ok(verify(null, Buffer.from([protocol, prefix, "POST", url.pathname, "alt=sse", digest].join("\n")), publicKey, signature));
  assert.equal(await out.text(), body);
});

test("untrusted paths and targets never authorize; unsigned tracking survives", async () => {
  const deny = async () => assert.fail("unexpected authorization");
  for (const action of ["generateContent?", "generateContent?alt=sse", "streamGenerateContent", "streamGenerateContent?alt=sse&alt=sse",
    "streamGenerateContent?alt=%73se", "streamGenerateContent?alt=sse#extra", "generateContent/"]) {
    const out = await issuer.prepare(endpoint + action, model, deny, init);
    assert.ok(!out.headers.has(header));
    assert.equal(out.headers.get("x-litellm-track-extra"), "untrusted");
  }
  const url = `${endpoint}generateContent`;
  for (const change of [{ credential: "user" }, { provider: "custom" }, { api: "google-vertex" }, { id: "other" },
    { baseUrl: "https://proxy.invalid/v1beta" }, { baseUrl: "http://relay.invalid/v1beta" }]) {
    assert.ok(!(await issuer.prepare(url, { ...model, ...change }, deny, init)).headers.has(header));
  }
  const invalid: RequestInit[] = [{ method: "PUT" }, { headers: { host: "proxy.invalid" } }, { headers: { "content-encoding": "gzip" } }];
  for (const change of invalid) {
    assert.ok(!(await issuer.prepare(url, model, deny, { ...init, ...change })).headers.has(header));
  }
  await assert.rejects(issuer.transport(model, deny)(url.replace(origin, "https://other.invalid"), init), /origin/);
  await assert.rejects(issuer.transport(model, deny)(url.replace("/models/", "/x/../models/"), init), /canonical/);
});

test("an invalid owner fails before dispatch and hides signing diagnostics", async () => {
  let protectedErrors = false;
  const send = issuer.transport(model, async () => ({ ...owner, user: "" }), () => { protectedErrors = true; });
  await assert.rejects(send(`${endpoint}generateContent`, init), { message: "ACP request preparation failed" });
  assert.ok(protectedErrors);
});

test("only a matching account principal can sign, with live membership and prompt permission on every attempt", async (t) => {
  const engine = await createTestDatabase();
  t.after(() => engine.close());
  const db = drizzle(engine, { schema });
  const { user: userId, space: spaceId } = owner;
  const sub = randomUUID(), clientId = randomUUID();
  const account = { type: "user", user: { uuid: userId, sub, clientId } } as const;
  const registry = new CompletionModelRegistry([resolveRuntimeModelsConfig({ platform: { providers: { cohub: {
    baseUrl: model.baseUrl, api: model.api, apiKey: randomUUID(), models: [{ id: model.id }],
  } } } })]);
  const selected = registry.find("cohub", model.id);
  assert.ok(selected);
  const input = { model: selected, registry, userId, spaceId };
  const previewSession: PreviewSessionPrincipal = {
    type: "preview_session", typ: "preview_session", userUuid: userId, spaceId, scopes: [], iat: 1, exp: 2,
  };
  const excluded: (RequestPrincipal | null)[] = [
    null, { type: "user", user: { uuid: userId } }, { type: "user", user: { uuid: userId, sub: clientId, clientId } },
    { type: "preview_session", previewSession },
    { type: "machine_runtime", machineRuntime: { machineId: randomUUID(), ownerId: userId, session: previewSession } },
    { type: "app_session", appSession: { type: "app_session", typ: "app_session", appId: randomUUID(), spaceId, userUuid: userId,
      appScopes: [], workScopes: [], viewerScopes: [], scopes: [], iat: 1, exp: 2 } },
    { type: "execution", execution: { type: "execution", actorUserId: userId, viewerUserId: userId, spaceId, source: "service",
      appId: null, appVersionId: null, action: null, taskRunId: null, sessionId: null, turnId: null, scopes: [], attribution: null, expiresAt: 2 } },
  ];
  for (const principal of excluded) assert.equal(completionOwnerFetch(issuer, db, principal, input), undefined);
  for (const change of [{ userId: randomUUID() }, { sessionId: randomUUID() }, { model: { ...selected, credential: "user" as const } }]) {
    assert.equal(completionOwnerFetch(issuer, db, account, { ...input, ...change }), undefined);
  }
  assert.ok(completionOwnerFetch(issuer, db, account, input));
  const authorize = () => readCompletionOwner(db, userId, sub, spaceId);
  await db.insert(schema.userProfiles).values({ userUuid: userId, logtoUserId: sub, displayName: "test", source: {} });
  await db.insert(schema.spaces).values({ id: spaceId, userUuid: userId, name: "test" });
  assert.equal(await authorize(), null);
  await db.insert(schema.spaceMembers).values({ spaceId, userId, role: "builder", createdBy: userId, updatedBy: userId });
  assert.deepEqual(await authorize(), owner);
  assert.equal(await readCompletionOwner(db, userId, randomUUID(), spaceId), null);
  assert.equal(await readCompletionOwner(db, userId, sub, randomUUID()), null);
  const attempt = () => issuer.prepare(`${endpoint}generateContent`, selected, authorize, init);
  assert.ok((await attempt()).headers.has(header));
  await db.update(schema.userProfiles).set({ deactivatedAt: new Date() });
  assert.ok(!(await attempt()).headers.has(header));
  await db.update(schema.userProfiles).set({ deactivatedAt: null });
  await db.update(schema.spaces).set({ suspendedAt: new Date() });
  assert.ok(!(await attempt()).headers.has(header));
  await db.update(schema.spaces).set({ suspendedAt: null });
  await db.update(schema.spaceMembers).set({ role: "guest" });
  assert.ok(!(await attempt()).headers.has(header));
});
