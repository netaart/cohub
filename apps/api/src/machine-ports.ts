import type { MachinePort } from "@cohub/protocol";
import { signRelayToken } from "@cohub/sandbox-client";
import { updateNeeded } from "./machine-settings.js";
import { findOwned, MachineRequestError, requireRelay } from "./machines.js";

/**
 * Each port of a machine has its own public origin: apps expect to own the root path and must not share storage.
 * `k3f9a2m7qx-relay.example.org` sits beside the relay, so `*.example.org` DNS and TLS cover it.
 */
export function portUrl(relayUrl: string, label: string): string {
  const url = new URL(relayUrl);
  const local = ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname);
  const hostname = `${label}${local ? ".localhost" : `-${url.hostname}`}`;
  url.hostname = hostname;
  if (url.hostname !== hostname) throw new Error("RELAY_URL needs a DNS hostname");
  return `${url.origin}/`;
}

export async function machinePorts(userId: string, name: string): Promise<{ ports: MachinePort[] }> {
  const relay = requireRelay();
  const machine = await findOwned(userId, name);
  if (!machine.connectionId) throw new MachineRequestError(409, `${name} is offline`);
  const { token } = signRelayToken(relay.secret, {
    kind: "peer", sub: userId, mid: machine.id, space: "", scope: ["ports:public"],
  }, 60);
  const response = await fetch(new URL(`/machines/${machine.id}/ports`, relay.url), {
    headers: { authorization: `Bearer ${token}` }, signal: AbortSignal.timeout(10_000), redirect: "error",
  }).catch(() => null);
  // An older sandboxd opened its ports only to their owner, so it refuses to list them as public.
  if (response?.status === 403) throw updateNeeded(name);
  if (!response?.ok) throw new MachineRequestError(503, `Cannot list ports on ${name}. Check that it is online`);
  const open = await response.json() as { port: number; label: string }[];
  return { ports: open.map(({ port, label }) => ({ port, url: portUrl(relay.url, label), expiresIn: null })) };
}
