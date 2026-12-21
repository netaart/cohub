import { createHmac, timingSafeEqual } from "node:crypto";
import { RELAY_AUDIENCE, RELAY_CALLBACK_AUDIENCE, type RelayControlAction, type RelayPreviewClaims, type RelayScope } from "@cohub/protocol/relay";

export type RelayConfig = { url: string; secret: string };

export type RelayTokenClaims =
  | Omit<RelayPreviewClaims, "aud" | "exp">
  | { kind: "machine"; sub: string; instance?: string }
  | { kind: "control"; sub: string }
  | { kind: "peer"; sub: string; mid: string; space: string; scope: RelayScope[]; path?: string; version?: string; run?: string };

const HEADER = Buffer.from(JSON.stringify({ alg: "HS256", typ: "JWT" })).toString("base64url");
const encode = (value: unknown) => Buffer.from(JSON.stringify(value)).toString("base64url");
const sign = (secret: string, body: string) => createHmac("sha256", secret).update(body).digest("base64url");

function signToken(secret: string, payload: Record<string, unknown>, ttlSeconds: number, now: number) {
  if (!secret) throw new Error("RELAY_TOKEN_SECRET is not set");
  const iat = Math.floor(now / 1000);
  const exp = iat + ttlSeconds;
  const body = `${HEADER}.${encode({ ...payload, iat, exp })}`;
  return { token: `${body}.${sign(secret, body)}`, expiresAt: exp * 1000 };
}

/** A token the relay accepts; the relay verifies it with the same secret. */
export function signRelayToken(secret: string, claims: RelayTokenClaims, ttlSeconds: number, now = Date.now()) {
  return signToken(secret, { ...claims, aud: RELAY_AUDIENCE }, ttlSeconds, now);
}

/** The token the relay signs to report on a machine; exported for tests. */
export function signRelayCallbackToken(secret: string, machineId: string, ttlSeconds = 60, now = Date.now()) {
  return signToken(secret, { kind: "relay", sub: machineId, aud: RELAY_CALLBACK_AUDIENCE }, ttlSeconds, now).token;
}

/** The machine id a relay callback is about, or null unless the relay signed it for callbacks and it is current. */
export function verifyRelayCallbackToken(secret: string, token: string | null | undefined, now = Date.now()): string | null {
  if (!secret || !token) return null;
  const parts = token.split(".");
  if (parts.length !== 3) return null;
  const expected = Buffer.from(sign(secret, `${parts[0]}.${parts[1]}`));
  const actual = Buffer.from(parts[2] ?? "");
  if (expected.length !== actual.length || !timingSafeEqual(expected, actual)) return null;
  try {
    if ((JSON.parse(Buffer.from(parts[0] ?? "", "base64url").toString("utf8")) as { alg?: unknown }).alg !== "HS256") return null;
    const claims = JSON.parse(Buffer.from(parts[1] ?? "", "base64url").toString("utf8")) as Record<string, unknown>;
    if (claims.aud !== RELAY_CALLBACK_AUDIENCE || claims.kind !== "relay") return null;
    if (typeof claims.exp !== "number" || claims.exp * 1000 <= now) return null;
    return typeof claims.sub === "string" && claims.sub ? claims.sub : null;
  } catch {
    return null;
  }
}

function relayUrl(base: string, path: string, protocol: "http" | "ws") {
  const url = new URL(path, base);
  if (protocol === "ws") url.protocol = url.protocol === "https:" ? "wss:" : "ws:";
  return url;
}

export const relayMachineUrl = (base: string) => relayUrl(base, "/machine", "ws").toString();
export const relaySessionUrl = (base: string, spaceId: string) => relayUrl(base, `/spaces/${spaceId}/session`, "ws").toString();
export const relayFilesUrl = (base: string, spaceId: string) => relayUrl(base, `/spaces/${spaceId}/files`, "http");
export const relayFoldersUrl = (base: string, machineId: string) => relayUrl(base, `/machines/${machineId}/folders`, "http");
export const relayRunOutputUrl = (base: string, machineId: string, runId: string) => relayUrl(base, `/machines/${machineId}/runs/${runId}/output`, "http").toString();
export const relayControlUrl = (base: string, machineId: string, action: RelayControlAction) =>
  relayUrl(base, `/internal/machines/${machineId}/${action}`, "http").toString();
