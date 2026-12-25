import assert from "node:assert/strict";
import { createHash, createSecretKey, generateKeyPairSync, randomBytes, randomUUID, verify } from "node:crypto";
import { test } from "node:test";
import { eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/pglite";
import * as schema from "@cohub/db";
import { stripSessionProof } from "@cohub/model-runtime/pi-models-adapter";
import { createTestDatabase } from "../../../../scripts/test/database.mjs";
import { readSessionOwner } from "../runtime/acp-session-owner.js";
import { createSessionProofIssuer, loadSessionProofIssuer } from "@cohub/model-runtime/acp-session-proof";

const { privateKey, publicKey } = generateKeyPairSync("ed25519");
const origin = "https://relay.invalid";
const config = { origin, audience: "db_A-9", tenant: randomUUID(), signingKey: privateKey, aliasKey: createSecretKey(randomBytes(32)) };
const issuer = createSessionProofIssuer(config);
const owner = { user: randomUUID(), space: randomUUID(), session: randomUUID(), branch: randomUUID() };
const model = { credential: "platform", provider: "cohub", api: "google-generative-ai", id: "gemini-helium", baseUrl: `${origin}/v1beta` };
const header = "X-ACP-Session-Proof";
const body = ' { "contents": [{"parts":[{"text":"test-π"}]}] }\n';
const path = `/v1beta/models/${model.id}:generateContent`;
const streamPath = `/v1beta/models/${model.id}:streamGenerateContent`;
const tracking = {
  "X-Track-Extra": JSON.stringify({ user_uuid: "example-user", cohub_space_uuid: "example-space" }),
  "X-LLM-Track-Extra": JSON.stringify({ cohub_session_uuid: "example-session" }),
  "X-Litellm-Track-Extra": JSON.stringify({ cohub_turn_uuid: "example-turn", cohub_llm_round: 2 }),
  session_id: "example_session", "session-id": "example-session",
};
function request(url = origin + path, method = "POST") {
  return new Request(url, { method, body, redirect: "follow", headers: {
    [header]: "external", "content-type": "application/json", ...tracking, "X-Session-Affinity": "route",
  } });
}

test("session proofs are opt-in, with separate Ed25519 and HMAC keys", () => {
  assert.equal(loadSessionProofIssuer({}), undefined);
  assert.equal(loadSessionProofIssuer({ COHUB_ACP_SESSION_PROOF_ENABLED: "false" }), undefined);
  assert.throws(() => loadSessionProofIssuer({ COHUB_ACP_SESSION_PROOF_ENABLED: "true" }));
  const seed = privateKey.export({ format: "jwk" }).d;
  assert.ok(seed);
  for (const invalid of [{ origin: "http://relay.invalid" }, { origin: `${origin}/prefix` }, { audience: "a:b" }, { audience: "a".repeat(65) },
    { aliasKey: createSecretKey(Buffer.from(seed, "base64url")) }]) {
    assert.throws(() => createSessionProofIssuer({ ...config, ...invalid }));
  }
  assert.deepEqual(stripSessionProof({ "x-AcP-session-PrOof": "external", Accept: "application/json" }), { Accept: "application/json" });
});

test("four native models bind exact bytes, method, path, query and audience; redirects are forbidden", async () => {
  const nonces = new Set();
  for (const id of ["gemini-4-neon", "gemini-4-carbon", "gemini-4-hydrogen", "gemini-helium"]) {
    for (const [action, query] of [["generateContent", ""], ["streamGenerateContent", "alt=sse"]] as const) {
      const pathname = `/v1beta/models/${id}:${action}`;
      const input = request(origin + pathname + (query ? `?${query}` : ""));
      const out = await issuer.prepare(input, { ...model, id }, async () => owner);
      assert.equal(out.redirect, "error");
      for (const name of Object.keys(tracking)) assert.equal(out.headers.has(name), false);
      assert.equal(out.headers.get("x-session-affinity"), "route");
      const actual = Buffer.from(await out.arrayBuffer());
      assert.deepEqual(actual, Buffer.from(body));
      const proof = out.headers.get(header);
      assert.ok(proof);
      assert.match(proof, /^v1:db_A-9:\d{10}(:[0-9a-f]{32}){6}\.[0-9a-f]{128}$/);
      for (const raw of [...Object.values(owner), config.tenant]) assert.ok(!proof.includes(raw));
      const [prefix, signature] = proof.split(".");
      assert.ok(prefix && signature);
      const fields = prefix.split(":");
      assert.ok(fields.slice(3).every((field) => field !== "0".repeat(32)));
      assert.ok(Math.abs(Date.now() / 1000 - Number(fields[2])) < 60);
      assert.ok(!nonces.has(fields[3]));
      nonces.add(fields[3]);
      const signed = ["acp-gemini-session-v1", prefix, "POST", pathname, query, createHash("sha256").update(actual).digest("hex")].join("\n");
      const bytes = Buffer.from(signature, "hex");
      assert.ok(verify(null, Buffer.from(signed), publicKey, bytes));
      for (const altered of [`${signed}\n`, signed.replace("POST", "GET"), signed.replace(id, "other"), signed.replace("db_A-9", "other"), signed.slice(0, -1)]) {
        assert.ok(!verify(null, Buffer.from(altered), publicKey, bytes));
      }
    }
  }
  assert.equal(nonces.size, 8);
});

test("unsigned native requests retain all tracking and never retain an incoming proof", async () => {
  for (const endpoint of [path, `${streamPath}?alt=sse`]) {
    for (const payload of [body, ""]) {
      const input = new Request(request(origin + endpoint), { body: payload });
      input.headers.append("x-acp-session-proof", "second-external");
      const expected = new Headers(input.headers);
      expected.delete(header);
      const out = await issuer.prepare(input, model, async () => null);
      assert.deepEqual([...out.headers], [...expected]);
      assert.equal(await out.text(), payload);
    }
  }
});

test("query must match the exact native action before authorization", async () => {
  for (const endpoint of [`${path}?alt=sse`, `${path}?`, streamPath, `${streamPath}?`, `${streamPath}?alt=json`,
    `${streamPath}?alt=sse&alt=sse`, `${streamPath}?alt=%73se`, `${streamPath}?alt=sse&`, `${streamPath}?alt=sse#fragment`]) {
    const out = await issuer.prepare(request(origin + endpoint), model, async () => assert.fail("unexpected authorization"));
    assert.equal(out.headers.has(header), false);
    for (const [key, value] of Object.entries(tracking)) assert.equal(out.headers.get(key), value);
    assert.equal(await out.text(), body);
  }
});

test("no signature for untrusted destinations, credentials, models or unverified ownership", async () => {
  const prohibited = async () => assert.fail("authorization should not run");
  for (const url of [`http://relay.invalid${path}`, `${origin}.elsewhere.invalid${path}`, `${origin}:8443${path}`, `${origin}${path}?alt=json`,
    `${origin}${path}?alt=sse&extra=1`, `${origin}${path}/`, `${origin}${path}#fragment`, origin + path.replace("v1beta", "v1"), origin + path.replace(model.id, "gemini-4-neon")]) {
    assert.equal((await issuer.prepare(request(url), model, prohibited)).headers.has(header), false);
  }
  for (const change of [{ credential: "user" }, { provider: "external" }, { api: "google-vertex" }, { id: "gemini-extra" }, { baseUrl: "https://other.invalid" }]) {
    assert.equal((await issuer.prepare(request(), { ...model, ...change }, prohibited)).headers.has(header), false);
  }
  assert.equal((await issuer.prepare(request(origin + path, "PUT"), model, prohibited)).headers.has(header), false);
  assert.equal((await issuer.prepare(request(), model, async () => null)).headers.has(header), false);
});

test("sessions are user- and space-scoped, and a reset only changes the branch alias", async () => {
  async function fields(change = {}) {
    const signed = await issuer.prepare(request(), model, async () => ({ ...owner, ...change }));
    const prefix = signed.headers.get(header)?.split(".")[0];
    assert.ok(prefix);
    return prefix.split(":").slice(4);
  }
  const initial = await fields();
  assert.deepEqual(await fields(), initial);
  assert.equal(new Set(initial).size, 5);
  const reset = await fields({ branch: randomUUID() });
  assert.deepEqual(reset.slice(0, 4), initial.slice(0, 4));
  assert.notEqual(reset[4], initial[4]);
  for (const key of ["user", "space", "session"]) {
    const changed = await fields({ [key]: randomUUID() });
    assert.notEqual(changed[3], initial[3]);
    assert.notEqual(changed[4], initial[4]);
  }
});

test("the agent requires a live, authorized account turn and an unambiguous local branch", async (t) => {
  const engine = await createTestDatabase();
  t.after(() => engine.close());
  const db = drizzle(engine, { schema });
  const { user, space, session } = owner;
  const turn = randomUUID();
  const attempt = { user, space, session, turn, model: model.id };
  const meta = { directAccountPrompt: true, userId: user, harness: "cohub", accessMode: "read_only",
    context: { kind: "public_api" }, executionBatch: { turnIds: [turn] } };
  await db.insert(schema.userProfiles).values({ userUuid: user, logtoUserId: user, displayName: "test", source: {} });
  await db.insert(schema.spaces).values({ id: space, userUuid: user, name: "test" });
  await db.insert(schema.spaceSessions).values({ id: session, spaceId: space, userUuid: user });
  await db.insert(schema.sessionTurns).values({ id: turn, sessionId: session, spaceId: space, userUuid: user, sequence: 1,
    provider: "cohub", model: model.id, status: "running", userContent: [], meta });
  const authorize = () => readSessionOwner(db, attempt);
  assert.equal(await authorize(), null);
  await db.insert(schema.spaceMembers).values({ spaceId: space, userId: user, role: "builder", createdBy: user, updatedBy: user });
  assert.equal(await authorize(), null);
  const segment = { sessionId: session, sourceSessionId: session, ordinal: 1, fromSequence: 1 };
  await db.insert(schema.sessionTurnSegments).values(segment);
  const first = await authorize();
  assert.ok(first);
  assert.deepEqual(await authorize(), first);
  assert.ok((await issuer.prepare(request(), model, authorize)).headers.has(header));
  for (const key of ["user", "space", "turn", "session", "model"]) assert.equal(await readSessionOwner(db, { ...attempt, [key]: randomUUID() }), null);
  await db.update(schema.sessionTurnSegments).set({ id: randomUUID() });
  assert.notEqual((await authorize())?.branch, first.branch);
  await db.insert(schema.sessionTurnSegments).values({ ...segment, ordinal: 2 });
  assert.equal(await authorize(), null);
  await db.delete(schema.sessionTurnSegments).where(eq(schema.sessionTurnSegments.ordinal, 2));
  for (const change of [{ directAccountPrompt: false }, { executionBatch: { turnIds: [turn, randomUUID()] } }]) {
    await db.update(schema.sessionTurns).set({ meta: { ...meta, ...change } });
    assert.equal(await authorize(), null);
  }
  await db.update(schema.sessionTurns).set({ meta });
  const child = randomUUID(), childTurn = randomUUID();
  await db.insert(schema.spaceSessions).values({ id: child, spaceId: space, userUuid: user });
  await db.insert(schema.sessionTurns).values({ id: childTurn, sessionId: child, spaceId: space, userUuid: user, sequence: 2,
    provider: "cohub", model: model.id, status: "running", userContent: [], meta: { ...meta, executionBatch: { turnIds: [childTurn] } } });
  await db.insert(schema.sessionTurnSegments).values([
    { sessionId: child, sourceSessionId: session, ordinal: 1, fromSequence: 1, toSequence: 1 },
    { sessionId: child, sourceSessionId: child, ordinal: 2, fromSequence: 2 },
  ]);
  const fork = () => readSessionOwner(db, { ...attempt, session: child, turn: childTurn });
  assert.equal(await fork(), null);
  await db.insert(schema.sessionForks).values({ spaceId: space, parentSessionId: session, childSessionId: child,
    rootSessionId: session, depth: 1, anchorSourceSessionId: session, anchorTurnId: turn, anchorSequence: 1,
    ancestorSessionIds: [session], sessionPath: [session, child], createdBy: user });
  const forked = await fork();
  assert.ok(forked && forked.branch !== first.branch && forked.session !== session);
  await db.update(schema.spaces).set({ suspendedAt: new Date() });
  assert.equal(await fork(), null);
  await db.update(schema.spaces).set({ suspendedAt: null });
  await db.update(schema.spaceMembers).set({ role: "guest" });
  assert.equal((await issuer.prepare(request(), model, authorize)).headers.has(header), false);
});
