import { signRelayToken } from "@cohub/sandbox-client";
import { findMachine, findOwned, machineRoot, type MachineRow, MachineRequestError, requireRelay } from "./machines.js";

const SETTINGS_TIMEOUT_MS = 10_000;

type SettingsChange = { allowFolder: string } | { allowPort: number } | { disallowPort: number };
type Settings = { ports: number[]; folder?: string };

/**
 * Changes what a machine allows, kept in the machine's own config. Only for its owner, whose commands
 * could change that file anyway; callers check the ownership. Null when its sandboxd is too old to be asked.
 */
async function changeSettings(userId: string, machine: MachineRow, change: SettingsChange): Promise<Settings | null> {
  const relay = requireRelay();
  const { token } = signRelayToken(relay.secret, { kind: "peer", sub: userId, mid: machine.id, space: "", scope: ["settings:write"] }, 60);
  const response = await fetch(new URL(`/machines/${machine.id}/settings`, relay.url), {
    method: "POST",
    headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
    body: JSON.stringify(change),
    signal: AbortSignal.timeout(SETTINGS_TIMEOUT_MS),
    redirect: "error",
  }).catch(() => null);
  if (response?.status === 404) return null;
  const body = await response?.json().catch(() => null) as (Settings & { message?: string }) | null;
  if (response?.ok && body) return body;
  if (response?.status === 422 && body?.message) throw new MachineRequestError(409, body.message);
  throw new MachineRequestError(503, `Could not reach ${machine.name}; try again`);
}

export const updateNeeded = (name: string) =>
  new MachineRequestError(409, `Update Cohub on ${name}: run \`npm install -g @neta-art/cohub-cli@latest\` there, then \`cohub machine down\` and \`cohub machine up\``);

async function changeOwned(userId: string, name: string, change: SettingsChange): Promise<Settings> {
  const machine = await findOwned(userId, name);
  if (!machine.connectionId) throw new MachineRequestError(409, `${name} is offline; start it with \`cohub machine up\``);
  const settings = await changeSettings(userId, machine, change);
  if (!settings) throw updateNeeded(name);
  return settings;
}

export async function setMachinePort(userId: string, name: string, rawPort: string, allow: boolean): Promise<void> {
  const port = /^\d{1,5}$/.test(rawPort) ? Number(rawPort) : 0;
  if (port < 1 || port > 65535) throw new MachineRequestError(400, "Expected a port between 1 and 65535");
  await changeOwned(userId, name, allow ? { allowPort: port } : { disallowPort: port });
}

export async function allowMachineFolder(userId: string, name: string, rawPath: unknown): Promise<{ path: string }> {
  const machine = await findOwned(userId, name);
  const inHome = typeof rawPath === "string" && /^~(?:[\\/]|$)/.test(rawPath) && rawPath.length <= 4096;
  const path = inHome ? rawPath : machineRoot(rawPath, machine.os);
  const { folder } = await changeOwned(userId, name, { allowFolder: path });
  return { path: folder ?? path };
}

/**
 * The folder to serve a Space from. The machine's owner allows a folder by picking it; anyone else needs it
 * allowed already, which the machine checks. An offline or older machine checks it when it next serves.
 */
export async function servableRoot(userId: string, name: string, rawRoot: unknown): Promise<string> {
  const { machine, owned } = await findMachine(userId, name);
  const root = machineRoot(rawRoot, machine.os);
  if (!owned || !machine.connectionId) return root;
  const settings = await changeSettings(userId, machine, { allowFolder: root });
  return settings?.folder ? machineRoot(settings.folder, machine.os) : root;
}
