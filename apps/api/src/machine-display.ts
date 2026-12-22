import { signRelayToken } from "@cohub/sandbox-client";
import { findOwned, MachineRequestError, requireRelay } from "./machines.js";

export async function machineDisplayTicket(userId: string, name: string, action: string) {
  if (action !== "snapshot" && action !== "input") throw new MachineRequestError(400, "Expected snapshot or input");
  const machine = await findOwned(userId, name);
  if (!machine.connectionId) throw new MachineRequestError(409, `${name} is offline; start it with \`cohub machine up\``);
  const relay = requireRelay();
  const { token, expiresAt } = signRelayToken(relay.secret, {
    kind: "peer", sub: userId, mid: machine.id, space: "", scope: [action === "snapshot" ? "display:read" : "display:input"],
  }, 30);
  const url = new URL(`/machines/${machine.id}/display/${action}`, relay.url).href;
  return { machineId: machine.id, url, token, expiresAt: new Date(expiresAt).toISOString() };
}
