import { bearer, verifyRelayToken } from "./auth.js";
import type { Env } from "./index.js";
import { DISPLAY_LIVE_PROTOCOL, DISPLAY_LIVE_TOKEN, type RelayPeerClaims, type RelayScope } from "@cohub/protocol/relay";
import { TUNNEL_HEADERS } from "./tunnel.js";

export const DISPLAY_PATH = /^\/machines\/([0-9a-f-]{36})\/display\/(snapshot|input)$/;
export const DISPLAY_LIVE_PATH = /^\/machines\/([0-9a-f-]{36})\/display\/live$/;
const cors = { "access-control-allow-origin": "*", "cache-control": "private, no-store, no-transform" };
const fail = (status: number, message: string) => Response.json({ message }, { status, headers: cors });

const LIVE_SCOPES: RelayScope[] = ["display:read", "display:input"];

/** Whether a ticket is for this machine's screen and exactly these scopes. */
const allows = (claims: RelayPeerClaims, machineId: string, scopes: RelayScope[]) =>
  claims.mid === machineId && claims.space === "" && !claims.path && !claims.run
  && claims.scope.length === scopes.length && scopes.every((scope) => claims.scope.includes(scope));

export async function display(request: Request, env: Env, machineId: string, action: string): Promise<Response> {
  const read = action === "snapshot";
  const method = read ? "GET" : "POST";
  if (request.method === "OPTIONS") return new Response(null, { status: 204, headers: {
    ...cors, "access-control-allow-methods": method, "access-control-allow-headers": "authorization, content-type",
  } });
  if (request.method !== method) return fail(405, "Method not allowed");
  const claims = await verifyRelayToken(bearer(request), env.RELAY_TOKEN_SECRET);
  if (claims?.kind !== "peer") return fail(401, "A valid relay token is required");
  const scope = read ? "display:read" : "display:input";
  if (!allows(claims, machineId, [scope])) {
    return fail(403, "The relay token does not allow this display operation");
  }
  const tunnel = env.MACHINE.get(env.MACHINE.idFromName(machineId));
  const response = await tunnel.fetch(new Request(`https://tunnel/display/${action}`, {
    method, body: request.body, signal: request.signal,
    headers: { [TUNNEL_HEADERS.role]: "http", [TUNNEL_HEADERS.space]: "", [TUNNEL_HEADERS.scope]: JSON.stringify([scope]) },
  }));
  return new Response(response.body, { status: response.status, headers: {
    ...cors, "content-type": read && response.ok ? "image/jpeg" : "text/plain; charset=utf-8",
    "x-content-type-options": "nosniff", "content-security-policy": "sandbox",
  } });
}

/**
 * A viewer's WebSocket to the machine's screen. Browsers cannot send an Authorization header with one, so
 * the token is one of the offered subprotocols, which unlike a URL stays out of logs and is not passed on.
 */
export async function liveDisplay(request: Request, env: Env, machineId: string): Promise<Response> {
  if (request.headers.get("upgrade")?.toLowerCase() !== "websocket") return fail(426, "Expected a WebSocket");
  const offered = request.headers.get("sec-websocket-protocol")?.split(",").map((value) => value.trim()) ?? [];
  const token = offered.find((value) => value.startsWith(DISPLAY_LIVE_TOKEN))?.slice(DISPLAY_LIVE_TOKEN.length) ?? null;
  const claims = await verifyRelayToken(token, env.RELAY_TOKEN_SECRET);
  if (claims?.kind !== "peer") return fail(401, "A valid relay token is required");
  if (!allows(claims, machineId, LIVE_SCOPES)) {
    return fail(403, "The relay token does not allow a live view");
  }
  const response = await env.MACHINE.get(env.MACHINE.idFromName(machineId)).fetch(new Request(`https://tunnel/display/live?user=${encodeURIComponent(claims.sub)}`, {
    signal: request.signal,
    headers: { upgrade: "websocket", [TUNNEL_HEADERS.role]: "socket", [TUNNEL_HEADERS.space]: "", [TUNNEL_HEADERS.scope]: JSON.stringify(LIVE_SCOPES) },
  }));
  // Only a machine from before live screens refuses one; a browser cannot read the status, so it is told in a message.
  if (response.status !== 502) return response;
  const { 0: client, 1: server } = new WebSocketPair();
  server.accept();
  server.send(JSON.stringify({ type: "closed", reason: "outdated" }));
  server.close(1000);
  return new Response(null, { status: 101, webSocket: client, headers: { "sec-websocket-protocol": DISPLAY_LIVE_PROTOCOL } });
}
