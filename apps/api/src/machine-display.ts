import type { RelayScope } from "@cohub/protocol/relay";
import { signRelayToken } from "@cohub/sandbox-client";
import { findOwned, MachineRequestError, requireRelay } from "./machines.js";
import { getIceServers } from "./rtc/ice.js";

const SCOPES = new Map<string, RelayScope[]>([["snapshot", ["display:read"]], ["input", ["display:input"]], ["live", ["display:read", "display:input"]]]);

export async function machineDisplayTicket(userId: string, name: string, action: string) {
  const scope = SCOPES.get(action);
  if (!scope) throw new MachineRequestError(400, "Expected snapshot, input or live");
  const machine = await findOwned(userId, name);
  if (!machine.connectionId) throw new MachineRequestError(409, `${name} is offline; start it with \`cohub machine up\``);
  const relay = requireRelay();
  const { token, expiresAt } = signRelayToken(relay.secret, {
    kind: "peer", sub: userId, mid: machine.id, space: "", scope,
  }, 30);
  const url = new URL(`/machines/${machine.id}/display/${action}`, relay.url).href;
  const ticket = { machineId: machine.id, url, token, expiresAt: new Date(expiresAt).toISOString() };
  return action === "live" ? { ...ticket, iceServers: (await getIceServers(userId)).iceServers } : ticket;
}
