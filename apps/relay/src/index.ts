import { RELAY_PROTOCOL, relayScopesAllow, type RelayScope } from "@cohub/protocol/relay";
import { bearer, verifyRelayToken } from "./auth.js";
import { MachineTunnel, TUNNEL_HEADERS } from "./tunnel.js";

export { MachineTunnel };

export type Env = {
  MACHINE: DurableObjectNamespace<MachineTunnel>;
  RELAY_TOKEN_SECRET?: string;
};

const SPACE_PATH = /^\/spaces\/([0-9a-f-]{36})\/(files|session)$/;

/** Request headers a machine may see; everything else (cookies, credentials, edge metadata) stays here. */
const FORWARDED_HEADERS = ["range", "if-range", "if-none-match", "if-modified-since", "content-type", "content-length"];

function json(status: number, body: unknown): Response {
  return Response.json(body, { status });
}

const isUpgrade = (request: Request) => request.headers.get("upgrade")?.toLowerCase() === "websocket";

function tunnel(env: Env, machineId: string) {
  return env.MACHINE.get(env.MACHINE.idFromName(machineId));
}

async function machine(request: Request, env: Env): Promise<Response> {
  if (!isUpgrade(request)) return json(426, { error: "WebSocket upgrade required" });
  const claims = await verifyRelayToken(bearer(request), env.RELAY_TOKEN_SECRET);
  if (claims?.kind !== "machine") return json(401, { error: "A valid machine relay token is required" });
  const forwarded = new Request("https://tunnel/machine", { headers: { upgrade: "websocket", [TUNNEL_HEADERS.role]: "machine" } });
  return tunnel(env, claims.sub).fetch(forwarded);
}

function neededScope(kind: string, method: string): RelayScope | null {
  if (kind === "session") return "session";
  if (method === "GET" || method === "HEAD") return "files:read";
  if (method === "PUT") return "files:write";
  return null;
}

async function peer(request: Request, env: Env, url: URL, spaceId: string, kind: string): Promise<Response> {
  const token = bearer(request) ?? url.searchParams.get("token");
  const claims = await verifyRelayToken(token, env.RELAY_TOKEN_SECRET);
  if (claims?.kind !== "peer") return json(401, { error: "A valid relay token is required" });
  if (claims.space !== spaceId) return json(403, { error: "The relay token is for another Space" });
  const scope = neededScope(kind, request.method);
  if (!scope) return json(405, { error: "Method not allowed" });
  if (!relayScopesAllow(claims.scope, scope)) return json(403, { error: `The relay token does not allow ${scope}` });
  if (kind === "session" && !isUpgrade(request)) return json(426, { error: "WebSocket upgrade required" });
  if (claims.path !== undefined && (kind !== "files" || url.searchParams.get("path") !== claims.path)) {
    return json(403, { error: "The relay token is for another file" });
  }

  const query = new URLSearchParams(url.search);
  query.delete("token");
  const search = query.toString();
  const headers = new Headers({
    [TUNNEL_HEADERS.role]: kind === "session" ? "session" : "http",
    [TUNNEL_HEADERS.space]: spaceId,
    [TUNNEL_HEADERS.scope]: JSON.stringify(claims.scope),
  });
  if (kind === "session") headers.set("upgrade", "websocket");
  if (claims.path !== undefined) headers.set(TUNNEL_HEADERS.pin, JSON.stringify({ path: claims.path, ...(claims.version ? { version: claims.version } : {}) }));
  for (const name of FORWARDED_HEADERS) {
    const value = request.headers.get(name);
    if (value !== null) headers.set(name, value);
  }
  const forwarded = new Request(`https://tunnel/${kind}${search ? `?${search}` : ""}`, {
    method: request.method,
    headers,
    body: request.body,
    signal: request.signal,
  });
  return tunnel(env, claims.mid).fetch(forwarded);
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url);
    if (url.pathname === "/healthz") return json(200, { ok: true, protocol: RELAY_PROTOCOL });
    if (url.pathname === "/machine") return machine(request, env);
    const match = SPACE_PATH.exec(url.pathname);
    if (match) return peer(request, env, url, match[1] as string, match[2] as string);
    return json(404, { error: "Not found" });
  },
} satisfies ExportedHandler<Env>;
