import { createSecretKey, generateKeyPairSync, randomBytes, randomUUID } from "node:crypto";
import { createOwnerProofIssuer, createSessionProofIssuer } from "../packages/model-runtime/src/acp-session-proof.ts";

// Offline interoperability vectors. Never read a key, URL, identity or request from the environment.
const { privateKey, publicKey } = generateKeyPairSync("ed25519");
const audience = "offline-fixture";
const origin = "https://relay.invalid";
const ownerOnly = process.argv.includes("--owner");
const createIssuer = ownerOnly ? createOwnerProofIssuer : createSessionProofIssuer;
const issuer = createIssuer({ origin, audience, tenant: randomUUID(), signingKey: privateKey, aliasKey: createSecretKey(randomBytes(32)) });
const owner = { user: randomUUID(), space: randomUUID(), session: randomUUID(), branch: randomUUID() };
const model = { provider: "cohub", credential: "platform", api: "google-generative-ai", id: "gemini-helium", baseUrl: `${origin}/v1beta` };
const opening = { role: "user", parts: [{ text: "fixture-json" }] };
const history = [opening, { role: "model", parts: [{ text: "fixture-reply" }] }, { role: "user", parts: [{ text: "fixture-sse" }] }];
const vectors = [];
for (const [name, action, change] of [
  ["json", "generateContent", {}],
  ["sse", "streamGenerateContent?alt=sse", {}],
  ...(ownerOnly ? [["other-space", "generateContent", { space: randomUUID() }]] : [["reset", "generateContent", { branch: randomUUID() }]]),
]) {
  const path = `/v1beta/models/${model.id}:${action}`;
  const contents = ownerOnly && name !== "json" ? history : [{ role: "user", parts: [{ text: `fixture-${name}` }] }];
  const body = JSON.stringify({ contents });
  const req = new Request(origin + path, { method: "POST", body, headers: { "content-type": "application/json" } });
  const signed = await issuer.prepare(req, model, async () => ({ ...owner, ...change }));
  vectors.push({ name, method: signed.method, path, bodyBase64: Buffer.from(await signed.arrayBuffer()).toString("base64"),
    headers: { "X-ACP-Session-Proof": signed.headers.get("X-ACP-Session-Proof") } });
}
const publicKeyHex = Buffer.from(publicKey.export({ format: "jwk" }).x, "base64url").toString("hex");
process.stdout.write(`${JSON.stringify({ audience, publicKeyHex, ttlSeconds: 60, vectors })}\n`);
