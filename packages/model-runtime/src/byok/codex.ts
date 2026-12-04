/**
 * ChatGPT (Codex) sign-in, token refresh and model discovery, ported from
 * CLIProxyAPI (`internal/auth/codex`, `sdk/auth/codex_device.go`,
 * `cmd/fetch_codex_models`). Requests identify as the Codex CLI like it does.
 */
import { createHash, randomBytes } from "node:crypto";
import type { OAuthAuth, OAuthCredential } from "@earendil-works/pi-ai";
import { usagePercent, usageResetIso, type UsageLimits, type UsageWindow } from "@cohub/protocol";
import { ByokCallbackError, ByokRefreshError } from "./errors.js";

const CLIENT_ID = "app_EMoamEEZ73f0CkXaXp7hrann";
const AUTH_URL = "https://auth.openai.com/oauth/authorize";
const TOKEN_URL = "https://auth.openai.com/oauth/token";
const DEVICE_USER_CODE_URL = "https://auth.openai.com/api/accounts/deviceauth/usercode";
const DEVICE_TOKEN_URL = "https://auth.openai.com/api/accounts/deviceauth/token";
const DEVICE_VERIFICATION_URL = "https://auth.openai.com/codex/device";
const DEVICE_EXCHANGE_REDIRECT_URI = "https://auth.openai.com/deviceauth/callback";
const DEVICE_TIMEOUT_MS = 15 * 60_000;
const DEVICE_POLL_MS = 5_000;
/** The Codex CLI's registered redirect. Nothing listens there; the user submits the address. */
export const CODEX_CALLBACK_URI = "http://localhost:1455/auth/callback";

export const CODEX_BASE_URL = "https://chatgpt.com/backend-api";
const CLIENT_VERSION = "0.169.0";
export const CODEX_HEADERS: Record<string, string> = {
  originator: "codex-tui",
  "User-Agent": `codex-tui/${CLIENT_VERSION} (Mac OS 26.5.2; arm64) iTerm.app/3.6.11 (codex-tui; ${CLIENT_VERSION})`,
};

const AUTH_CLAIM = "https://api.openai.com/auth";
const PROFILE_CLAIM = "https://api.openai.com/profile";

export type CodexCredential = OAuthCredential & {
  accountId?: string;
  email?: string;
  plan?: string;
};

function jwtClaims(token: unknown): Record<string, unknown> {
  if (typeof token !== "string") return {};
  try {
    const value = JSON.parse(Buffer.from(token.split(".")[1] ?? "", "base64url").toString("utf8"));
    return value && typeof value === "object" ? value as Record<string, unknown> : {};
  } catch {
    return {};
  }
}

function text(value: unknown): string | undefined {
  return typeof value === "string" && value.trim() ? value.trim() : undefined;
}

function claim(claims: Record<string, unknown>, group: string, key: string): string | undefined {
  const value = claims[group];
  return value && typeof value === "object" ? text((value as Record<string, unknown>)[key]) : undefined;
}

/** Account details from the ID token, falling back to the access token's claims. */
export function describeCodexCredential(credential: OAuthCredential): { account: string | null; plan: string | null } {
  const stored = credential as CodexCredential;
  const access = jwtClaims(credential.access);
  return {
    account: stored.email ?? claim(access, PROFILE_CLAIM, "email") ?? null,
    plan: stored.plan ?? claim(access, AUTH_CLAIM, "chatgpt_plan_type") ?? null,
  };
}

function accountId(credential: OAuthCredential): string | undefined {
  return (credential as CodexCredential).accountId ?? claim(jwtClaims(credential.access), AUTH_CLAIM, "chatgpt_account_id");
}

type TokenResponse = { access_token?: unknown; refresh_token?: unknown; id_token?: unknown; expires_in?: unknown };

/** A credential from a token response; `null` when the response lacks a usable token. */
function credentialFrom(body: TokenResponse, previous?: CodexCredential): CodexCredential | null {
  const access = text(body.access_token);
  const refresh = text(body.refresh_token);
  const expiresIn = typeof body.expires_in === "number" ? body.expires_in : 0;
  if (!access || !refresh || expiresIn <= 0) return null;
  const id = jwtClaims(body.id_token);
  const plan = claim(id, AUTH_CLAIM, "chatgpt_plan_type") ?? claim(jwtClaims(access), AUTH_CLAIM, "chatgpt_plan_type");
  return {
    type: "oauth",
    access,
    refresh,
    expires: Date.now() + expiresIn * 1000,
    accountId: claim(id, AUTH_CLAIM, "chatgpt_account_id") ?? claim(jwtClaims(access), AUTH_CLAIM, "chatgpt_account_id") ?? previous?.accountId,
    email: text(id.email) ?? claim(jwtClaims(access), PROFILE_CLAIM, "email") ?? previous?.email,
    plan: plan ?? previous?.plan ?? "free",
  };
}

async function exchangeCode(code: string, verifier: string, redirectUri: string, signal?: AbortSignal): Promise<CodexCredential> {
  const response = await fetch(TOKEN_URL, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded", Accept: "application/json" },
    body: new URLSearchParams({ grant_type: "authorization_code", client_id: CLIENT_ID, code, redirect_uri: redirectUri, code_verifier: verifier }),
    signal,
  });
  const body = await response.text();
  if (!response.ok) throw new Error(`ChatGPT sign-in failed (${response.status}): ${body.slice(0, 300)}`);
  const credential = credentialFrom(JSON.parse(body) as TokenResponse);
  if (!credential) throw new Error("ChatGPT sign-in returned no usable token");
  return credential;
}

const abortable = (ms: number, signal: AbortSignal) => new Promise<void>((resolve, reject) => {
  if (signal.aborted) return reject(signal.reason);
  const timer = setTimeout(() => {
    signal.removeEventListener("abort", stop);
    resolve();
  }, ms);
  const stop = () => {
    clearTimeout(timer);
    reject(signal.reason);
  };
  signal.addEventListener("abort", stop, { once: true });
});

/** Sign in with a device code: the user enters `userCode` at `verificationUri`. */
export async function runCodexDeviceLogin(input: {
  signal: AbortSignal;
  onDeviceCode(code: { userCode: string; verificationUri: string; expiresAt: Date }): void;
}): Promise<CodexCredential> {
  const post = (url: string, body: unknown) => fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json", Accept: "application/json" },
    body: JSON.stringify(body),
    signal: input.signal,
  });
  const started = await post(DEVICE_USER_CODE_URL, { client_id: CLIENT_ID });
  const startBody = await started.text();
  if (started.status === 404) throw new Error("Device code sign-in is unavailable. Use the sign-in link instead.");
  if (!started.ok) throw new Error(`Device code request failed (${started.status}): ${startBody.slice(0, 300)}`);
  const device = JSON.parse(startBody) as { device_auth_id?: unknown; user_code?: unknown; usercode?: unknown; interval?: unknown };
  const deviceAuthId = text(device.device_auth_id);
  const userCode = text(device.user_code) ?? text(device.usercode);
  if (!deviceAuthId || !userCode) throw new Error("Device code response is missing its code");
  const interval = Number(device.interval);
  const pollMs = Number.isFinite(interval) && interval > 0 ? interval * 1000 : DEVICE_POLL_MS;
  const deadline = Date.now() + DEVICE_TIMEOUT_MS;
  input.onDeviceCode({ userCode, verificationUri: DEVICE_VERIFICATION_URL, expiresAt: new Date(deadline) });

  while (Date.now() < deadline) {
    await abortable(pollMs, input.signal);
    const polled = await post(DEVICE_TOKEN_URL, { device_auth_id: deviceAuthId, user_code: userCode });
    const pollBody = await polled.text();
    // 403/404 mean the code is not approved yet.
    if (polled.status === 403 || polled.status === 404) continue;
    if (!polled.ok) throw new Error(`Device code sign-in failed (${polled.status}): ${pollBody.slice(0, 300)}`);
    const approved = JSON.parse(pollBody) as { authorization_code?: unknown; code_verifier?: unknown };
    const code = text(approved.authorization_code);
    const verifier = text(approved.code_verifier);
    if (!code || !verifier) throw new Error("Device code approval is missing its authorization code");
    return exchangeCode(code, verifier, DEVICE_EXCHANGE_REDIRECT_URI, input.signal);
  }
  throw new Error("The device code expired. Start again.");
}

export type CodexAuthorization = { url: string; state: string; verifier: string };

/** A PKCE sign-in link. Keep `state` and `verifier` to complete it. */
export function createCodexAuthorization(): CodexAuthorization {
  const verifier = randomBytes(64).toString("base64url");
  const state = randomBytes(16).toString("hex");
  const params = new URLSearchParams({
    client_id: CLIENT_ID,
    response_type: "code",
    redirect_uri: CODEX_CALLBACK_URI,
    scope: "openid email profile offline_access",
    state,
    code_challenge: createHash("sha256").update(verifier).digest("base64url"),
    code_challenge_method: "S256",
    prompt: "login",
    id_token_add_organizations: "true",
    codex_cli_simplified_flow: "true",
  });
  return { url: `${AUTH_URL}?${params}`, state, verifier };
}

/** Finish a sign-in link with the address the provider redirected to. */
export async function completeCodexAuthorization(
  callbackUrl: string,
  authorization: Pick<CodexAuthorization, "state" | "verifier">,
  signal?: AbortSignal,
): Promise<CodexCredential> {
  let params: URLSearchParams;
  try {
    params = new URL(callbackUrl.trim()).searchParams;
  } catch {
    throw new ByokCallbackError("Paste the full address from the browser's address bar");
  }
  const denied = params.get("error_description") ?? params.get("error");
  if (denied) throw new ByokCallbackError(`Sign-in was not approved: ${denied}`);
  if (params.get("state") !== authorization.state) throw new ByokCallbackError("This address belongs to a different sign-in. Open the latest link.");
  const code = params.get("code");
  if (!code) throw new ByokCallbackError("The address has no authorization code");
  return exchangeCode(code, authorization.verifier, CODEX_CALLBACK_URI, signal);
}

/** Connection failures that happen before any request bytes are sent. */
const PRE_SEND_CODES = new Set([
  "ENOTFOUND", "EAI_AGAIN", "ECONNREFUSED", "ENETUNREACH", "EHOSTUNREACH", "UND_ERR_CONNECT_TIMEOUT",
  "CERT_HAS_EXPIRED", "UNABLE_TO_VERIFY_LEAF_SIGNATURE", "DEPTH_ZERO_SELF_SIGNED_CERT", "ERR_TLS_CERT_ALTNAME_INVALID",
  "SELF_SIGNED_CERT_IN_CHAIN", "UNABLE_TO_GET_ISSUER_CERT_LOCALLY", "CERT_NOT_YET_VALID", "CERT_REVOKED",
]);

function preSendFailure(error: unknown): boolean {
  const cause = error instanceof Error ? error.cause : undefined;
  const code = cause && typeof cause === "object" ? (cause as { code?: unknown }).code : undefined;
  return typeof code === "string" && PRE_SEND_CODES.has(code);
}

const REJECTED_REFRESH = /refresh_token_(?:reused|expired|invalidated)|token_revoked|invalid_grant|invalid_client/i;

/** Exchange the refresh token. Every failure carries its outcome; see `ByokRefreshError`. */
export async function refreshCodexCredential(credential: OAuthCredential, signal: AbortSignal): Promise<CodexCredential> {
  if (signal.aborted) throw new ByokRefreshError("pre-send", "Codex token refresh was cancelled", { cause: signal.reason });
  let response: Response;
  try {
    response = await fetch(TOKEN_URL, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded", Accept: "application/json" },
      body: new URLSearchParams({ client_id: CLIENT_ID, grant_type: "refresh_token", refresh_token: credential.refresh, scope: "openid profile email" }),
      signal,
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    throw new ByokRefreshError(preSendFailure(error) ? "pre-send" : "unknown", `Codex token refresh failed: ${message}`, { cause: error });
  }
  let body: string;
  try {
    body = await response.text();
  } catch (error) {
    throw new ByokRefreshError(response.status === 401 ? "rejected" : "unknown", "Codex token refresh response was lost", { cause: error });
  }
  if (!response.ok) {
    const outcome = response.status === 401 || REJECTED_REFRESH.test(body) ? "rejected" : "unknown";
    throw new ByokRefreshError(outcome, `Codex token refresh failed (${response.status}): ${body.slice(0, 500)}`);
  }
  let next: CodexCredential | null = null;
  try {
    next = credentialFrom(JSON.parse(body) as TokenResponse, credential as CodexCredential);
  } catch {
    next = null;
  }
  if (!next) throw new ByokRefreshError("unknown", "Codex token refresh returned no usable token");
  return next;
}

export const codexOAuth: OAuthAuth = {
  name: "ChatGPT (Codex)",
  isSubscription: true,
  login: async () => {
    throw new Error("Sign in from Settings → BYOK");
  },
  refresh: (credential, signal) => refreshCodexCredential(credential, signal),
  toAuth: async (credential) => ({ apiKey: credential.access }),
};

function compareVersions(a: string, b: string): number {
  const left = a.split(".").map(Number);
  const right = b.split(".").map(Number);
  for (let index = 0; index < Math.max(left.length, right.length); index += 1) {
    const diff = (left[index] || 0) - (right[index] || 0);
    if (diff !== 0) return diff;
  }
  return 0;
}

type UpstreamModel = {
  slug?: unknown;
  visibility?: unknown;
  supported_in_api?: unknown;
  available_in_plans?: unknown;
  minimal_client_version?: unknown;
  priority?: unknown;
};

/** IDs of the listed models an account's plan offers, in the Codex models endpoint's order. */
export function parseCodexModels(payload: unknown, plan: string | null): string[] {
  const models = (payload as { models?: unknown } | null)?.models;
  if (!Array.isArray(models)) throw new Error("Codex models response has no models");
  return (models as UpstreamModel[])
    .filter((model) => {
      if (!text(model.slug) || model.visibility !== "list" || model.supported_in_api === false) return false;
      if (plan && Array.isArray(model.available_in_plans) && !model.available_in_plans.includes(plan)) return false;
      const minimal = text(model.minimal_client_version);
      return !minimal || compareVersions(minimal, CLIENT_VERSION) <= 0;
    })
    .sort((a, b) => (Number(a.priority) || 0) - (Number(b.priority) || 0))
    .map((model) => text(model.slug) as string);
}

/** Ask the Codex models endpoint which models the signed-in account offers. */
export async function discoverCodexModels(credential: OAuthCredential, signal?: AbortSignal): Promise<string[]> {
  const account = accountId(credential);
  const response = await fetch(`${CODEX_BASE_URL}/codex/models?client_version=${CLIENT_VERSION}`, {
    headers: {
      Accept: "application/json",
      Authorization: `Bearer ${credential.access}`,
      ...CODEX_HEADERS,
      ...(account ? { "chatgpt-account-id": account } : {}),
    },
    signal,
  });
  const body = await response.text();
  if (!response.ok) throw new Error(`Codex models request failed (${response.status}): ${body.slice(0, 300)}`);
  return parseCodexModels(JSON.parse(body), describeCodexCredential(credential).plan);
}

const asRecord = (value: unknown): Record<string, unknown> => value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : {};

export function parseCodexUsage(payload: unknown, plan: string | null, now = Date.now()): UsageLimits | null {
  const body = asRecord(payload);
  const limits = [
    { id: "codex", label: undefined, limit: body.rate_limit },
    ...(Array.isArray(body.additional_rate_limits) ? body.additional_rate_limits : []).map(asRecord).map((entry) => ({
      id: text(entry.metered_feature) ?? text(entry.limit_name) ?? "limit", label: text(entry.limit_name), limit: entry.rate_limit,
    })),
  ];
  const windows = limits.flatMap(({ id, label, limit }) => (["primary", "secondary"] as const).flatMap((slot): UsageWindow[] => {
    const window = asRecord(asRecord(limit)[`${slot}_window`]);
    const used = usagePercent(window.used_percent, 100);
    if (used === null) return [];
    const seconds = Number(window.limit_window_seconds);
    const after = window.reset_after_seconds;
    const resetsAt = usageResetIso(window.reset_at) ?? (typeof after === "number" && Number.isFinite(after) && after >= 0 ? new Date(now + after * 1000).toISOString() : null);
    return [{ id: `${id}:${slot}`.slice(0, 64), ...(label && id !== "codex" ? { label: label.slice(0, 100) } : {}), minutes: Number.isFinite(seconds) && seconds >= 60 ? Math.round(seconds / 60) : null, usedPercent: Math.round(used), resetsAt }];
  }));
  const unique = windows.filter((window, index) => windows.findIndex((other) => other.id === window.id) === index).slice(0, 16);
  return unique.length ? { provider: "openai-codex", plan: text(body.plan_type)?.slice(0, 64) ?? plan, windows: unique } : null;
}

export async function readCodexLimits(credential: OAuthCredential, signal?: AbortSignal): Promise<UsageLimits | null> {
  const account = accountId(credential);
  const response = await fetch(`${CODEX_BASE_URL}/wham/usage`, {
    headers: {
      Accept: "application/json",
      Authorization: `Bearer ${credential.access}`,
      ...CODEX_HEADERS,
      ...(account ? { "chatgpt-account-id": account } : {}),
    },
    signal,
  });
  const body = await response.text();
  if (!response.ok) throw new Error(`Codex usage request failed (${response.status}): ${body.slice(0, 300)}`);
  return parseCodexUsage(JSON.parse(body), describeCodexCredential(credential).plan);
}
