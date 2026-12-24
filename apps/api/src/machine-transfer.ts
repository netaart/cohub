import type { MachineTransferTicket } from "@cohub/protocol";
import { signRelayToken } from "@cohub/sandbox-client";
import { findMachine, isWindowsMachine, MachineRequestError, requireRelay } from "./machines.js";

export async function machineTransferTicket(userId: string, name: string, input: unknown): Promise<MachineTransferTicket> {
  const { method, path, machineId } = (input ?? {}) as { method?: unknown; path?: unknown; machineId?: unknown };
  if (method !== "GET" && method !== "PUT") throw new MachineRequestError(400, "method must be GET or PUT");
  if (typeof path !== "string" || !path || Buffer.byteLength(path) > 4096 || /[\0\r\n]|[\\/]$/.test(path) || path.split(/[\\/]/).some((part) => part === "." || part === "..")) {
    throw new MachineRequestError(400, "Give a file path without . or .. components");
  }
  const { machine } = await findMachine(userId, name);
  if (machineId !== undefined && machine.id !== machineId) throw new MachineRequestError(409, "Machine changed; select it again");
  const absolute = isWindowsMachine(machine.os) ? /^[a-z]:[\\/]/i.test(path) : path.startsWith("/");
  if (!absolute && !path.startsWith("~/")) throw new MachineRequestError(400, "Give an absolute file path or ~/path on the machine");
  if (!machine.connectionId) throw new MachineRequestError(409, `${name} is offline; start it with \`cohub machine up\``);
  const relay = requireRelay();
  const { token, expiresAt } = signRelayToken(relay.secret, {
    kind: "peer", sub: userId, mid: machine.id, space: "", path, scope: [method === "GET" ? "transfer:read" : "transfer:write"],
  }, 60);
  return { url: new URL(`/machines/${machine.id}/transfer`, relay.url).href, token, expiresAt: new Date(expiresAt).toISOString() };
}
