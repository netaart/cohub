import { type ChildProcess, fork, spawn } from "node:child_process";
import { closeSync, openSync, readFileSync, watch } from "node:fs";
import { basename, dirname } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import type { Command } from "commander";
import { AuthRequiredError } from "../auth.js";
import { loginShellEnv } from "../host/login-env.js";
import { packagePath, standaloneModule } from "../package-paths.js";
import type { RuntimeLaunch } from "../runtime/supervisor.js";
import { machineAlive, machineConfigPath, machineLogPath, machineRootAllowed, readMachineConfig } from "./local.js";
import { machineIdentity, machineRuntimeAccess } from "./runtime-access.js";

const POLL_MS = 2_000;
/** Each start asks every installed Harness for its models, so Spaces start a few at a time. */
const STARTING_MAX = 2;
const STARTING_MS = 30_000;
const STOP_MS = 10_000;
const RETRY_MIN_MS = 5_000;
const RETRY_MAX_MS = 5 * 60_000;

type Served = { spaceId: string; root: string; binding?: string };
type Worker = Served & { child: ChildProcess | null; startingUntil: number; startedAt: number; retryAt: number; backoff: number; refused: boolean; checking: boolean };

const log = (level: "INFO" | "WARN" | "ERROR", msg: string, data: Record<string, unknown> = {}) =>
  process.stdout.write(`${JSON.stringify({ time: new Date().toISOString(), level, msg, ...data })}\n`);

const servedSpacesPath = () => machineConfigPath().replace(/\.json$/, "-spaces.json");

/** The folders sandboxd serves, as it records them, that this computer's user still allows. */
export function servedSpaces(): Served[] {
  const config = readMachineConfig();
  if (!config) return [];
  let served: Served[];
  try {
    served = JSON.parse(readFileSync(servedSpacesPath(), "utf8")) as Served[];
  } catch {
    return [];
  }
  return Array.isArray(served) ? served.filter((item) => machineRootAllowed(config, item.root)) : [];
}

/** The machine, not runtime-spaces.json, determines which subfolders have their own Space. */
export function watchMachineScope(current: Served, signal: AbortSignal, exclude: (roots: string[]) => void) {
  const refresh = () => {
    const spaces = servedSpaces();
    if (!spaces.some(({ spaceId, root }) => current.spaceId === spaceId && current.root === root)) return false;
    exclude(spaces.filter(({ spaceId }) => spaceId !== current.spaceId).map(({ root }) => root));
    return true;
  };
  const path = servedSpacesPath();
  const watcher = watch(dirname(path), { signal }, (_, name) => {
    if (!name || name === basename(path)) refresh();
  });
  if (!refresh()) {
    watcher.close();
    throw new Error("Machine folder no longer served");
  }
  return watcher;
}

function launch(machineId: string, { spaceId, root }: Served, env: NodeJS.ProcessEnv): ChildProcess {
  const config: RuntimeLaunch = { spaceId, root, identity: machineIdentity(machineId), harnesses: [], executables: {}, background: true, machine: true };
  const child = fork(standaloneModule("runtime/worker"), [], { env, stdio: ["ignore", "ignore", "ignore", "ipc"] });
  child.send(config, () => undefined);
  return child;
}

async function stop(worker: Worker) {
  const { child } = worker;
  worker.child = null;
  if (!child || child.exitCode !== null || child.signalCode !== null) return;
  const exited = new Promise<void>((resolve) => child.once("exit", () => resolve()));
  // Closing its channel stops a worker on every platform; Windows has no SIGTERM.
  if (child.connected) child.disconnect();
  const timer = setTimeout(() => child.kill("SIGKILL"), STOP_MS);
  await exited;
  clearTimeout(timer);
}

/** Runs a local Runtime's Harnesses for each Space sandboxd `pid` serves, until it stops. */
export async function runMachineHarnesses(pid: number, start = launch, inheritedEnv = false) {
  const config = readMachineConfig();
  if (!config) return;
  // A service starts without the PATH and keys the user's Harnesses need; callers that already prepared env opt out of probing again.
  const env = inheritedEnv ? { ...process.env } : ((await loginShellEnv().catch(() => null)) ?? { ...process.env });
  delete env.COHUB_EXECUTION_TOKEN;
  const workers = new Map<string, Worker>();
  let stopping = false;
  const quit = () => { stopping = true; };
  process.once("SIGINT", quit);
  process.once("SIGTERM", quit);

  const retry = (worker: Worker) => {
    worker.retryAt = Date.now() + worker.backoff;
    worker.backoff = Math.min(worker.backoff * 2, RETRY_MAX_MS);
  };
  const begin = async (worker: Worker) => {
    worker.checking = true;
    const { spaceId, root } = worker;
    try {
      await machineRuntimeAccess(spaceId).token();
    } catch (error) {
      // Someone the machine is shared with owns this Space; it runs on Cohub.
      if (error instanceof AuthRequiredError) worker.refused = true;
      else retry(worker);
      return;
    } finally {
      worker.checking = false;
    }
    if (stopping || workers.get(spaceId) !== worker) return;
    let child: ChildProcess;
    try {
      child = start(config.machineId, worker, env);
    } catch (error) {
      retry(worker);
      log("WARN", "local Harnesses could not start; retrying", { spaceId, root, error: String(error) });
      return;
    }
    worker.child = child;
    worker.startedAt = Date.now();
    worker.startingUntil = Date.now() + STARTING_MS;
    log("INFO", "running local Harnesses", { spaceId, root });
    let failure: string | undefined;
    child.on("message", (message: { type?: string; harness?: string; error?: string; status?: { state?: string } }) => {
      if (message.type === "status" && message.status?.state === "ready") worker.startingUntil = 0;
      if (message.type === "failed") failure = message.error;
      if (message.type === "skipped") log("WARN", `${message.harness} is installed but unavailable`, { spaceId, error: message.error });
    });
    const ended = (code?: number | null) => {
      if (worker.child !== child) return;
      worker.child = null;
      if (Date.now() - worker.startedAt > 60_000) worker.backoff = RETRY_MIN_MS;
      retry(worker);
      log("WARN", "local Harnesses stopped; restarting", { spaceId, root, error: failure ?? `exited with ${code ?? "a signal"}` });
    };
    child.once("exit", ended);
    child.on("error", (error) => {
      failure = error.message;
      if (child.pid === undefined) ended();
    });
  };

  while (!stopping && machineAlive(pid)) {
    const wanted = new Map(servedSpaces().map((item) => [item.spaceId, item]));
    for (const [spaceId, worker] of workers) {
      const next = wanted.get(spaceId);
      if (next && next.root === worker.root && next.binding === worker.binding) continue;
      workers.delete(spaceId);
      if (worker.child) log("INFO", "stopped local Harnesses", { spaceId, root: worker.root });
      await stop(worker);
    }
    for (const item of wanted.values()) {
      if (!workers.has(item.spaceId)) workers.set(item.spaceId, { ...item, child: null, startingUntil: 0, startedAt: 0, retryAt: 0, backoff: RETRY_MIN_MS, refused: false, checking: false });
    }
    const now = Date.now();
    let starting = [...workers.values()].filter((worker) => worker.checking || worker.child && worker.startingUntil > now).length;
    for (const worker of workers.values()) {
      if (starting >= STARTING_MAX) break;
      if (worker.child || worker.checking || worker.refused || worker.retryAt > now) continue;
      starting += 1;
      void begin(worker);
    }
    await delay(POLL_MS);
  }
  stopping = true;
  await Promise.all([...workers.values()].map(stop));
}

/** Always the CLI itself, never whatever script this process happens to run. */
const cliCommand = () => import.meta.url.endsWith(".ts") ? ["--import", "tsx", packagePath("src", "index.ts")] : [packagePath("bin", "cohub.js")];

/** Runs beside sandboxd `pid`, however that was started, and ends with it. */
export function startMachineHarnesses(pid: number, env: NodeJS.ProcessEnv = process.env, inheritedEnv = false) {
  const output = openSync(machineLogPath(), "a", 0o600);
  try {
    const flags = inheritedEnv ? ["--inherited-env"] : [];
    const child = spawn(process.execPath, [...cliCommand(), "machine", "harnesses", ...flags, String(pid)], {
      detached: true, env, stdio: ["ignore", output, output], windowsHide: true,
    });
    child.once("error", () => undefined);
    child.unref();
  } finally {
    closeSync(output);
  }
}

export function registerMachineHarnesses(machine: Command) {
  machine
    .command("harnesses <pid>", { hidden: true })
    .option("--inherited-env")
    .action(async (value: string, options: { inheritedEnv?: boolean }) => {
      const pid = Number(value);
      if (Number.isSafeInteger(pid) && pid > 0) await runMachineHarnesses(pid, launch, Boolean(options.inheritedEnv));
      process.exit(0);
    });
}
