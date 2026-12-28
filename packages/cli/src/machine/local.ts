import { execFileSync, spawn, spawnSync } from "node:child_process";
import { closeSync, existsSync, openSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { hostname as osHostname, platform } from "node:os";
import { sep } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { resolveApiBaseUrl } from "@neta-art/cohub";
import { endpointConfigPath, writePrivateJson } from "../auth.js";
import { appendCliToPath } from "../runtime/cli-path.js";
import { startMachineHarnesses } from "./harnesses.js";

/**
 * What `cohub machine up` keeps on the machine; sandboxd reads it with `--machine --config`.
 * `roots` are the folders this computer's user allowed; sandboxd serves nothing outside them.
 */
export type MachineConfig = { apiUrl: string; machineId: string; name: string; credential: string; roots: string[]; ports?: number[] };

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
  return { ...config, roots: Array.isArray(config.roots) ? config.roots : [] } as MachineConfig;
}

export function writeMachineConfig(config: MachineConfig) {
  writePrivateJson(machineConfigPath(), config);
}

const within = (root: string, folder: string) => folder === root || folder.startsWith(root.endsWith(sep) ? root : `${root}${sep}`);

/** Whether `folder`, a real path, is inside one this computer's user allows. */
export function machineRootAllowed(config: MachineConfig, folder: string): boolean {
  const same = (path: string) => platform() === "win32" ? path.toLowerCase() : path;
  return config.roots.some((root) => within(same(root), same(folder)));
}

/** Lets this computer serve `folder` (a real path); returns the config as saved. */
export function allowMachineRoot(config: MachineConfig, folder: string): MachineConfig {
  if (config.roots.some((root) => within(root, folder))) return config;
  const next = { ...config, roots: [...config.roots, folder] };
  writeMachineConfig(next);
  return next;
}

/** Stops allowing exactly `folder`; false when it was not an allowed folder. */
export function disallowMachineRoot(config: MachineConfig, folder: string): boolean {
  const roots = config.roots.filter((root) => root !== folder);
  if (roots.length === config.roots.length) return false;
  writeMachineConfig({ ...config, roots });
  return true;
}

const displayGrantPath = () => `${machineConfigPath()}.display.json`;

/** Lets the machine's owner view and control this screen until `denyDisplay`. */
export function allowDisplay(machineId: string) {
  writePrivateJson(displayGrantPath(), { machineId, until: Number.MAX_SAFE_INTEGER });
}

export function displayAllowed(machineId: string): boolean {
  try {
    const grant = JSON.parse(readFileSync(displayGrantPath(), "utf8")) as { machineId?: unknown; until?: unknown };
    return grant.machineId === machineId && Number(grant.until) > Date.now();
  } catch {
    return false;
  }
}

/** The desktop's own permission to share its screen, where it asks for one. */
const screenPermissionPath = () => `${machineConfigPath()}.screen`;

/**
 * GNOME and KDE on Wayland ask whoever is at the computer before they share its screen. Asks that now, as the
 * owner opens the screen from elsewhere later; false when it was not allowed. Other desktops ask nothing here.
 */
export function askDesktopForScreen(sandboxd: string): boolean {
  if (platform() !== "linux") return true;
  const asked = spawnSync(sandboxd, ["--allow-screen", "--config", machineConfigPath()], { stdio: ["inherit", "inherit", "pipe"], encoding: "utf8" });
  // The CLI ships before the sandboxd it will pin; one that cannot ask shares no such desktop either.
  if (asked.stderr?.includes("flag provided but not defined")) return true;
  if (asked.stderr) process.stderr.write(asked.stderr);
  return asked.status === 0;
}

export function denyDisplay() {
  rmSync(screenPermissionPath(), { force: true });
  rmSync(displayGrantPath(), { force: true });
}

export function forgetLocalMachine() {
  denyDisplay();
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

export const machineAlive = (pid: number) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === "EPERM";
  }
};

/** The full command line of a process, or null when it can't be read. */
function processCommandLine(pid: number): string | null {
  try {
    return readFileSync(`/proc/${pid}/cmdline`, "utf8").replaceAll("\0", " ").trim() || null;
  } catch {
    // Not Linux; ask the OS.
  }
  try {
    const command = platform() === "win32"
      ? execFileSync("powershell", ["-NoProfile", "-Command", `(Get-CimInstance Win32_Process -Filter "ProcessId=${pid}").CommandLine`], { encoding: "utf8", windowsHide: true })
      : execFileSync("ps", ["-p", String(pid), "-o", "command="], { encoding: "utf8" });
    return command.trim() || null;
  } catch {
    return null;
  }
}

/**
 * Whether the process at `pid` is still the sandboxd `--machine` serving this endpoint, the one
 * that wrote the PID file: a reused pid, or another endpoint's sandboxd, is never signalled.
 */
function isMachineSandboxd(pid: number): boolean {
  const command = processCommandLine(pid);
  if (!command) return false;
  const [haystack, config] = platform() === "win32" ? [command.toLowerCase(), machineConfigPath().toLowerCase()] : [command, machineConfigPath()];
  return /sandboxd/i.test(haystack) && /(^|\s)--machine(\s|$)/.test(haystack) && haystack.includes(config);
}

/** The background sandboxd serving this machine, if one runs. */
export function runningMachinePid(): number | null {
  const path = pidPath();
  if (!existsSync(path)) return null;
  const pid = Number(readFileSync(path, "utf8").trim());
  if (Number.isSafeInteger(pid) && pid > 0 && machineAlive(pid) && isMachineSandboxd(pid)) return pid;
  rmSync(path, { force: true });
  return null;
}

/** Printed by sandboxd once the relay accepted this machine. */
const MACHINE_CONNECTED_LOG = "relay tunnel connected";
/** What an older sandboxd, one that cannot serve machines, prints for `--machine`. */
export const OUTDATED_SANDBOXD_LOG = /flag provided but not defined: -(machine|config)/;

/** A machine started without this terminal; `exitCode` is undefined while it runs. */
export type BackgroundMachine = { logOffset: number; exitCode: () => number | null | undefined };

export const machineLogSize = () => statSync(machineLogPath(), { throwIfNoEntry: false })?.size ?? 0;

/** Prepares an environment for a machine sandboxd process with this CLI on PATH. */
export function machineProcessEnv(base: NodeJS.ProcessEnv = process.env): NodeJS.ProcessEnv {
  const env = { ...base };
  appendCliToPath(env);
  return env;
}

export function startMachineInBackground(sandboxd: string): BackgroundMachine {
  const logOffset = machineLogSize();
  const log = openSync(machineLogPath(), "a", 0o600);
  try {
    const env = machineProcessEnv();
    const child = spawn(sandboxd, ["--machine", "--config", machineConfigPath()], { detached: true, env, stdio: ["ignore", log, log], windowsHide: true });
    if (!child.pid) throw new Error("sandboxd did not start");
    let code: number | null | undefined;
    child.once("exit", (exitCode) => { code = exitCode; });
    child.unref();
    writeFileSync(pidPath(), `${child.pid}\n`, { mode: 0o600 });
    startMachineHarnesses(child.pid, env);
    return { logOffset, exitCode: () => code };
  } finally {
    closeSync(log);
  }
}

/** Waits until a background sandboxd connects or exits, reading what it logged since it started. */
export async function waitForBackgroundMachine(machine: BackgroundMachine, timeoutMs = 20_000): Promise<{ state: "connected" | "connecting" | "exited"; code: number | null; log: string[] }> {
  const read = () => existsSync(machineLogPath()) ? readFileSync(machineLogPath()).subarray(machine.logOffset).toString("utf8").split("\n").filter(Boolean) : [];
  for (let waited = 0; ; waited += 200) {
    const code = machine.exitCode();
    const log = read();
    if (log.some((line) => line.includes(MACHINE_CONNECTED_LOG))) return { state: "connected", code: null, log };
    if (code !== undefined) return { state: "exited", code, log };
    if (waited >= timeoutMs) return { state: "connecting", code: null, log };
    await delay(200);
  }
}

export async function stopMachine(pid: number): Promise<boolean> {
  if (!isMachineSandboxd(pid)) {
    rmSync(pidPath(), { force: true });
    return false;
  }
  try {
    process.kill(pid, "SIGTERM");
  } catch {
    rmSync(pidPath(), { force: true });
    return false;
  }
  for (let waited = 0; waited < 10_000 && machineAlive(pid); waited += 100) await delay(100);
  if (machineAlive(pid)) process.kill(pid, "SIGKILL");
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
