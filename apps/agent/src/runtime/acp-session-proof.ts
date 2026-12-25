import { createHash, createHmac, createPrivateKey, createSecretKey, randomBytes, sign, type KeyObject } from "node:crypto";
import { closeSync, constants, fstatSync, openSync, readFileSync } from "node:fs";
import { isAbsolute } from "node:path";

const PROTOCOL = "acp-gemini-session-v1";
const HEADER = "X-ACP-Session-Proof";
const MODELS = new Set(["gemini-4-neon", "gemini-4-carbon", "gemini-4-hydrogen", "gemini-helium"]);
const ZERO = "0".repeat(32);

export type SessionOwner = { user: string; space: string; session: string; branch: string };
type Target = { api: string; provider: string; credential?: string; id: string; baseUrl: string };
type Config = { origin: string; audience: string; tenant: string; signingKey: KeyObject; aliasKey: KeyObject };

function requireField(value: string | undefined, field: string): string {
  if (!value || value !== value.trim() || /\p{Cc}/u.test(value)) throw new Error(`Invalid ACP ${field}`);
  return value;
}

function privateFile(path: string | undefined): Buffer {
  if (!path || !isAbsolute(path)) throw new Error("Expected an absolute ACP key file path");
  const fd = openSync(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  try {
    const stat = fstatSync(fd);
    if (!stat.isFile() || (stat.mode & 0o077) !== 0 || stat.size > 4096) throw new Error("Expected a private ACP key file");
    return readFileSync(fd);
  } finally {
    closeSync(fd);
  }
}

export function loadSessionProofIssuer(env: NodeJS.ProcessEnv) {
  const enabled = env.COHUB_ACP_SESSION_PROOF_ENABLED;
  if (enabled === undefined || enabled === "false") return undefined;
  if (enabled !== "true") throw new Error("Invalid ACP session proof switch");
  return createSessionProofIssuer({
    origin: requireField(env.COHUB_ACP_SESSION_RELAY_ORIGIN, "origin"),
    audience: requireField(env.COHUB_ACP_SESSION_AUDIENCE, "audience"),
    tenant: requireField(env.COHUB_ACP_SESSION_TENANT, "tenant"),
    signingKey: createPrivateKey(privateFile(env.COHUB_ACP_SESSION_SIGNING_KEY_FILE)),
    aliasKey: createSecretKey(privateFile(env.COHUB_ACP_SESSION_ALIAS_KEY_FILE)),
  });
}

export function createSessionProofIssuer({ origin, audience, tenant, signingKey, aliasKey }: Config) {
  const relay = new URL(origin);
  if (relay.protocol !== "https:" || relay.origin !== origin) throw new Error("Expected a canonical HTTPS relay origin");
  if (!/^[A-Za-z0-9_-]{1,64}$/.test(audience)) throw new Error("Invalid ACP audience");
  requireField(tenant, "tenant");
  if (signingKey.type !== "private" || signingKey.asymmetricKeyType !== "ed25519" || aliasKey.type !== "secret" || aliasKey.symmetricKeySize !== 32) {
    throw new Error("Expected independent Ed25519 and 256-bit HMAC keys");
  }
  const seed = signingKey.export({ format: "jwk" }).d;
  if (!seed || aliasKey.export().equals(Buffer.from(seed, "base64url")) || aliasKey.export().every((byte) => byte === 0)) {
    throw new Error("Invalid ACP key separation");
  }
  function alias(field: string, ...ids: string[]) {
    const value = createHmac("sha256", aliasKey).update(JSON.stringify([PROTOCOL, audience, field, tenant, ...ids])).digest("hex").slice(0, 32);
    if (value === ZERO) throw new Error("Invalid ACP alias");
    return value;
  }
  function eligible(model: Target) {
    return model.credential === "platform" && model.provider === "cohub" && model.api === "google-generative-ai"
      && MODELS.has(model.id) && (model.baseUrl === `${origin}/v1beta` || model.baseUrl === `${origin}/v1beta/`);
  }
  // Only the final serialized request is signed. No signature or request object is cached across attempts.
  async function prepare(request: Request, model: Target, authorize: () => Promise<SessionOwner | null>): Promise<Request> {
    request.headers.delete(HEADER);
    if (!eligible(model) || request.method !== "POST" || !request.body || request.headers.has("host") || request.headers.has("content-encoding")) return request;
    const { pathname, search } = new URL(request.url);
    const path = `/v1beta/models/${model.id}:`;
    if ((pathname !== `${path}generateContent` && pathname !== `${path}streamGenerateContent`)
      || (search !== "" && search !== "?alt=sse") || request.url !== origin + pathname + search) return request;
    const bytes = new Uint8Array(await request.arrayBuffer());
    const outgoing = new Request(request, { body: bytes, redirect: "error" });
    for (const header of ["x-track-extra", "x-llm-track-extra", "x-litellm-track-extra", "session_id", "session-id"]) outgoing.headers.delete(header);
    if (bytes.length === 0) return outgoing;
    const owner = await authorize();
    if (!owner) return outgoing;
    const user = requireField(owner.user, "user"), space = requireField(owner.space, "space");
    const session = requireField(owner.session, "session"), branch = requireField(owner.branch, "branch");
    const issued = String(Math.floor(Date.now() / 1000));
    const nonce = randomBytes(16).toString("hex");
    if (!/^\d{10}$/.test(issued) || nonce === ZERO) throw new Error("Invalid ACP issue time or nonce");
    const prefix = ["v1", audience, issued, nonce, alias("tenant"), alias("user", user), alias("space", space),
      alias("session", user, space, session), alias("branch", user, space, session, branch)].join(":");
    const digest = createHash("sha256").update(bytes).digest("hex");
    const message = [PROTOCOL, prefix, "POST", pathname, search.slice(1), digest].join("\n");
    outgoing.headers.set(HEADER, `${prefix}.${sign(null, Buffer.from(message), signingKey).toString("hex")}`);
    return outgoing;
  }
  function transport(model: Target, authorize: () => Promise<SessionOwner | null>): typeof fetch {
    return async (input, init) => {
      const request = new Request(input, init);
      if (typeof input === "string" && request.url !== input) throw new Error("Non-canonical ACP request URL");
      if (new URL(request.url).origin !== origin) throw new Error("Unexpected ACP request origin");
      const outgoing = await prepare(request, model, authorize);
      return fetch(outgoing);
    };
  }
  return { eligible, prepare, transport };
}
