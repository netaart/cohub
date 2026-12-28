import { spawn, type ChildProcess } from "node:child_process";
import { createHash } from "node:crypto";
import { closeSync, constants, openSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { uptime } from "node:os";
import { basename, dirname, join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { endpointConfigPath } from "../auth.js";
import { ensureSandboxdBinary, isDownloadedSandboxd } from "../commands/sandboxd-binary.js";
import { loginShellEnv } from "../host/login-env.js";
import { packagePath } from "../package-paths.js";
import { startMachineHarnesses } from "./harnesses.js";
import { currentApiUrl, machineConfigPath, machineLogPath, machineProcessEnv, readMachineConfig, runningMachinePid } from "./local.js";
import { readService, serviceDefinition, serviceTarget } from "./service-platform.js";

export const serviceProfile = () => basename(machineConfigPath(), ".json");
const leasePath = () => endpointConfigPath("machine-service", "pid");
const machinePidPath = () => endpointConfigPath("machine", "pid");

export function serviceArgv(profile: string, key: string, binary: string) {
  return [process.execPath, packagePath("bin", "cohub.js"), "machine", "service", "run", profile, key, binary];
}

export function pairingKey() {
  let config: ReturnType<typeof readMachineConfig>;
  try {
    config = readMachineConfig();
  } catch {
    throw new Error(`Invalid machine config: ${machineConfigPath()}`);
  }
  if (!config) throw new Error("Pair this computer with `cohub machine up` first");
  if (config.apiUrl !== currentApiUrl()) throw new Error("Switch to this machine's paired API endpoint");
  return createHash("sha256").update(JSON.stringify([config.apiUrl, config.machineId, config.credential])).digest("hex");
}

function readPid(path: string) {
  try {
    return readFileSync(path, "utf8").trim();
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === "ENOENT") return null;
    throw err;
  }
}

export function supervisorState() {
  const lease = readPid(leasePath());
  if (lease === "refused") return "refused";
  const pid = Number(lease);
  if (Number.isSafeInteger(pid) && pid > 0) {
    const info = statSync(leasePath(), { throwIfNoEntry: false });
    if (!info || Date.now() - info.mtimeMs > (uptime() + 1) * 1000) return "stopped";
    try {
      process.kill(pid, 0);
      return "running";
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== "ESRCH") throw err;
    }
  }
  return "stopped";
}

// `down` must also cancel a pending retry when there's no sandboxd PID to signal.
export function cancelService(uninstall = false) {
  if (uninstall || supervisorState() === "running") rmSync(leasePath(), { force: true });
}

function selectProfile(profile: string) {
  if (!/^machine(?:\.dev)?(?:\.[a-f0-9]{64})?$/.test(profile)) throw new Error("Invalid machine service profile");
  const path = join(dirname(machineConfigPath()), `${profile}.json`);
  try {
    process.env.ENV = profile.startsWith("machine.dev") ? "dev" : "prod";
    process.env.COHUB_BASE_URL = JSON.parse(readFileSync(path, "utf8")).apiUrl;
  } catch {
    throw new Error(`Missing or invalid machine config: ${path}`);
  }
  if (machineConfigPath() !== path) throw new Error("Machine endpoint changed; reinstall the service");
}

function startChild(binary: string, env: NodeJS.ProcessEnv, inheritedEnv: boolean) {
  const log = openSync(machineLogPath(), constants.O_APPEND | constants.O_CREAT | constants.O_WRONLY | constants.O_NOFOLLOW, 0o600);
  try {
    const child = spawn(binary, ["--machine", "--config", machineConfigPath()], { env, stdio: ["ignore", log, log], windowsHide: true });
    const exited = new Promise<number | null>((resolve, reject) => {
      child.once("error", reject);
      child.once("exit", (code, signal) => resolve(signal === "SIGTERM" || signal === "SIGINT" ? 0 : code));
    });
    if (child.pid) {
      try {
        writeFileSync(machinePidPath(), `${child.pid}\n`, { flag: "wx", mode: 0o600 });
      } catch (err) {
        child.kill();
        throw err;
      }
      startMachineHarnesses(child.pid, env, inheritedEnv);
    }
    return { child, exited };
  } finally {
    closeSync(log);
  }
}

export async function superviseMachine(profile: string, key: string, binary: string) {
  selectProfile(profile);
  const target = serviceTarget(profile);
  const definition = serviceDefinition(target, serviceArgv(profile, key, binary));
  const authorized = () => pairingKey() === key && readService(target) === definition;
  if (!authorized() || runningMachinePid()) return;
  const lease = leasePath();
  const stale = readPid(lease);
  if (supervisorState() !== "stopped") return;
  const owner = String(process.pid);
  if (stale && readPid(lease) === stale) rmSync(lease);
  writeFileSync(lease, owner, { flag: "wx", mode: 0o600 });
  const controller = new AbortController();
  let active: ChildProcess | undefined;
  const stop = () => {
    if (controller.signal.aborted) return;
    controller.abort();
    const child = active;
    if (child?.kill("SIGTERM")) {
      const timeout = setTimeout(() => child.kill("SIGKILL"), 10_000);
      child.once("exit", () => clearTimeout(timeout));
    }
  };
  const allowed = () => !controller.signal.aborted && readPid(lease) === owner && authorized();
  const monitor = setInterval(() => {
    try {
      if (allowed()) return;
    } catch {
      // A removed or unreadable pairing must not keep serving cached roots.
    }
    stop();
  }, 1000);
  process.on("SIGINT", stop);
  process.on("SIGTERM", stop);
  try {
    // An updated CLI brings its own sandboxd; offline, the installed one still serves.
    const current = isDownloadedSandboxd(binary) ? await ensureSandboxdBinary().catch(() => binary) : binary;
    if (!allowed()) return;
    // Login services start with a minimal environment; resolve the user shell environment once for sandboxd and its tools.
    const resolved = await loginShellEnv(process.env, { signal: controller.signal }).catch(() => null);
    if (!allowed()) return;
    const env = machineProcessEnv(resolved ?? process.env);
    let backoff = 1000;
    while (allowed() && !runningMachinePid()) {
      const started = Date.now();
      const { child, exited } = startChild(current, env, resolved !== null);
      active = child;
      const code = await exited;
      active = undefined;
      if (readPid(machinePidPath()) === String(child.pid)) rmSync(machinePidPath(), { force: true });
      if (code === 3 && readPid(lease) === owner) writeFileSync(lease, "refused");
      if (code === 0 || code === 2 || code === 3 || !allowed()) break;
      if (Date.now() - started >= 60_000) backoff = 1000;
      await delay(backoff, undefined, { signal: controller.signal }).catch((err) => {
        if (!controller.signal.aborted) throw err;
      });
      backoff = Math.min(backoff * 2, 60_000);
    }
  } finally {
    clearInterval(monitor);
    process.off("SIGINT", stop);
    process.off("SIGTERM", stop);
    if (readPid(lease) === owner) rmSync(lease, { force: true });
  }
}
