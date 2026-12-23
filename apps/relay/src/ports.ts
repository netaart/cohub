import { DurableObject } from "cloudflare:workers";
import type { RelayScope } from "@cohub/protocol/relay";
import { bearer, signingKey, verifyRelayToken } from "./auth.js";
import type { Env } from "./index.js";
import { TUNNEL_HEADERS } from "./tunnel.js";

type PortTarget = { mid: string; port: number };

/** One public address and the machine's port it leads to, for good: an address never moves to another port. */
export class PortAddress extends DurableObject<Env> {
  async claim(target: PortTarget): Promise<boolean> {
    const held = await this.target();
    if (!held) await this.ctx.storage.put("target", target);
    return !held || held.mid === target.mid && held.port === target.port;
  }

  target() {
    return this.ctx.storage.get<PortTarget>("target");
  }
}

const LABEL_CHARACTERS = "abcdefghijklmnopqrstuvwxyz0123456789";
/** The address is all that guards a port, so it must be too long to find by trying. */
const LABEL_LENGTH = 10;
const LABEL = new RegExp(`^[a-z0-9]{${LABEL_LENGTH}}$`);

/** The same for a machine's port each time, so an app keeps its sign-in and settings. */
async function addressLabel(env: Env, mid: string, port: number): Promise<string> {
  const key = await crypto.subtle.importKey("raw", signingKey(env.RELAY_TOKEN_SECRET ?? ""), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  for (let attempt = 0; ; attempt += 1) {
    const digest = new Uint8Array(await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(`port:${mid}:${port}:${attempt}`)));
    const label = Array.from(digest.subarray(0, LABEL_LENGTH), (byte) => LABEL_CHARACTERS[byte % LABEL_CHARACTERS.length]).join("");
    if (await env.PORT_ADDRESS.get(env.PORT_ADDRESS.idFromName(label)).claim({ mid, port })) return label;
  }
}

const targets = new Map<string, PortTarget>();

async function addressTarget(env: Env, hostname: string): Promise<PortTarget | undefined> {
  const label = hostname.slice(0, LABEL_LENGTH);
  if (!LABEL.test(label) || ![".localhost", `-${env.RELAY_HOST}`].includes(hostname.slice(LABEL_LENGTH))) return undefined;
  const target = targets.get(label) ?? await env.PORT_ADDRESS.get(env.PORT_ADDRESS.idFromName(label)).target();
  if (target) targets.set(label, target);
  return target;
}

const SCOPE = JSON.stringify(["ports:public"] satisfies RelayScope[]);

function toMachine(env: Env, mid: string, path: string, headers: Headers, init: RequestInit) {
  headers.set(TUNNEL_HEADERS.scope, SCOPE);
  headers.set(TUNNEL_HEADERS.space, "");
  return env.MACHINE.get(env.MACHINE.idFromName(mid)).fetch(new Request(`https://tunnel${path}`, { ...init, headers, redirect: "manual" }));
}

/** The ports a machine opens and the label of each one's address, for its owner. */
export async function ports(request: Request, env: Env, mid: string) {
  if (request.method !== "GET") return new Response(null, { status: 405 });
  const claims = await verifyRelayToken(bearer(request), env.RELAY_TOKEN_SECRET);
  if (claims?.kind !== "peer" || claims.mid !== mid || claims.space !== "" || !claims.scope.includes("ports:public")) {
    return new Response(null, { status: 401 });
  }
  const response = await toMachine(env, mid, "/ports", new Headers({ [TUNNEL_HEADERS.role]: "http" }), { signal: request.signal });
  if (!response.ok) return response;
  const open: unknown = await response.json().catch(() => null);
  if (!Array.isArray(open) || !open.every((port) => Number.isInteger(port) && port > 0 && port <= 65535)) return new Response(null, { status: 502 });
  return Response.json(await Promise.all(open.map(async (port: number) => ({ port, label: await addressLabel(env, mid, port) }))), { headers: { "cache-control": "no-store" } });
}

const HOP_BY_HOP = ["connection", "keep-alive", "proxy-authenticate", "proxy-authorization", "proxy-connection", "te", "trailer", "transfer-encoding", "upgrade"];
/** What the visitor's request says about its way here, which anyone could otherwise make up. */
const EDGE_HEADERS = /^(host|forwarded|x-real-ip|true-client-ip|cdn-loop|(x-forwarded|cf|x-cohub)-.*)$/;
/** `clear-site-data` and `alt-svc` reach beyond this port's origin. */
const DROPPED_RESPONSE = [...HOP_BY_HOP, "alt-svc", "clear-site-data", "set-cookie"];

function portRequestHeaders(request: Request, url: URL) {
  const headers = new Headers();
  for (const [name, value] of request.headers) {
    if (!HOP_BY_HOP.includes(name) && !EDGE_HEADERS.test(name)) headers.set(name, value);
  }
  const client = request.headers.get("cf-connecting-ip");
  if (client) headers.set("x-forwarded-for", client);
  headers.set("x-forwarded-host", url.host);
  headers.set("x-forwarded-proto", url.protocol.slice(0, -1));
  return headers;
}

/** One port of a machine on its own public origin: a plain reverse proxy, WebSockets included. The machine decides whether it is open. */
export async function portTunnel(request: Request, env: Env, url: URL) {
  const target = await addressTarget(env, url.hostname);
  if (!target) return new Response("Nothing is open at this address", { status: 404 });
  const socket = request.headers.get("upgrade")?.toLowerCase() === "websocket";
  const headers = portRequestHeaders(request, url);
  headers.set(TUNNEL_HEADERS.role, socket ? "socket" : "http");
  if (socket) headers.set("upgrade", "websocket");
  const response = await toMachine(env, target.mid, `/ports/${target.port}${url.pathname}${url.search}`, headers, {
    method: request.method, signal: request.signal,
    body: request.method === "GET" || request.method === "HEAD" ? null : request.body,
  });
  if (response.status === 101) return response;
  const outgoing = new Headers();
  for (const [name, value] of response.headers) {
    if (!DROPPED_RESPONSE.includes(name)) outgoing.append(name, value);
  }
  for (const cookie of response.headers.getSetCookie()) {
    // Without its Domain, a cookie stays on this port's origin instead of reaching every other one beside it.
    outgoing.append("set-cookie", cookie.split(";").filter((part) => !/^\s*domain\s*=/i.test(part)).join(";"));
  }
  return new Response(response.body, { status: response.status, statusText: response.statusText, headers: outgoing });
}
