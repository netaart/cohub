import { MACHINE_RUN_STATE_HEADER, RELAY_PROTOCOL, relayScopesAllow, type RelayScope } from "@cohub/protocol/relay";
import { bearer, verifyRelayToken } from "./auth.js";
import { PortAddress, ports, portTunnel } from "./ports.js";
import { spacePreview } from "./preview.js";
import { transfer, TRANSFER_PATH } from "./transfer.js";
import { display, DISPLAY_LIVE_PATH, DISPLAY_PATH, liveDisplay } from "./display.js";
import { MachineTunnel, TUNNEL_HEADERS } from "./tunnel.js";

export { MachineTunnel, PortAddress };

export type Env = {
  MACHINE: DurableObjectNamespace<MachineTunnel>;
  PORT_ADDRESS: DurableObjectNamespace<PortAddress>;
  RELAY_TOKEN_SECRET?: string;
  /** Where the relay reports machines connecting, what they serve and disconnecting; unset in isolated tests. */
  API_URL?: string;
  /** This relay's own host, beside which open ports sit as `<label>-<host>`; locally they are `<label>.localhost`. */
  RELAY_HOST?: string;
  /** The host of Space previews, whose `/m/*` is routed here; the API serves the rest of it. */
  PREVIEW_HOST?: string;
};

const SPACE_PATH = /^\/spaces\/([0-9a-f-]{36})\/(files|session)$/;
const CONTROL_PATH = /^\/internal\/machines\/([0-9a-f-]{36})\/(evict|reconnect|sync|runs)$/;
const SETTINGS_PATH = /^\/machines\/([0-9a-f-]{36})\/settings$/;
const FOLDERS_PATH = /^\/machines\/([0-9a-f-]{36})\/folders$/;
const RUN_OUTPUT_PATH = /^\/machines\/([0-9a-f-]{36})\/runs\/([0-9a-f-]{36})\/output$/;

/** Response headers a machine may set on a file; the relay sets the rest itself. */
const FILE_RESPONSE_HEADERS = ["content-type", "content-length", "content-range", "accept-ranges", "etag", "last-modified"];
const CORS_HEADERS = {
  "access-control-allow-origin": "*",
  "access-control-expose-headers": "content-range, accept-ranges, content-length, content-disposition",
};
const RUN_OUTPUT_CORS = {
  "access-control-allow-origin": "*",
  "access-control-expose-headers": MACHINE_RUN_STATE_HEADER,
};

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
  const forwarded = new Request("https://tunnel/machine", {
    headers: {
      upgrade: "websocket",
      [TUNNEL_HEADERS.role]: "machine",
      [TUNNEL_HEADERS.machine]: claims.sub,
      ...(claims.instance ? { [TUNNEL_HEADERS.instance]: claims.instance } : {}),
    },
  });
  return tunnel(env, claims.sub).fetch(forwarded);
}

async function control(request: Request, env: Env, machineId: string, action: string): Promise<Response> {
  if (request.method !== "POST") return json(405, { error: "Method not allowed" });
  const claims = await verifyRelayToken(bearer(request), env.RELAY_TOKEN_SECRET);
  if (claims?.kind !== "control" || claims.sub !== machineId) return json(401, { error: "A valid control token is required" });
  return tunnel(env, machineId).fetch(new Request("https://tunnel/control", {
    method: "POST",
    headers: { [TUNNEL_HEADERS.role]: "control", [TUNNEL_HEADERS.action]: action },
  }));
}

function attachment(name: string): string {
  const fallback = name.replace(/[^\x20-\x7e]|["\\]/g, "_");
  return `attachment; filename="${fallback}"; filename*=UTF-8''${encodeURIComponent(name)}`;
}

/**
 * A file is user content on a Cohub origin, served to any page holding its link: it never runs there,
 * never leaks its link as a referrer, and opens in place only when it is audio or video.
 */
function fileResponse(response: Response, url: URL): Response {
  const headers = new Headers(CORS_HEADERS);
  for (const name of FILE_RESPONSE_HEADERS) {
    const value = response.headers.get(name);
    if (value !== null) headers.set(name, value);
  }
  if (response.ok) {
    const path = url.searchParams.get("path") ?? "";
    const media = /^(audio|video)\//.test(headers.get("content-type") ?? "");
    headers.set("content-disposition", media && url.searchParams.get("download") !== "1" ? "inline" : attachment(path.slice(path.lastIndexOf("/") + 1) || "file"));
  }
  headers.set("cache-control", "private, no-store");
  headers.set("content-security-policy", "sandbox");
  headers.set("x-content-type-options", "nosniff");
  headers.set("referrer-policy", "no-referrer");
  return new Response(response.body, { status: response.status, statusText: response.statusText, headers });
}

function preflight(): Response {
  return new Response(null, {
    status: 204,
    headers: {
      ...CORS_HEADERS,
      "access-control-allow-methods": "GET, HEAD, PUT",
      "access-control-allow-headers": "authorization, range, if-range, if-none-match, content-type",
      "access-control-max-age": "86400",
    },
  });
}

function neededScope(kind: string, method: string): RelayScope | null {
  if (kind === "session") return "session";
  if (method === "GET" || method === "HEAD") return "files:read";
  if (method === "PUT") return "files:write";
  return null;
}

async function peer(request: Request, env: Env, url: URL, spaceId: string, kind: string): Promise<Response> {
  if (kind === "files") {
    if (request.method === "OPTIONS") return preflight();
    const response = await peerRequest(request, env, url, spaceId, kind);
    return fileResponse(response, url);
  }
  return peerRequest(request, env, url, spaceId, kind);
}

/** A change to what a machine allows, made by its owner and passed on by the API. */
async function settings(request: Request, env: Env, machineId: string): Promise<Response> {
  if (request.method !== "POST") return json(405, { error: "Method not allowed" });
  const claims = await verifyRelayToken(bearer(request), env.RELAY_TOKEN_SECRET);
  if (claims?.kind !== "peer") return json(401, { error: "A valid relay token is required" });
  if (claims.mid !== machineId || claims.space !== "" || claims.path || claims.run || claims.scope.length !== 1 || claims.scope[0] !== "settings:write") {
    return json(403, { error: "The relay token does not allow settings:write" });
  }
  return tunnel(env, machineId).fetch(new Request("https://tunnel/settings", {
    method: "POST",
    body: request.body,
    headers: { [TUNNEL_HEADERS.role]: "http", [TUNNEL_HEADERS.space]: "", [TUNNEL_HEADERS.scope]: JSON.stringify(claims.scope) },
    signal: request.signal,
  }));
}

/** The folders a machine allows, or any with `folders:browse`, to pick one to serve; only a token for the machine itself reaches it. */
async function folders(request: Request, env: Env, url: URL, machineId: string): Promise<Response> {
  if (request.method !== "GET") return json(405, { error: "Method not allowed" });
  const claims = await verifyRelayToken(bearer(request), env.RELAY_TOKEN_SECRET);
  if (claims?.kind !== "peer") return json(401, { error: "A valid relay token is required" });
  if (claims.mid !== machineId || claims.space !== "") return json(403, { error: "The relay token is not for this machine" });
  if (!relayScopesAllow(claims.scope, "folders:read")) return json(403, { error: "The relay token does not allow folders:read" });
  const query = new URLSearchParams();
  const path = url.searchParams.get("path");
  if (path) query.set("path", path);
  return tunnel(env, machineId).fetch(new Request(`https://tunnel/folders${path ? `?${query}` : ""}`, {
    headers: { [TUNNEL_HEADERS.role]: "http", [TUNNEL_HEADERS.space]: "", [TUNNEL_HEADERS.scope]: JSON.stringify(claims.scope) },
    signal: request.signal,
  }));
}

/** A run's output, streamed from the machine to any page or CLI holding a token for that run. */
async function runOutput(request: Request, env: Env, url: URL, machineId: string, runId: string): Promise<Response> {
  if (request.method === "OPTIONS") {
    return new Response(null, {
      status: 204,
      headers: { ...RUN_OUTPUT_CORS, "access-control-allow-methods": "GET", "access-control-allow-headers": "authorization", "access-control-max-age": "86400" },
    });
  }
  if (request.method !== "GET") return json(405, { error: "Method not allowed" });
  const claims = await verifyRelayToken(bearer(request), env.RELAY_TOKEN_SECRET);
  if (claims?.kind !== "peer") return json(401, { error: "A valid relay token is required" });
  if (claims.mid !== machineId || claims.space !== "" || claims.run !== runId) return json(403, { error: "The relay token is not for this run" });
  if (!relayScopesAllow(claims.scope, "runs:read")) return json(403, { error: "The relay token does not allow runs:read" });
  const offset = url.searchParams.get("offset");
  const query = offset && /^\d{1,15}$/.test(offset) ? `?offset=${offset}` : "";
  const response = await tunnel(env, machineId).fetch(new Request(`https://tunnel/runs/${runId}/output${query}`, {
    headers: { [TUNNEL_HEADERS.role]: "http", [TUNNEL_HEADERS.space]: "", [TUNNEL_HEADERS.scope]: JSON.stringify(claims.scope) },
    signal: request.signal,
  }));
  const headers = new Headers(RUN_OUTPUT_CORS);
  for (const name of ["content-type", MACHINE_RUN_STATE_HEADER]) {
    const value = response.headers.get(name);
    if (value !== null) headers.set(name, value);
  }
  // Untransformed, so the edge streams the output rather than compressing it whole.
  headers.set("cache-control", "no-store, no-transform");
  headers.set("x-content-type-options", "nosniff");
  return new Response(response.body, { status: response.status, headers });
}

async function peerRequest(request: Request, env: Env, url: URL, spaceId: string, kind: string): Promise<Response> {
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
  query.delete("download");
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
    if (env.PREVIEW_HOST && url.host === env.PREVIEW_HOST) return spacePreview(request, env, url);
    if (url.hostname.endsWith(".localhost") || (env.RELAY_HOST && url.hostname.endsWith(`-${env.RELAY_HOST}`))) return portTunnel(request, env, url);
    const portsMatch = /^\/machines\/([0-9a-f-]{36})\/ports$/.exec(url.pathname);
    if (portsMatch) return ports(request, env, portsMatch[1] as string);
    if (url.pathname === "/healthz") return json(200, { ok: true, protocol: RELAY_PROTOCOL });
    if (url.pathname === "/machine") return machine(request, env);
    const match = SPACE_PATH.exec(url.pathname);
    if (match) return peer(request, env, url, match[1] as string, match[2] as string);
    const transferMatch = TRANSFER_PATH.exec(url.pathname);
    if (transferMatch) return transfer(request, env, url, transferMatch[1] as string);
    const settingsMatch = SETTINGS_PATH.exec(url.pathname);
    if (settingsMatch) return settings(request, env, settingsMatch[1] as string);
    const foldersMatch = FOLDERS_PATH.exec(url.pathname);
    if (foldersMatch) return folders(request, env, url, foldersMatch[1] as string);
    const displayMatch = DISPLAY_PATH.exec(url.pathname);
    if (displayMatch) return display(request, env, displayMatch[1] as string, displayMatch[2] as string);
    const liveMatch = DISPLAY_LIVE_PATH.exec(url.pathname);
    if (liveMatch) return liveDisplay(request, env, liveMatch[1] as string);
    const outputMatch = RUN_OUTPUT_PATH.exec(url.pathname);
    if (outputMatch) return runOutput(request, env, url, outputMatch[1] as string, outputMatch[2] as string);
    const controlMatch = CONTROL_PATH.exec(url.pathname);
    if (controlMatch) return control(request, env, controlMatch[1] as string, controlMatch[2] as string);
    return json(404, { error: "Not found" });
  },
} satisfies ExportedHandler<Env>;
