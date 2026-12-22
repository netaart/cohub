import { createHmac, randomBytes } from "node:crypto";
import { isIP } from "node:net";
import { relaySessionUrl, signRelayToken, type RelayConfig } from "./relay.js";

export type SandboxConnectionOptions = {
  wsUrl: string;
  headers: Record<string, string>;
  /** What the connection reaches; a different binding means the Space moved and the connection is replaced. */
  binding?: string;
};

/** The binding a machine-backed connection reaches; a changed binding replaces the connection. */
export function machineSandboxBinding(sandbox: {
  machineId?: string | null;
  machineRoot?: string | null;
  machineBinding?: string | null;
}): string {
  return `machine:${sandbox.machineId ?? ""}:${sandbox.machineBinding ?? sandbox.machineRoot ?? ""}`;
}

export class SandboxConnectionConfigError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "SandboxConnectionConfigError";
  }
}

export function createSandboxRpcNonce(): string {
  return randomBytes(32).toString("base64url");
}

export function createSandboxRpcToken(signingKey: string, spaceId: string, nonce: string): string {
  if (!signingKey || !spaceId || !/^[A-Za-z0-9_-]{43}$/.test(nonce)) {
    throw new SandboxConnectionConfigError("Sandbox RPC credentials are missing; recreate the sandbox.");
  }
  return createHmac("sha256", signingKey)
    .update(JSON.stringify(["sandbox-rpc-v1", spaceId, nonce]))
    .digest("base64url");
}

export function sandboxWsEndpoint(podIp: string): string {
  const family = isIP(podIp);
  if (!family) throw new SandboxConnectionConfigError("Sandbox Pod IP is invalid.");
  return `ws://${family === 6 ? `[${podIp}]` : podIp}:8788/sandbox`;
}

const RELAY_SESSION_TOKEN_TTL_SECONDS = 5 * 60;

export function resolveSandboxConnectionOptions(input: {
  spaceId: string;
  sandbox: {
    provider?: string | null;
    meta?: unknown;
    machineId?: string | null;
    machineRoot?: string | null;
    machineBinding?: string | null;
    status?: string | null;
  } | null;
  signingKey: string;
  workerSecret?: string;
  relay?: RelayConfig;
}): SandboxConnectionOptions {
  const machineId = input.sandbox?.machineId;
  if (machineId) {
    // The relay address comes from config, never from the row: the token below opens a full session.
    if (input.sandbox?.provider !== "local" || !input.relay?.url || !input.relay.secret) {
      throw new SandboxConnectionConfigError("Machine relay is not configured.");
    }
    if (input.sandbox.status !== "ready") throw new SandboxConnectionConfigError("Machine is offline.");
    const { token } = signRelayToken(input.relay.secret, {
      kind: "peer", sub: "cohub", mid: machineId, space: input.spaceId, scope: ["session"],
    }, RELAY_SESSION_TOKEN_TTL_SECONDS);
    return {
      wsUrl: relaySessionUrl(input.relay.url, input.spaceId),
      headers: { authorization: `Bearer ${token}` },
      binding: machineSandboxBinding(input.sandbox),
    };
  }
  const meta = input.sandbox?.meta as Record<string, unknown> | null | undefined;
  const podIp = typeof meta?.podIp === "string" ? meta.podIp.trim() : "";
  const explicitEndpoint = typeof meta?.wsEndpoint === "string" ? meta.wsEndpoint.trim() : "";
  const wsEndpoint = explicitEndpoint || (input.sandbox?.provider === "cloud" && podIp ? sandboxWsEndpoint(podIp) : "");
  if (!wsEndpoint) throw new SandboxConnectionConfigError("Sandbox is not ready for requests yet: missing endpoint.");
  let url: URL;
  try {
    url = new URL(wsEndpoint);
  } catch {
    throw new SandboxConnectionConfigError("Sandbox WebSocket endpoint is invalid.");
  }
  if ((url.protocol !== "ws:" && url.protocol !== "wss:") || url.username || url.password || url.search || url.hash) {
    throw new SandboxConnectionConfigError("Sandbox WebSocket endpoint is invalid.");
  }

  if (input.sandbox?.provider === "local") {
    if (url.pathname !== `/internal/sandbox-relay/${input.spaceId}` || !input.workerSecret) {
      throw new SandboxConnectionConfigError("Local sandbox relay credentials or endpoint are invalid.");
    }
    return { wsUrl: url.toString(), headers: { "x-worker-secret": input.workerSecret } };
  }
  if (input.sandbox?.provider !== "cloud") throw new SandboxConnectionConfigError("Sandbox provider is unsupported.");

  if (url.toString() !== sandboxWsEndpoint(podIp)) throw new SandboxConnectionConfigError("Sandbox endpoint does not match its Pod IP.");
  if (meta?.rpcTokenNonce == null) return { wsUrl: url.toString(), headers: {} };
  const nonce = typeof meta.rpcTokenNonce === "string" ? meta.rpcTokenNonce : "";
  const token = createSandboxRpcToken(input.signingKey, input.spaceId, nonce);
  return { wsUrl: url.toString(), headers: { authorization: `Bearer ${token}` } };
}
