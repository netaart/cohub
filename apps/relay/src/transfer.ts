import { bearer, verifyRelayToken } from "./auth.js";
import type { Env } from "./index.js";
import { TUNNEL_HEADERS } from "./tunnel.js";

export const TRANSFER_PATH = /^\/machines\/([0-9a-f-]{36})\/transfer$/;
const SIZE = "x-transfer-size";
const cors = { "access-control-allow-origin": "*", "access-control-expose-headers": SIZE };
const fail = (status: number, message: string) => Response.json({ message }, { status, headers: cors });

export async function transfer(request: Request, env: Env, url: URL, machineId: string): Promise<Response> {
  const { method } = request;
  if (method === "OPTIONS") return new Response(null, { status: 204, headers: {
    ...cors, "access-control-allow-methods": "GET, PUT", "access-control-allow-headers": `authorization, content-type, ${SIZE}`,
  } });
  if (method !== "GET" && method !== "PUT") return fail(405, "Method not allowed");
  const claims = await verifyRelayToken(bearer(request), env.RELAY_TOKEN_SECRET);
  if (claims?.kind !== "peer") return fail(401, "A valid relay token is required");
  const scope = method === "GET" ? "transfer:read" : "transfer:write";
  if (claims.mid !== machineId || claims.space !== "" || !claims.path || claims.scope.length !== 1 || claims.scope[0] !== scope || url.search) {
    return fail(403, "The relay token does not allow this transfer");
  }
  // HTTP headers are byte strings. Keep the signed path (including non-ASCII names) out of the URL.
  const pin = JSON.stringify({ path: claims.path }).replace(/[^\x20-\x7e]/g, (c) => `\\u${c.charCodeAt(0).toString(16).padStart(4, "0")}`);
  const headers = new Headers({
    [TUNNEL_HEADERS.role]: "http", [TUNNEL_HEADERS.space]: "", [TUNNEL_HEADERS.scope]: JSON.stringify([scope]), [TUNNEL_HEADERS.pin]: pin,
  });
  if (method === "PUT") {
    const size = request.headers.get(SIZE) ?? request.headers.get("content-length");
    if (!size || !/^\d{1,15}$/.test(size)) return fail(411, "An upload size is required");
    headers.set(SIZE, size);
  }
  const tunnel = env.MACHINE.get(env.MACHINE.idFromName(machineId));
  const response = await tunnel.fetch(new Request("https://tunnel/transfer", { method, headers, body: request.body, signal: request.signal }));
  const out = new Headers({
    ...cors, "cache-control": "private, no-store, no-transform", "content-security-policy": "sandbox", "x-content-type-options": "nosniff",
    "content-type": response.ok ? "application/octet-stream" : "application/json",
  });
  if (response.ok && method === "GET") {
    out.set("content-disposition", "attachment");
    out.set(SIZE, response.headers.get(SIZE) ?? "");
  }
  return new Response(response.body, { status: response.status, headers: out });
}
