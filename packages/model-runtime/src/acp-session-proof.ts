import { createHash, createHmac, createPrivateKey, createSecretKey, randomBytes, sign, type KeyObject } from "node:crypto";
import { closeSync, constants, fstatSync, openSync, readFileSync } from "node:fs";
import { isAbsolute } from "node:path";

const HEADER = "X-ACP-Session-Proof";
const MODELS = new Set(["gemini-4-neon", "gemini-4-carbon", "gemini-4-hydrogen", "gemini-helium"]);
const ZERO = "0".repeat(32);

export type CompletionOwner = { user: string; space: string };
export type SessionOwner = CompletionOwner & { session: string; branch: string };
type Alias = (field: string, ...ids: string[]) => string;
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

function loadConfig(env: NodeJS.ProcessEnv, kind: "SESSION" | "OWNER"): Config | undefined {
  const key = `COHUB_ACP_${kind}_`;
  const enabled = env[`${key}PROOF_ENABLED`];
  if (enabled === undefined || enabled === "false") return undefined;
  if (enabled !== "true") throw new Error(`Invalid ACP ${kind.toLowerCase()} proof switch`);
  return {
    origin: requireField(env[`${key}RELAY_ORIGIN`], "origin"),
    audience: requireField(env[`${key}AUDIENCE`], "audience"),
    tenant: requireField(env[`${key}TENANT`], "tenant"),
    signingKey: createPrivateKey(privateFile(env[`${key}SIGNING_KEY_FILE`])),
    aliasKey: createSecretKey(privateFile(env[`${key}ALIAS_KEY_FILE`])),
  };
}

export function loadSessionProofIssuer(env: NodeJS.ProcessEnv) {
  const config = loadConfig(env, "SESSION");
  return config && createSessionProofIssuer(config);
}

export function loadOwnerProofIssuer(env: NodeJS.ProcessEnv) {
  const config = loadConfig(env, "OWNER");
  return config && createOwnerProofIssuer(config);
}

export function createSessionProofIssuer(config: Config) {
  return createIssuer<SessionOwner>(config, "v1", (alias, owner) => {
    const { user, space } = owner;
    const session = requireField(owner.session, "session"), branch = requireField(owner.branch, "branch");
    return [alias("session", user, space, session), alias("branch", user, space, session, branch)];
  });
}

export function createOwnerProofIssuer(config: Config) {
  return createIssuer<CompletionOwner>(config, "o1", () => []);
}

// Raw Completion 的大 JSON 由可重复读取的 Blob 提供，按块计算摘要，保留原始 Content-Length。
async function payload(request: Request, source?: BodyInit | null) {
  const hash = createHash("sha256");
  if (source instanceof Blob) {
    await source.stream().pipeTo(new WritableStream({ write(chunk) { hash.update(chunk); } }), { signal: request.signal });
    return { body: source, size: source.size, digest: hash.digest("hex") };
  }
  const body = new Uint8Array(await request.arrayBuffer());
  return { body, size: body.length, digest: hash.update(body).digest("hex") };
}

function createIssuer<Owner extends CompletionOwner>(
  { origin, audience, tenant, signingKey, aliasKey }: Config,
  version: "o1" | "v1",
  sessionClaims: (alias: Alias, owner: Owner) => string[],
) {
  const protocol = version === "o1" ? "acp-gemini-owner-v1" : "acp-gemini-session-v1";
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
    const value = createHmac("sha256", aliasKey).update(JSON.stringify([protocol, audience, field, tenant, ...ids])).digest("hex").slice(0, 32);
    if (value === ZERO) throw new Error("Invalid ACP alias");
    return value;
  }
  function eligible(model: Target) {
    return model.credential === "platform" && model.provider === "cohub" && model.api === "google-generative-ai"
      && MODELS.has(model.id) && (model.baseUrl === `${origin}/v1beta` || model.baseUrl === `${origin}/v1beta/`);
  }
  type Authorize = (headers: Headers) => Promise<Owner | null>;
  async function prepare(input: RequestInfo | URL, model: Target, authorize: Authorize, init?: RequestInit): Promise<Request> {
    const request = new Request(input, { ...init, redirect: "error" });
    if (typeof input === "string" && request.url !== input) throw new Error("Non-canonical ACP request URL");
    request.headers.delete(HEADER);
    request.headers.delete("X-ACP-Archive-Proof");
    request.headers.delete("X-ACP-Previous-Response-ID");
    if (!eligible(model) || request.method !== "POST" || !request.body || request.headers.has("host") || request.headers.has("content-encoding")) return request;
    const endpoint = `${origin}/v1beta/models/${model.id}:`;
    if (request.url !== `${endpoint}generateContent` && request.url !== `${endpoint}streamGenerateContent?alt=sse`) return request;
    const { pathname, search } = new URL(request.url);
    const { body, size, digest } = await payload(request, init?.body);
    const outgoing = body instanceof Blob ? request : new Request(request, { body });
    if (size === 0) return outgoing;
    const owner = await authorize(outgoing.headers);
    if (!owner) return outgoing;
    const user = requireField(owner.user, "user"), space = requireField(owner.space, "space");
    const issued = String(Math.floor(Date.now() / 1000));
    const nonce = randomBytes(16).toString("hex");
    if (!/^\d{10}$/.test(issued) || nonce === ZERO) throw new Error("Invalid ACP issue time or nonce");
    const prefix = [version, audience, issued, nonce, alias("tenant"), alias("user", user), alias("space", space),
      ...sessionClaims(alias, owner)].join(":");
    const message = [protocol, prefix, "POST", pathname, search.slice(1), digest].join("\n");
    outgoing.headers.set(HEADER, `${prefix}.${sign(null, Buffer.from(message), signingKey).toString("hex")}`);
    for (const name of ["x-track-extra", "x-llm-track-extra", "x-litellm-track-extra", "session_id", "session-id"]) outgoing.headers.delete(name);
    return outgoing;
  }
  function transport(model: Target, authorize: Authorize, protectErrors?: () => void): typeof fetch {
    let proofRequired = false;
    return async (input, init) => {
      const outgoing = await prepare(input, model, authorize, init).catch((error) => {
        if (!protectErrors) throw error;
        protectErrors();
        throw new Error("ACP request preparation failed");
      });
      if (new URL(outgoing.url).origin !== origin) throw new Error("Unexpected ACP request origin");
      if (outgoing.headers.has(HEADER)) {
        proofRequired = true;
        protectErrors?.();
      } else if (proofRequired) {
        throw new Error("ACP retry requires a fresh proof");
      }
      return fetch(outgoing);
    };
  }
  return { eligible, prepare, transport };
}
