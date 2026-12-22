import { PREVIEW_RELAY_PARAM, type RelayScope } from "@cohub/protocol/relay";
import { bearer, signRelayToken, verifyRelayToken } from "./auth.js";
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

const HOP_BY_HOP = ["connection", "keep-alive", "proxy-authenticate", "proxy-authorization", "proxy-connection", "te", "trailer", "transfer-encoding", "upgrade"];
/** What the browser's request says about its way here, which a page could otherwise make up. */
const EDGE_HEADERS = /^(host|forwarded|x-real-ip|true-client-ip|cdn-loop|(x-forwarded|cf|x-cohub)-.*)$/;
/** `clear-site-data` and `alt-svc` reach beyond this port's origin. */
const DROPPED_RESPONSE = [...HOP_BY_HOP, "alt-svc", "clear-site-data", "set-cookie"];
const SAFE_METHODS = ["GET", "HEAD", "OPTIONS"];
/** How long a browser that opened a port keeps it open; its link must be opened sooner. */
const PORT_SESSION_SECONDS = 24 * 60 * 60;

const isPortCookie = (cookie: string) => cookie.trim().startsWith(`${PORT_COOKIE}=`);

function portRequestHeaders(request: Request, url: URL) {
  const headers = new Headers();
  for (const [name, value] of request.headers) {
    if (name !== "cookie" && !HOP_BY_HOP.includes(name) && !EDGE_HEADERS.test(name)) headers.set(name, value);
  }
  const cookies = request.headers.get("cookie")?.split(";").filter((cookie) => !isPortCookie(cookie)).join(";").trim();
  if (cookies) headers.set("cookie", cookies);
  const client = request.headers.get("cf-connecting-ip");
  if (client) headers.set("x-forwarded-for", client);
  headers.set("x-forwarded-host", url.host);
  headers.set("x-forwarded-proto", url.protocol.slice(0, -1));
  return headers;
}

/** The cookie that opens a port goes along with any request to it, so other sites may not write or open sockets with it. */
function fromAnotherSite(request: Request, url: URL) {
  const site = request.headers.get("sec-fetch-site");
  if (site) return site !== "same-origin" && site !== "none";
  const origin = request.headers.get("origin");
  return origin !== null && origin !== url.origin;
}

async function portClaims(token: string | null | undefined, env: Env, url: URL) {
  const claims = await verifyRelayToken(token ?? null, env.RELAY_TOKEN_SECRET);
  return claims?.kind === "preview" && claims.host === url.host && "port" in claims.target ? { ...claims, port: claims.target.port } : null;
}

/** One port of a machine on its own origin, open to a browser that opened its signed link: a plain reverse proxy, WebSockets included. */
export async function portTunnel(request: Request, env: Env, url: URL) {
  const token = url.searchParams.get(PORT_PARAM);
  const link = token === null ? null : await portClaims(token, env, url);
  const opened = link?.session ? null : link;
  const claims = opened ?? await portClaims(readCookie(request, PORT_COOKIE), env, url);
  if (!claims) return new Response("This link has expired. Open the port again in Cohub.", { status: 401 });
  if (token !== null) {
    url.searchParams.delete(PORT_PARAM);
    const headers = new Headers({ "cache-control": "private, no-store", "referrer-policy": "no-referrer", location: url.toString() });
    if (opened) {
      const { sub, mid, host, target } = opened;
      const session = await signRelayToken({ kind: "preview", sub, mid, host, target, session: true }, PORT_SESSION_SECONDS, env.RELAY_TOKEN_SECRET);
      headers.set("set-cookie", `${PORT_COOKIE}=${session}; Path=/; Secure; HttpOnly; SameSite=Lax; Max-Age=${PORT_SESSION_SECONDS}`);
    }
    return new Response(null, { status: 302, headers });
  }
  const socket = request.headers.get("upgrade")?.toLowerCase() === "websocket";
  if ((socket || !SAFE_METHODS.includes(request.method)) && fromAnotherSite(request, url)) {
    return new Response("Cross-site request blocked", { status: 403 });
  }
  const headers = portRequestHeaders(request, url);
  headers.set(TUNNEL_HEADERS.role, socket ? "socket" : "http");
  headers.set(TUNNEL_HEADERS.scope, JSON.stringify(["preview:port"] satisfies RelayScope[]));
  headers.set(TUNNEL_HEADERS.space, "");
  if (socket) headers.set("upgrade", "websocket");
  const response = await env.MACHINE.get(env.MACHINE.idFromName(claims.mid)).fetch(new Request(`https://tunnel/ports/${claims.port}${url.pathname}${url.search}`, {
    method: request.method, headers, signal: request.signal, redirect: "manual",
    body: request.method === "GET" || request.method === "HEAD" ? null : request.body,
  }));
  if (response.status === 101) return response;
  const outgoing = new Headers();
  for (const [name, value] of response.headers) {
    if (!DROPPED_RESPONSE.includes(name)) outgoing.append(name, value);
  }
  for (const cookie of response.headers.getSetCookie()) {
    // Without its Domain, a cookie stays on this port's origin instead of reaching every other one beside it.
    if (!isPortCookie(cookie)) outgoing.append("set-cookie", cookie.split(";").filter((part) => !/^\s*domain\s*=/i.test(part)).join(";"));
  }
  return new Response(response.body, { status: response.status, statusText: response.statusText, headers: outgoing });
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
