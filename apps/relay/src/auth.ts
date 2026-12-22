import { RELAY_AUDIENCE, RELAY_SCOPES, type RelayClaims, type RelayPreviewClaims, type RelayScope } from "@cohub/protocol/relay";
import { jwtVerify, SignJWT } from "jose";

const keys = new Map<string, Uint8Array>();

export function signingKey(secret: string): Uint8Array {
  let value = keys.get(secret);
  if (!value) {
    value = new TextEncoder().encode(secret);
    keys.set(secret, value);
  }
  return value;
}

const isScope = (value: unknown): value is RelayScope => typeof value === "string" && (RELAY_SCOPES as readonly string[]).includes(value);

/** A valid relay token's claims, or null for any token this relay did not sign or that expired. */
export async function verifyRelayToken(token: string | null, secret: string | undefined): Promise<RelayClaims | null> {
  if (!token || !secret) return null;
  try {
    const { payload } = await jwtVerify(token, signingKey(secret), { audience: RELAY_AUDIENCE, algorithms: ["HS256"], requiredClaims: ["exp", "sub"] });
    if (typeof payload.sub !== "string" || !payload.sub || typeof payload.exp !== "number") return null;
    if (payload.kind === "machine") {
      const instance = typeof payload.instance === "string" && payload.instance && payload.instance.length <= 64 ? payload.instance : undefined;
      return { aud: RELAY_AUDIENCE, kind: "machine", sub: payload.sub, ...(instance ? { instance } : {}), exp: payload.exp };
    }
    if (payload.kind === "control") return { aud: RELAY_AUDIENCE, kind: "control", sub: payload.sub, exp: payload.exp };
    if (payload.kind === "preview") {
      const { mid, host, target } = payload;
      if (typeof mid !== "string" || !mid || typeof host !== "string" || !target || typeof target !== "object") return null;
      const base = { aud: RELAY_AUDIENCE, kind: "preview", sub: payload.sub, mid, host, exp: payload.exp } as const;
      if ("port" in target && typeof target.port === "number" && Number.isInteger(target.port) && target.port > 0 && target.port <= 65535) {
        return { ...base, target: { port: target.port }, ...(payload.session === true ? { session: true as const } : {}) };
      }
      if ("space" in target && typeof target.space === "string" && target.space && "binding" in target && typeof target.binding === "string" && target.binding) {
        return { ...base, target: { space: target.space, binding: target.binding } };
      }
      return null;
    }
    if (payload.kind !== "peer") return null;
    const { mid, space, scope, path, version, run } = payload as Record<string, unknown>;
    if (typeof mid !== "string" || !mid || typeof space !== "string") return null;
    if (!Array.isArray(scope) || scope.length === 0 || !scope.every(isScope)) return null;
    if ((path !== undefined && (typeof path !== "string" || !path)) || (version !== undefined && (typeof version !== "string" || path === undefined))) return null;
    if (run !== undefined && (typeof run !== "string" || !run)) return null;
    return {
      aud: RELAY_AUDIENCE,
      kind: "peer",
      sub: payload.sub,
      mid,
      space,
      scope,
      ...(path === undefined ? {} : { path }),
      ...(version === undefined ? {} : { version }),
      ...(run === undefined ? {} : { run }),
      exp: payload.exp,
    };
  } catch {
    return null;
  }
}

export function signRelayToken({ sub, ...claims }: Omit<RelayPreviewClaims, "aud" | "exp">, ttlSeconds: number, secret = ""): Promise<string> {
  return new SignJWT(claims).setProtectedHeader({ alg: "HS256", typ: "JWT" }).setSubject(sub).setAudience(RELAY_AUDIENCE).setExpirationTime(`${ttlSeconds}s`).sign(signingKey(secret));
}

export function bearer(request: Request): string | null {
  const header = request.headers.get("authorization");
  if (!header) return null;
  const [scheme, token] = header.split(" ");
  return scheme?.toLowerCase() === "bearer" && token ? token : null;
}
