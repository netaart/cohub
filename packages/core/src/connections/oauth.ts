import { createHash, randomBytes } from "node:crypto";
import type { ConnectorDefinition, OAuthClientCredentials } from "./connector.js";

export type OAuthTokens = {
  accessToken: string;
  refreshToken: string | null;
  expiresAt: number | null;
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
  const { required, supported } = connector.oauth.scopes;
  const wanted = new Set([...required, ...(requested?.length ? requested : connector.oauth.scopes.default)]);
  return supported.filter((scope) => wanted.has(scope));
}

export function buildAuthorizationUrl(connector: ConnectorDefinition, client: OAuthClientCredentials, input: {
  state: string;
  redirectUri: string;
  scopes: readonly string[];
}): { url: string; codeVerifier: string | null } {
  const url = new URL(connector.oauth.authorizeUrl);
  url.searchParams.set("response_type", "code");
  url.searchParams.set("client_id", client.clientId);
  url.searchParams.set("redirect_uri", input.redirectUri);
  url.searchParams.set("scope", input.scopes.join(" "));
  url.searchParams.set("state", input.state);
  for (const [key, value] of Object.entries(connector.oauth.authorizeParams ?? {})) url.searchParams.set(key, value);
  if (!connector.oauth.pkce) return { url: url.toString(), codeVerifier: null };
  const codeVerifier = base64Url(randomBytes(32));
  url.searchParams.set("code_challenge", base64Url(createHash("sha256").update(codeVerifier).digest()));
  url.searchParams.set("code_challenge_method", "S256");
  return { url: url.toString(), codeVerifier };
}

async function tokenRequest(
  url: string,
  client: OAuthClientCredentials,
  params: Record<string, string>,
  fetcher: typeof fetch,
  signal: AbortSignal,
): Promise<Response> {
  return fetcher(url, {
    method: "POST",
    headers: {
      Authorization: `Basic ${Buffer.from(`${encodeURIComponent(client.clientId)}:${encodeURIComponent(client.clientSecret)}`).toString("base64")}`,
      "Content-Type": "application/x-www-form-urlencoded",
      Accept: "application/json",
    },
    body: new URLSearchParams(params),
    signal,
  });
}

async function readTokens(response: Response, previousRefreshToken: string | null): Promise<OAuthTokens> {
  const body = await response.json().catch(() => null) as Record<string, unknown> | null;
  if (!response.ok || typeof body?.access_token !== "string") {
    const reason = typeof body?.error_description === "string" ? body.error_description : typeof body?.error === "string" ? body.error : `HTTP ${response.status}`;
    if (response.status === 400 || response.status === 401) throw new OAuthGrantError(reason);
    throw new Error(`Token request failed: ${reason}`);
  }
  const expiresIn = typeof body.expires_in === "number" ? body.expires_in : null;
  return {
    accessToken: body.access_token,
    // Services that do not rotate refresh tokens leave it out of refresh responses.
    refreshToken: typeof body.refresh_token === "string" ? body.refresh_token : previousRefreshToken,
    expiresAt: expiresIn ? Date.now() + expiresIn * 1000 : null,
    scopes: typeof body.scope === "string" ? body.scope.split(/[\s,]+/).filter(Boolean) : null,
  };
}

export async function exchangeAuthorizationCode(connector: ConnectorDefinition, client: OAuthClientCredentials, input: {
  code: string;
  redirectUri: string;
  codeVerifier: string | null;
}, fetcher: typeof fetch, signal: AbortSignal): Promise<OAuthTokens> {
  const response = await tokenRequest(connector.oauth.tokenUrl, client, {
    grant_type: "authorization_code",
    code: input.code,
    redirect_uri: input.redirectUri,
    ...(input.codeVerifier ? { code_verifier: input.codeVerifier } : {}),
  }, fetcher, signal);
  return readTokens(response, null);
}

export async function refreshOAuthTokens(connector: ConnectorDefinition, client: OAuthClientCredentials, refreshToken: string, fetcher: typeof fetch, signal: AbortSignal): Promise<OAuthTokens> {
  const response = await tokenRequest(connector.oauth.tokenUrl, client, { grant_type: "refresh_token", refresh_token: refreshToken }, fetcher, signal);
  return readTokens(response, refreshToken);
}

export async function revokeOAuthToken(connector: ConnectorDefinition, client: OAuthClientCredentials, token: string, fetcher: typeof fetch, signal: AbortSignal): Promise<void> {
  if (!connector.oauth.revokeUrl) return;
  const response = await tokenRequest(connector.oauth.revokeUrl, client, { token }, fetcher, signal);
  if (!response.ok) throw new Error(`Token revocation failed: HTTP ${response.status}`);
}
