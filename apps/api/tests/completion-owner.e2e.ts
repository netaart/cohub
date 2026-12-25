import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createSecretKey, generateKeyPairSync, randomBytes, randomUUID, X509Certificate } from "node:crypto";
import { once } from "node:events";
import { createServer } from "node:https";
import { test } from "node:test";
import { getCACertificates, setDefaultCACertificates } from "node:tls";
import { roleHasPermission } from "@cohub/core/permissions";
import * as schema from "@cohub/db";
import { resolveRuntimeModelsConfig } from "@cohub/infra/config-runtime/models";
import { createOwnerProofIssuer } from "@cohub/model-runtime/acp-session-proof";
import { drizzle } from "drizzle-orm/pglite";
import { Hono } from "hono";
import { createTestDatabase } from "../../../scripts/test/database.mjs";
import { requestErrorResponse } from "../src/lib/request-error.js";
import { completionArchiveResult, encodeCompletionArchive } from "../src/llm/completion-archive.js";
import { completionOwnerFetch } from "../src/llm/completion-owner.js";
import { CompletionModelRegistry } from "../src/llm/completion-registry.js";
import { completionErrorMessage, runCompletion, streamCompletionEvents, type RunCompletionInput } from "../src/llm/stream-completion.js";

const diagnostic = "synthetic-relay-diagnostic";
const safeMessage = "LLM request failed";

async function checkErrors(input: RunCompletionInput, protectedErrors: boolean) {
  const check = (message: unknown) => {
    if (protectedErrors) assert.ok(message === safeMessage);
    else assert.ok(typeof message === "string" && message.includes(diagnostic));
  };
  const startedAt = new Date();
  const json = await runCompletion(input);
  assert.ok(json.error && !json.aborted);
  const { code, message } = json.error;
  const app = new Hono().get("/", (c) => requestErrorResponse(c, 502, code, message));
  const response = await app.request("/");
  assert.equal(response.status, 502);
  const body = await response.json();
  check(body.message);
  check(body.error.message);

  const events = streamCompletionEvents(input);
  let failures = 0;
  let next = await events.next();
  while (!next.done) {
    if (next.value.type === "error") {
      check(next.value.message);
      failures++;
    }
    next = await events.next();
  }
  assert.equal(failures, 1);
  check(completionErrorMessage(input, new Error(diagnostic)));
  for (const outcome of [json, next.value]) {
    const archive = JSON.parse(encodeCompletionArchive(completionArchiveResult(outcome, startedAt, new Date())).toString());
    check(archive.error.message);
    check(archive.response.errorMessage);
    check(archive.response.message.errorMessage);
    if (protectedErrors) assert.ok(!JSON.stringify(outcome).includes(diagnostic));
  }
}

test("owner proof errors follow actual issuance through JSON, SSE, retries and archives", async (t) => {
  const tls = spawnSync("openssl", ["req", "-newkey", "ec", "-pkeyopt", "ec_paramgen_curve:P-256", "-noenc", "-keyout", "-",
    "-x509", "-subj", "/CN=localhost", "-days", "1", "-addext", "subjectAltName=IP:127.0.0.1"]);
  assert.equal(tls.status, 0);
  const cert = new X509Certificate(tls.stdout).toString();
  const roots = getCACertificates();
  setDefaultCACertificates([cert]);
  t.after(() => setDefaultCACertificates(roots));
  const attempts: boolean[] = [];
  const relay = createServer({ cert, key: tls.stdout }, (req, res) => {
    const proof = req.headers["x-acp-session-proof"];
    assert.ok(proof === undefined || (typeof proof === "string" && proof.startsWith("o1:")));
    attempts.push(proof !== undefined);
    req.resume();
    res.writeHead(400, { "content-type": "application/json" }).end(JSON.stringify({
      error: { code: 400, status: "INVALID_ARGUMENT", message: diagnostic },
    }));
  });
  relay.listen(0, "127.0.0.1");
  await once(relay, "listening");
  t.after(() => { relay.closeAllConnections(); relay.close(); });
  const address = relay.address();
  assert.ok(address && typeof address === "object");
  const origin = `https://127.0.0.1:${address.port}`;
  const issuer = createOwnerProofIssuer({ origin, audience: "test", tenant: randomUUID(),
    signingKey: generateKeyPairSync("ed25519").privateKey, aliasKey: createSecretKey(randomBytes(32)) });
  const registry = new CompletionModelRegistry([resolveRuntimeModelsConfig({ platform: { providers: { cohub: {
    api: "google-generative-ai", baseUrl: `${origin}/v1beta`, apiKey: randomUUID(), models: [{ id: "gemini-helium" }],
  } } } })]);
  const model = registry.getDefault();
  assert.ok(model);
  const engine = await createTestDatabase();
  t.after(() => engine.close());
  const db = drizzle(engine, { schema });
  const spaceId = randomUUID(), userId = randomUUID(), sub = randomUUID();
  const principal = { type: "user", user: { uuid: userId, sub, clientId: randomUUID() } } as const;
  await db.insert(schema.userProfiles).values({ userUuid: userId, logtoUserId: sub, displayName: "test", source: {} });
  await db.insert(schema.spaces).values({ id: spaceId, userUuid: randomUUID(), name: "test" });
  const [policy] = await db.insert(schema.accessPolicies).values({ resourceType: "space", resourceId: spaceId, signedInUserRole: "builder",
    createdBy: userId, updatedBy: userId }).returning();
  assert.ok(policy?.signedInUserRole && roleHasPermission(policy.signedInUserRole, "session.prompt.readonly"));
  const request = (sessionId?: string, space: string = spaceId): RunCompletionInput => {
    const input: RunCompletionInput = { userId, spaceId: space, sessionId, registry, model, completionId: randomUUID(),
      systemPrompt: "", messages: [{ role: "user", content: [{ type: "text", text: "test" }] }] };
    input.ownerFetch = completionOwnerFetch(issuer, db, principal, input);
    return input;
  };
  const publicAccess = request();
  assert.ok(publicAccess.ownerFetch);
  await checkErrors(publicAccess, false);
  await db.insert(schema.spaceMembers).values({ userId, spaceId, role: "builder", createdBy: userId, updatedBy: userId });
  const member = request();
  await checkErrors(member, true);
  await checkErrors(request(`rp:${randomUUID()}`), false);
  assert.deepEqual(attempts, [false, false, true, true, false, false]);

  await db.update(schema.spaceMembers).set({ role: "guest" });
  await checkErrors(member, true);
  await checkErrors(request(undefined, "invalid-uuid"), true);
  assert.equal(attempts.length, 6);
  await checkErrors(request(), false);
  assert.deepEqual(attempts.slice(6), [false, false]);
});
