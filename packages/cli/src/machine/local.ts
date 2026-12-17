import { execFileSync, spawn } from "node:child_process";
import { closeSync, existsSync, openSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { hostname as osHostname, platform } from "node:os";
import { setTimeout as delay } from "node:timers/promises";
import { resolveApiBaseUrl } from "@neta-art/cohub";
import { endpointConfigPath, writePrivateJson } from "../auth.js";

/** What `cohub machine up` keeps on the machine; sandboxd reads it with `--machine --config`. */
export type MachineConfig = { apiUrl: string; machineId: string; name: string; credential: string };

export const machineConfigPath = () => endpointConfigPath("machine");
const pidPath = () => endpointConfigPath("machine", "pid");
export const machineLogPath = () => endpointConfigPath("machine", "log");

export function readMachineConfig(): MachineConfig | null {
  const path = machineConfigPath();
  if (!existsSync(path)) return null;
  const config = JSON.parse(readFileSync(path, "utf8")) as Partial<MachineConfig>;
  if (!config.apiUrl || !config.machineId || !config.name || !config.credential?.startsWith("chm_")) {
    throw new Error(`Machine config is invalid: ${path}. Remove it and pair again`);
  }
  return config as MachineConfig;
}

export function writeMachineConfig(config: MachineConfig) {
  writePrivateJson(machineConfigPath(), config);
}

export function forgetLocalMachine() {
  rmSync(machineConfigPath(), { force: true });
  rmSync(pidPath(), { force: true });
}

export const currentApiUrl = () => resolveApiBaseUrl();

/** The name people know this computer by: its macOS local name, else its hostname. */
export function detectHostname(): string {
  if (platform() === "darwin") {
    try {
      const name = execFileSync("scutil", ["--get", "LocalHostName"], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim();
      if (name) return name;
    } catch {
      // Fall back to the kernel hostname.
    }
  }
  const name = osHostname();
  // A container's hostname is its id, which says nothing about the machine.
  return /^[0-9a-f]{12,64}$/.test(name) ? "container" : name;
}

const alive = (pid: number) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === "EPERM";
  }
};

/** The background sandboxd serving this machine, if one runs. */
export function runningMachinePid(): number | null {
  const path = pidPath();
  if (!existsSync(path)) return null;
  const pid = Number(readFileSync(path, "utf8").trim());
  if (Number.isSafeInteger(pid) && pid > 0 && alive(pid)) return pid;
  rmSync(path, { force: true });
  return null;
}

export function startMachineInBackground(sandboxd: string): number {
  const log = openSync(machineLogPath(), "a", 0o600);
  try {
    const child = spawn(sandboxd, ["--machine", "--config", machineConfigPath()], { detached: true, stdio: ["ignore", log, log], windowsHide: true });
    if (!child.pid) throw new Error("sandboxd did not start");
    child.unref();
    writeFileSync(pidPath(), `${child.pid}\n`, { mode: 0o600 });
    return child.pid;
  } finally {
    closeSync(log);
  }
}

export async function stopMachine(pid: number): Promise<boolean> {
  try {
    process.kill(pid, "SIGTERM");
  } catch {
    rmSync(pidPath(), { force: true });
    return false;
  }
  for (let waited = 0; waited < 10_000 && alive(pid); waited += 100) await delay(100);
  if (alive(pid)) process.kill(pid, "SIGKILL");
  rmSync(pidPath(), { force: true });
  return true;
}

type LogLine = { level?: string; msg?: string; spaceId?: string; root?: string; error?: string };

/** One sandboxd log line as a person reads it. */
export function formatMachineLog(line: string): string | null {
  let entry: LogLine;
  try {
    entry = JSON.parse(line) as LogLine;
  } catch {
    return line.trim() || null;
  }
  if (!entry.msg || entry.level === "DEBUG") return null;
  const detail = [entry.root, entry.spaceId && !entry.root ? entry.spaceId : null, entry.error].filter(Boolean).join(" · ");
  return `${entry.msg}${detail ? `  ${detail}` : ""}`;
}
