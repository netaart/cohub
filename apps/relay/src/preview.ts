import { PREVIEW_RELAY_PARAM, type RelayScope } from "@cohub/protocol/relay";
import { bearer, verifyRelayToken } from "./auth.js";
import type { Env } from "./index.js";
import { TUNNEL_HEADERS } from "./tunnel.js";

const PORT_COOKIE = "__Host-cohub-preview";
const SPACE_COOKIE = "__Secure-cohub-preview";
const PORT_PARAM = "__cohub_preview";
const SAFE_RESPONSE = ["content-type", "content-length", "content-range", "accept-ranges", "etag", "last-modified"];
const PREVIEW_POLICY = "sandbox allow-scripts allow-same-origin allow-forms allow-popups allow-downloads allow-modals";

function read(request: Request, env: Env, mid: string, path: string, scope: RelayScope, space = "") {
  const headers = new Headers({
    [TUNNEL_HEADERS.role]: "http",
    [TUNNEL_HEADERS.scope]: JSON.stringify([scope]),
    [TUNNEL_HEADERS.space]: space,
  });
  for (const name of ["range", "if-range", "if-none-match", "if-modified-since", "accept"]) {
    const value = request.headers.get(name);
    if (value !== null) headers.set(name, value);
  }
  return env.MACHINE.get(env.MACHINE.idFromName(mid)).fetch(new Request(`https://tunnel${path}`, {
    method: request.method, headers, signal: request.signal, redirect: "manual",
  }));
}

export async function ports(request: Request, env: Env, mid: string) {
  if (request.method !== "GET") return new Response(null, { status: 405 });
  const claims = await verifyRelayToken(bearer(request), env.RELAY_TOKEN_SECRET);
  if (claims?.kind !== "peer" || claims.mid !== mid || claims.space !== "" || !claims.scope.includes("ports:read")) {
    return new Response(null, { status: 403 });
  }
  const response = await read(request, env, mid, "/ports", "ports:read");
  return new Response(response.body, { status: response.status, headers: { "content-type": "application/json", "cache-control": "no-store" } });
}

const secondsLeft = (exp: number) => exp - Math.floor(Date.now() / 1000);

function readCookie(request: Request, name: string) {
  return request.headers.get("cookie")?.split(/;\s*/).find((part) => part.startsWith(`${name}=`))?.slice(name.length + 1);
}

function previewResponse(response: Response, extra: Record<string, string> = {}) {
  const headers = new Headers({
    "cache-control": "private, no-store", "referrer-policy": "no-referrer", "x-content-type-options": "nosniff",
    "content-security-policy": PREVIEW_POLICY, ...extra,
  });
  for (const name of SAFE_RESPONSE) {
    const value = response.headers.get(name);
    if (value !== null) headers.set(name, value);
  }
  return new Response(response.body, { status: response.status, headers });
}

/** A signed port preview can bootstrap only its own disposable host, never the relay's API origin. */
export async function portPreview(request: Request, env: Env, url: URL) {
  if (request.method !== "GET" && request.method !== "HEAD") return new Response(null, { status: 405 });
  if (request.headers.has("upgrade") || request.headers.has("service-worker")) return new Response(null, { status: 403 });
  const token = url.searchParams.get(PORT_PARAM);
  const claims = await verifyRelayToken(token ?? readCookie(request, PORT_COOKIE) ?? null, env.RELAY_TOKEN_SECRET);
  if (claims?.kind !== "preview" || claims.host !== url.host || !("port" in claims.target)) {
    return new Response("Preview expired. Reopen it in Cohub.", { status: 401 });
  }
  if (token) {
    url.searchParams.delete(PORT_PARAM);
    return new Response(null, { status: 302, headers: {
      "cache-control": "private, no-store", "referrer-policy": "no-referrer", location: url.toString(),
      "set-cookie": `${PORT_COOKIE}=${token}; Path=/; Secure; HttpOnly; SameSite=None; Partitioned; Max-Age=${secondsLeft(claims.exp)}`,
    } });
  }
  const response = await read(request, env, claims.mid, `/ports/${claims.target.port}${url.pathname}${url.search}`, "preview:port");
  const location = response.headers.get("location");
  if (location && response.status >= 300 && response.status < 400) {
    const next = new URL(location, url);
    if (next.origin !== url.origin) return new Response("External redirect blocked", { status: 502 });
    return previewResponse(response, { location: next.href });
  }
  return previewResponse(response);
}

const SPACE_PATH = /^\/s\/([0-9a-f-]{36})\/(.*)$/;

/**
 * The preview host shows every Space's files. The API behind it checks who may see them, and sends a machine
 * Space's requests back with a token, whose bytes then come straight from the machine. Anything else goes to the API.
 */
export async function spacePreview(request: Request, env: Env, url: URL): Promise<Response> {
  const match = SPACE_PATH.exec(url.pathname);
  if (!match || (request.method !== "GET" && request.method !== "HEAD")) return fetch(request);
  const [, spaceId, rawPath] = match as unknown as [string, string, string];
  const cookie = (value: string, maxAge: number) =>
    `${SPACE_COOKIE}=${value}; Path=/s/${spaceId}/; Secure; HttpOnly; SameSite=None; Partitioned; Max-Age=${maxAge}`;
  const held = readCookie(request, SPACE_COOKIE);
  if (url.searchParams.has("token")) {
    // A new session: the API decides again who serves the Space, so what was decided before ends here.
    const response = await fetch(request);
    if (!held) return response;
    const fresh = new Response(response.body, response);
    fresh.headers.append("set-cookie", cookie("", 0));
    return fresh;
  }
  const granted = url.searchParams.get(PREVIEW_RELAY_PARAM);
  const claims = await verifyRelayToken(granted ?? held ?? null, env.RELAY_TOKEN_SECRET);
  if (claims?.kind !== "preview" || claims.host !== url.host || !("space" in claims.target) || claims.target.space !== spaceId) return fetch(request);
  let path: string;
  try {
    path = decodeURIComponent(rawPath);
  } catch {
    return new Response(null, { status: 400 });
  }
  const query = new URLSearchParams({ binding: claims.target.binding, path });
  const response = await read(request, env, claims.mid, `/preview?${query}`, "preview:space", spaceId);
  if (response.status === 403 && !granted) {
    // The Space may be served from another folder or machine by now, which the API knows.
    await response.body?.cancel();
    return fetch(request);
  }
  return previewResponse(response, granted ? { "set-cookie": cookie(granted, secondsLeft(claims.exp)) } : {});
}
