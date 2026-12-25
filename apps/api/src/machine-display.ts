import { signRelayToken } from "@cohub/sandbox-client";
import { findOwned, MachineRequestError, requireRelay } from "./machines.js";
import { getIceServers } from "./rtc/ice.js";

const SCOPES = { snapshot: ["display:read"], input: ["display:input"], live: ["display:read", "display:input"] } as const;

export async function machineDisplayTicket(userId: string, name: string, action: string) {
  if (!Object.hasOwn(SCOPES, action)) throw new MachineRequestError(400, "Expected snapshot, input or live");
  const machine = await findOwned(userId, name);
  if (!machine.connectionId) throw new MachineRequestError(409, `${name} is offline; start it with \`cohub machine up\``);
  const relay = requireRelay();
  const { token, expiresAt } = signRelayToken(relay.secret, {
    kind: "peer", sub: userId, mid: machine.id, space: "", scope: [...SCOPES[action as keyof typeof SCOPES]],
  }, 30);
  const url = new URL(`/machines/${machine.id}/display/${action}`, relay.url).href;
  const ticket = { machineId: machine.id, url, token, expiresAt: new Date(expiresAt).toISOString() };
  return action === "live" ? { ...ticket, iceServers: (await getIceServers(userId)).iceServers } : ticket;
}
