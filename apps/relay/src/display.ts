import { bearer, verifyRelayToken } from "./auth.js";
import type { Env } from "./index.js";
import { TUNNEL_HEADERS } from "./tunnel.js";

export const DISPLAY_PATH = /^\/machines\/([0-9a-f-]{36})\/display\/(snapshot|input)$/;
const cors = { "access-control-allow-origin": "*", "cache-control": "private, no-store, no-transform" };
const fail = (status: number, message: string) => Response.json({ message }, { status, headers: cors });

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
  if (claims.mid !== machineId || claims.space !== "" || claims.path || claims.run || claims.scope.length !== 1 || claims.scope[0] !== scope) {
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
