import assert from "node:assert/strict";
import { createSecretKey, generateKeyPairSync, randomBytes, randomUUID } from "node:crypto";
import { test } from "node:test";
import { eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/pglite";
import * as schema from "@cohub/db";
import { createTestDatabase } from "../../../../scripts/test/database.mjs";
import { readSessionOwner } from "../runtime/acp-session-owner.js";
import { createSessionProofIssuer } from "@cohub/model-runtime/acp-session-proof";

const owner = { user: randomUUID(), space: randomUUID(), session: randomUUID(), branch: randomUUID() };
const origin = "https://relay.invalid";
const model = { credential: "platform", provider: "cohub", api: "google-generative-ai", id: "gemini-helium", baseUrl: `${origin}/v1beta` };
const issuer = createSessionProofIssuer({ origin, audience: "chat", tenant: randomUUID(),
  signingKey: generateKeyPairSync("ed25519").privateKey, aliasKey: createSecretKey(randomBytes(32)) });

async function aliases(authorize: Parameters<typeof issuer.prepare>[2]) {
  const request = await issuer.prepare(`${model.baseUrl}/models/${model.id}:generateContent`, model, authorize,
    { method: "POST", body: "{}" });
  return request.headers.get("X-ACP-Session-Proof")?.split(".")[0]?.split(":").slice(4);
}

test("Chat aliases bind the account, space and session; a reset changes only the branch", async () => {
  const initial = await aliases(async () => owner);
  assert.ok(initial && new Set(initial).size === 5);
  assert.deepEqual(await aliases(async () => owner), initial);
  const reset = await aliases(async () => ({ ...owner, branch: randomUUID() }));
  assert.deepEqual(reset?.slice(0, 4), initial.slice(0, 4));
  assert.notEqual(reset?.[4], initial[4]);
  for (const key of ["user", "space", "session"]) {
    const changed = await aliases(async () => ({ ...owner, [key]: randomUUID() }));
    assert.ok(changed && changed[3] !== initial[3] && changed[4] !== initial[4]);
  }
});

test("Chat signs only an authorized live account turn on an unambiguous local branch", async (t) => {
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
  assert.ok(first && await aliases(authorize));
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
  assert.equal(await aliases(authorize), undefined);
});
