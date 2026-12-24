import { createHash, randomBytes } from "node:crypto";
import type { ConnectorDefinition, ConnectorFields, OAuthClientCredentials, OAuthConnectorAuth } from "./connector.js";

export type OAuthTokens = {
  accessToken: string;
  refreshToken: string | null;
  expiresAt: number | null;
  refreshExpiresAt: number | null;
  scopes: string[] | null;
};

export class OAuthGrantError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "OAuthGrantError";
  }
}

const base64Url = (bytes: Buffer) => bytes.toString("base64url");

export function resolveScopes(connector: ConnectorDefinition, requested?: readonly string[]): string[] {
  const { required, supported } = connector.scopes;
  const wanted = new Set([...required, ...(requested ?? connector.scopes.default)]);
  const scopes = supported.filter((scope) => wanted.has(scope));
  return connector.auth.type === "oauth" && connector.auth.requestScopes ? connector.auth.requestScopes(scopes) : scopes;
}

export function buildAuthorizationUrl(auth: OAuthConnectorAuth, client: OAuthClientCredentials, input: {
  settings: ConnectorFields;
  state: string;
  redirectUri: string;
  scopes: readonly string[];
}): { url: string; codeVerifier: string | null } {
  if (client.installationUrl) {
    const url = new URL(client.installationUrl);
    url.searchParams.set("state", input.state);
    return { url: url.toString(), codeVerifier: null };
  }
  const url = new URL(auth.endpoints(input.settings).authorizeUrl);
  url.searchParams.set("response_type", "code");
  url.searchParams.set("client_id", client.clientId);
  url.searchParams.set("redirect_uri", input.redirectUri);
  if (input.scopes.length) url.searchParams.set("scope", input.scopes.join(auth.scopeSeparator ?? " "));
  url.searchParams.set("state", input.state);
  for (const [key, value] of Object.entries(auth.authorizeParams ?? {})) url.searchParams.set(key, value);
  if (!auth.pkce) return { url: url.toString(), codeVerifier: null };
  const codeVerifier = base64Url(randomBytes(32));
  url.searchParams.set("code_challenge", base64Url(createHash("sha256").update(codeVerifier).digest()));
  url.searchParams.set("code_challenge_method", "S256");
  return { url: url.toString(), codeVerifier };
}

type TokenCall = { auth: OAuthConnectorAuth; client: OAuthClientCredentials; settings: ConnectorFields; fetch: typeof fetch; signal: AbortSignal };

function tokenRequest(call: TokenCall, url: string, params: Record<string, string>, operation: "grant" | "revoke" = "grant"): Promise<Response> {
  const { auth, client } = call;
  const basic = auth.tokenRequest === "basic-form";
  const json = auth.tokenRequest === "json";
  const data = basic || (auth.tokenRequest === "form" && operation === "revoke")
    ? params
    : { ...params, client_id: client.clientId, client_secret: client.clientSecret };
  const headers = new Headers({
    Accept: "application/json",
    "Content-Type": json ? "application/json; charset=utf-8" : "application/x-www-form-urlencoded",
  });
  if (basic) {
    const pair = `${encodeURIComponent(client.clientId)}:${encodeURIComponent(client.clientSecret)}`;
    headers.set("Authorization", `Basic ${Buffer.from(pair).toString("base64")}`);
  }
  return call.fetch(url, { method: "POST", headers, body: json ? JSON.stringify(data) : new URLSearchParams(data), signal: call.signal });
}

const GRANT_ERRORS = new Set([
  "invalid_grant",
  "invalid_client",
  "unauthorized_client",
  "invalid_code",
  "code_already_used",
  "invalid_refresh_token",
  "bad_verification_code",
  "bad_refresh_token",
]);
const seconds = (value: unknown) => typeof value === "number" && value > 0 ? Date.now() + value * 1000 : null;

async function readTokens(auth: OAuthConnectorAuth, response: Response, previousRefreshToken: string | null, allowed: string[]): Promise<OAuthTokens> {
  const body = await response.json().catch(() => null) as Record<string, unknown> | null;
  if (!response.ok || typeof body?.access_token !== "string") {
    const reason = typeof body?.error_description === "string" ? body.error_description : typeof body?.error === "string" ? body.error : `HTTP ${response.status}`;
    const code = typeof body?.code === "number" && body.code !== 0 ? ` (${body.code})` : "";
    if (response.status === 400 || response.status === 401 || GRANT_ERRORS.has(String(body?.error))) throw new OAuthGrantError(`${reason}${code}`);
    throw new Error(`Token request failed: ${reason}${code}`);
  }
  const scopes = typeof body.scope === "string" ? body.scope.split(/[\s,]+/).filter(Boolean) : null;
  // Services that do not rotate refresh tokens leave it out of refresh responses.
  const rotated = typeof body.refresh_token === "string";
  return {
    accessToken: body.access_token,
    refreshToken: rotated ? body.refresh_token as string : previousRefreshToken,
    expiresAt: seconds(body.expires_in),
    refreshExpiresAt: rotated ? seconds(body.refresh_token_expires_in) : null,
    scopes: auth.grantScopes ? auth.grantScopes(scopes ?? (previousRefreshToken ? allowed : []), allowed) : scopes,
  };
}

export async function exchangeAuthorizationCode(call: TokenCall, input: {
  scopes: string[];
  code: string;
  redirectUri: string;
  codeVerifier: string | null;
}): Promise<OAuthTokens> {
  const response = await tokenRequest(call, call.auth.endpoints(call.settings).tokenUrl, {
    grant_type: "authorization_code",
    code: input.code,
    redirect_uri: input.redirectUri,
    ...(input.codeVerifier ? { code_verifier: input.codeVerifier } : {}),
  });
  return readTokens(call.auth, response, null, input.scopes);
}

export async function refreshOAuthTokens(call: TokenCall, refreshToken: string, allowed: string[]): Promise<OAuthTokens> {
  const response = await tokenRequest(call, call.auth.endpoints(call.settings).tokenUrl, { grant_type: "refresh_token", refresh_token: refreshToken });
  return readTokens(call.auth, response, refreshToken, allowed);
}

export async function revokeOAuthToken(call: TokenCall, token: string): Promise<void> {
  const revokeUrl = call.auth.endpoints(call.settings).revokeUrl;
  if (!revokeUrl) return;
  const response = await tokenRequest(call, revokeUrl, { token }, "revoke");
  if (!response.ok) throw new Error(`Token revocation failed: HTTP ${response.status}`);
}
