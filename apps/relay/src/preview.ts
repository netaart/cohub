import type { RelayScope } from "@cohub/protocol/relay";
import { bearer, verifyRelayToken } from "./auth.js";
import type { Env } from "./index.js";
import { TUNNEL_HEADERS } from "./tunnel.js";

const COOKIE = "__Host-cohub-preview";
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

/** A signed preview can bootstrap only its own disposable host, never the relay's API origin. */
export async function preview(request: Request, env: Env, url: URL) {
  if (request.method !== "GET" && request.method !== "HEAD") return new Response(null, { status: 405 });
  if (request.headers.has("upgrade") || request.headers.has("service-worker")) return new Response(null, { status: 403 });
  const cookie = request.headers.get("cookie")?.split(/;\s*/).find((part) => part.startsWith(`${COOKIE}=`))?.slice(COOKIE.length + 1);
  const key = url.searchParams.has("__cohub_preview") ? "__cohub_preview" : "token";
  const token = url.searchParams.get(key);
  const claims = await verifyRelayToken(token ?? cookie ?? null, env.RELAY_TOKEN_SECRET);
  if (claims?.kind !== "preview" || claims.host !== url.host) return new Response("Preview expired. Reopen it in Cohub.", { status: 401 });
  const { mid, target } = claims;
  const prefix = "space" in target ? `/s/${target.space}/` : "/";
  if (!url.pathname.startsWith(prefix)) return new Response(null, { status: 403 });
  const headers = new Headers({ "cache-control": "private, no-store", "referrer-policy": "no-referrer", "x-content-type-options": "nosniff" });
  if (token) {
    url.searchParams.delete(key);
    headers.set("location", url.toString());
    headers.set("set-cookie", `${COOKIE}=${token}; Path=/; Secure; HttpOnly; SameSite=None; Partitioned; Max-Age=${claims.exp - Math.floor(Date.now() / 1000)}`);
    return new Response(null, { status: 302, headers });
  }
  let response: Response;
  if ("space" in target) {
    let path: string;
    try {
      path = decodeURIComponent(url.pathname.slice(prefix.length));
    } catch {
      return new Response(null, { status: 400 });
    }
    const query = new URLSearchParams({ binding: target.binding, path });
    response = await read(request, env, mid, `/preview?${query}`, "preview:space", target.space);
  } else {
    response = await read(request, env, mid, `/ports/${target.port}${url.pathname}${url.search}`, "preview:port");
    const location = response.headers.get("location");
    if (location && response.status >= 300 && response.status < 400) {
      const next = new URL(location, url);
      if (next.origin !== url.origin) return new Response("External redirect blocked", { status: 502 });
      headers.set("location", next.href);
    }
  }
  for (const name of SAFE_RESPONSE) {
    const value = response.headers.get(name);
    if (value !== null) headers.set(name, value);
  }
  headers.set("content-security-policy", PREVIEW_POLICY);
  return new Response(response.body, { status: response.status, headers });
}
