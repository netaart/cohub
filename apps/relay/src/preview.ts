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

const SPACE_PATH = /^\/m\/([0-9a-f-]{36})\/(.*)$/;

/**
 * A machine Space's files, on the preview host's `/m/*`. The API checks who may see them at `/s/*`, where every
 * preview starts, and sends the browser here with a token. Without a usable one, the browser goes back to ask again.
 */
export async function spacePreview(request: Request, env: Env, url: URL): Promise<Response> {
  if (request.method !== "GET" && request.method !== "HEAD") return new Response(null, { status: 405 });
  const match = SPACE_PATH.exec(url.pathname);
  if (!match) return new Response(null, { status: 404 });
  const [, spaceId, rawPath] = match as unknown as [string, string, string];
  const granted = url.searchParams.get(PREVIEW_RELAY_PARAM);
  const askApi = () => {
    // Left in place, the parameter has the API serve the file itself: the token it just gave did not work here.
    if (granted !== null) url.searchParams.set(PREVIEW_RELAY_PARAM, "");
    return new Response(null, { status: 302, headers: {
      "cache-control": "private, no-store", "referrer-policy": "no-referrer", location: `/s/${spaceId}/${rawPath}${url.search}`,
    } });
  };
  const claims = await verifyRelayToken(granted ?? readCookie(request, SPACE_COOKIE) ?? null, env.RELAY_TOKEN_SECRET);
  if (claims?.kind !== "preview" || claims.host !== url.host || !("space" in claims.target) || claims.target.space !== spaceId) return askApi();
  let path: string;
  try {
    path = decodeURIComponent(rawPath);
  } catch {
    return new Response(null, { status: 400 });
  }
  const query = new URLSearchParams({ binding: claims.target.binding, path });
  const response = await read(request, env, claims.mid, `/preview?${query}`, "preview:space", spaceId);
  if (response.status === 403) {
    // The Space may be served from another folder or machine by now, which the API knows.
    await response.body?.cancel();
    return askApi();
  }
  return previewResponse(response, granted ? {
    "set-cookie": `${SPACE_COOKIE}=${granted}; Path=/m/${spaceId}/; Secure; HttpOnly; SameSite=None; Partitioned; Max-Age=${secondsLeft(claims.exp)}`,
  } : {});
}
