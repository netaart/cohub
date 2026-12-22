import type { MachinePort } from "@cohub/protocol";
import { signRelayToken } from "@cohub/sandbox-client";
import { relayPortPreview } from "./machine-preview.js";
import { findOwned, MachineRequestError, requireRelay } from "./machines.js";

export async function machinePorts(userId: string, name: string): Promise<{ ports: MachinePort[] }> {
  const relay = requireRelay();
  const machine = await findOwned(userId, name);
  if (!machine.connectionId) throw new MachineRequestError(409, `${name} is offline`);
  const { token } = signRelayToken(relay.secret, {
    kind: "peer", sub: userId, mid: machine.id, space: "", scope: ["ports:read"],
  }, 60);
  const response = await fetch(new URL(`/machines/${machine.id}/ports`, relay.url), {
    headers: { authorization: `Bearer ${token}` }, signal: AbortSignal.timeout(10_000), redirect: "error",
  }).catch(() => null);
  if (!response?.ok) throw new MachineRequestError(503, `Cannot list ports on ${name}. Check that it is online and up to date`);
  const allowed: unknown = await response.json().catch(() => null);
  if (!Array.isArray(allowed) || !allowed.every((port) => Number.isInteger(port) && port >= 1 && port <= 65535)) {
    throw new MachineRequestError(502, "Invalid port list from machine");
  }
  return { ports: allowed.map((port: number) => {
    const preview = relayPortPreview(relay, userId, machine.id, port);
    const url = new URL(preview.origin);
    url.searchParams.set("__cohub_preview", preview.token);
    return { port, url: url.href, expiresIn: preview.expiresIn };
  }) };
}
