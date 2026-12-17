import { spawn } from "node:child_process";
import { realpath, stat } from "node:fs/promises";
import { arch, platform } from "node:os";
import { basename, isAbsolute, resolve } from "node:path";
import { createInterface } from "node:readline";
import { CohubHttpClient, type Machine, type Machines, type MachineUser } from "@neta-art/cohub";
import type { Command } from "commander";
import { readAuthSession } from "../auth.js";
import { createClient } from "../client.js";
import {
  currentApiUrl,
  detectHostname,
  forgetLocalMachine,
  formatMachineLog,
  machineConfigPath,
  machineLogPath,
  readMachineConfig,
  runningMachinePid,
  startMachineInBackground,
  stopMachine,
  writeMachineConfig,
  type MachineConfig,
} from "../machine/local.js";
import { error, formatLocalDateTime, handleHttp, json as outJson, jsonRequested, ok, table } from "../output.js";
import { runtimeWebUrl } from "../runtime/presentation.js";
import { getRuntimeSpaceBinding } from "../runtime/space-binding.js";
import { currentIdentityKey, resolveSpaceRef } from "../space.js";
import { CLI_VERSION } from "../version.js";
import { ensureSandboxdBinary } from "./sandboxd-binary.js";

const userLabel = (user: MachineUser) => user.username ? `@${user.username}` : user.displayName;

function machineState(machine: { online: boolean; lastSeenAt: string | null }) {
  if (machine.online) return "online";
  return machine.lastSeenAt ? `offline since ${formatLocalDateTime(machine.lastSeenAt)}` : "never connected";
}

function printMachines(result: Machines, local: MachineConfig | null) {
  if (!result.machines.length && !result.shared.length) {
    process.stdout.write("No machines. Pair this one with `cohub machine up`, or another with `cohub machine pair`\n");
    return;
  }
  for (const machine of result.machines) {
    const here = machine.id === local?.machineId ? " (this machine)" : "";
    process.stdout.write(`\n  ${machine.name}${here}  ${machineState(machine)}  ${machine.os}/${machine.arch}\n`);
    for (const space of machine.spaces) {
      process.stdout.write(`    ${space.status.padEnd(7)}  ${space.name}  ${space.root}${space.error ? `  ${space.error}` : ""}\n`);
    }
    if (machine.grants.length) process.stdout.write(`    shared with ${machine.grants.map((grant) => userLabel(grant.user)).join(", ")}\n`);
  }
  if (result.shared.length) {
    process.stdout.write("\n  Shared with you\n");
    table(result.shared.map((machine) => ({ name: `${machine.owner.username ?? machine.owner.displayName}/${machine.name}`, state: machineState(machine) })), [
      { key: "name", label: "Machine" },
      { key: "state", label: "State" },
    ]);
  }
  process.stdout.write("\n");
}

function requireLocalMachine(): MachineConfig {
  const config = readMachineConfig();
  if (!config) error("This machine is not paired", "Run `cohub machine up` to pair it");
  if (config.apiUrl !== currentApiUrl()) error(`This machine is paired with ${config.apiUrl}`, `Switch to that endpoint, or remove ${machineConfigPath()} to pair again`);
  return config;
}

async function findOwned(name: string): Promise<Machine> {
  const result = await createClient().machines.list();
  const machine = result.machines.find((item) => item.name === name);
  if (!machine) error(`Machine "${name}" not found`, `Yours: ${result.machines.map((item) => item.name).join(", ") || "none"}`);
  return machine;
}

/** Pair this machine: with a code from another device, or directly when this CLI is signed in. */
async function pairThisMachine(code: string | undefined): Promise<MachineConfig> {
  const apiUrl = currentApiUrl();
  const input = { hostname: detectHostname(), os: platform(), arch: arch(), version: CLI_VERSION };
  let pairing = code;
  if (!pairing) {
    if (!readAuthSession() && !process.env.COHUB_EXECUTION_TOKEN) {
      error("Sign in to pair this machine", "Run `cohub auth login`, or pair with a code: create one in Settings → Machines or with `cohub machine pair` elsewhere, then run `cohub machine up --pair <code>`");
    }
    pairing = (await createClient().machines.createPairing()).code;
  }
  const anonymous = new CohubHttpClient({ getAccessToken: () => null });
  const { machine, credential } = await anonymous.machines.enroll({ ...input, code: pairing });
  const config = { apiUrl, machineId: machine.id, name: machine.name, credential };
  writeMachineConfig(config);
  return config;
}

async function runInForeground(sandboxd: string, config: MachineConfig): Promise<number> {
  const child = spawn(sandboxd, ["--machine", "--config", machineConfigPath()], { stdio: ["ignore", "pipe", "inherit"] });
  createInterface({ input: child.stdout }).on("line", (line) => {
    const text = formatMachineLog(line);
    if (text) process.stdout.write(`${text}\n`);
  });
  const forward = (signal: NodeJS.Signals) => child.kill(signal);
  process.on("SIGINT", forward);
  process.on("SIGTERM", forward);
  process.stdout.write(`Serving as ${config.name}. Press Ctrl-C to stop\n`);
  const code = await new Promise<number>((done) => child.once("exit", (exitCode) => done(exitCode ?? 1)));
  process.off("SIGINT", forward);
  process.off("SIGTERM", forward);
  return code;
}

export function registerMachine(program: Command): void {
  const cmd = program.command("machine").description("Computers that serve Spaces from their folders");

  cmd
    .command("list", { isDefault: true })
    .description("List your machines, the Spaces they serve, and machines shared with you")
    .option("--json", "JSON output")
    .action(async (options: { json?: boolean }) => {
      const result = await createClient().machines.list().catch(handleHttp);
      if (jsonRequested(options)) outJson(result);
      else printMachines(result, readMachineConfig());
    });

  cmd
    .command("pair")
    .description("Make a one-time code that pairs another computer")
    .option("--json", "JSON output")
    .action(async (options: { json?: boolean }) => {
      const pairing = await createClient().machines.createPairing().catch(handleHttp);
      if (jsonRequested(options)) return outJson(pairing);
      process.stdout.write(`\n  On the other computer, run:\n\n    cohub machine up --pair ${pairing.code}\n\n  The code works once, until ${formatLocalDateTime(pairing.expiresAt)}\n\n`);
    });

  cmd
    .command("up")
    .description("Pair this computer if needed, then serve its Spaces")
    .option("--pair <code>", "Pair with a code from Settings → Machines or `cohub machine pair`")
    .option("-d, --detach", "Run in the background")
    .action(async (options: { pair?: string; detach?: boolean }) => {
      let config = readMachineConfig();
      if (config && config.apiUrl !== currentApiUrl()) error(`This machine is paired with ${config.apiUrl}`, `Switch to that endpoint, or remove ${machineConfigPath()} to pair again`);
      if (config && options.pair) error(`This machine is already paired as ${config.name}`, "Remove it with `cohub machine rm` first to pair it again");
      if (!config) {
        config = await pairThisMachine(options.pair).catch(handleHttp);
        process.stdout.write(`Paired as ${config.name}\n`);
      }
      const running = runningMachinePid();
      if (running) {
        process.stdout.write(`${config.name} is already serving in the background (pid ${running}). Stop it with \`cohub machine down\`\n`);
        return;
      }
      const sandboxd = await ensureSandboxdBinary({ onStatus: (message) => process.stderr.write(`${message}\n`) });
      if (options.detach) {
        const pid = startMachineInBackground(sandboxd);
        process.stdout.write(`${config.name} is serving in the background (pid ${pid})\n  Logs  ${machineLogPath()}\n`);
        return;
      }
      const code = await runInForeground(sandboxd, config);
      if (code === 3) error("Cohub stopped this machine", "It was removed, or another `cohub machine up` took over. Run `cohub machine status`");
      process.exitCode = code;
    });

  cmd
    .command("down")
    .description("Stop serving this computer's Spaces")
    .action(async () => {
      const pid = runningMachinePid();
      if (!pid) {
        process.stdout.write("Not running in the background\n");
        return;
      }
      await stopMachine(pid);
      ok("Stopped");
    });

  cmd
    .command("status")
    .description("This computer: its name, whether it serves, and its Spaces")
    .option("--json", "JSON output")
    .action(async (options: { json?: boolean }) => {
      const config = readMachineConfig();
      const pid = runningMachinePid();
      const machine = config ? (await createClient().machines.list().catch(handleHttp)).machines.find((item) => item.id === config.machineId) ?? null : null;
      if (jsonRequested(options)) return outJson({ paired: Boolean(config), name: config?.name ?? null, pid, machine });
      if (!config) return void process.stdout.write("Not paired. Run `cohub machine up`\n");
      if (!machine) return error(`${config.name} was removed from Cohub`, `Remove ${machineConfigPath()} and run \`cohub machine up\` to pair again`);
      process.stdout.write(`${machine.name}  ${machineState(machine)}  ${pid ? `background pid ${pid}` : "not running in the background"}\n`);
      for (const space of machine.spaces) process.stdout.write(`  ${space.status.padEnd(7)}  ${space.name}  ${space.root}${space.error ? `  ${space.error}` : ""}\n`);
    });

  cmd
    .command("serve [dir]")
    .description("Serve a folder of this computer as a Space")
    .option("-s, --space <space>", "Serve an existing local Space: ID, slug, or username/slug")
    .option("--name <name>", "Name of the new Space")
    .option("-m, --machine <name>", "Serve from another of your machines; dir is then an absolute path on it")
    .option("--json", "JSON output")
    .action(async (dir: string | undefined, options: { space?: string; name?: string; machine?: string; json?: boolean }) => {
      const remote = Boolean(options.machine);
      const machineName = options.machine ?? requireLocalMachine().name;
      let root: string;
      if (remote) {
        if (!dir || !isAbsolute(dir)) error("Give the folder's absolute path on that machine");
        root = dir;
      } else {
        root = await realpath(resolve(dir ?? process.cwd())).catch(() => error(`No such folder: ${dir ?? process.cwd()}`));
        if (!(await stat(root)).isDirectory()) error(`${root} is not a folder`);
      }
      const client = createClient();
      const machine = await findOwned(machineName);
      const existing = machine.spaces.find((space) => space.root === root);
      if (existing && !options.space) {
        if (jsonRequested(options)) return outJson({ spaceId: existing.id, root, machine: machine.name });
        return ok(`${machine.name} already serves ${root}\n    ${runtimeWebUrl(existing.id)}`);
      }
      const identity = currentIdentityKey();
      const linked = !options.space && !remote && identity ? await getRuntimeSpaceBinding(root, identity).catch(() => null) : null;
      const spaceId = options.space
        ? await resolveSpaceRef(options.space).catch(handleHttp)
        : linked?.spaceId ?? (await client.spaces.create({ name: options.name?.trim() || basename(root) || "Workspace", config: { sandbox: { provider: "local" } } }).catch(handleHttp)).space.id;
      await client.machines.serve(machine.name, spaceId, root).catch(handleHttp);
      if (jsonRequested(options)) return outJson({ spaceId, root, machine: machine.name });
      ok(`${machine.name} serves ${root}\n    ${runtimeWebUrl(spaceId)}`);
    });

  cmd
    .command("unserve [dir]")
    .description("Stop serving a folder; its Space stays, offline")
    .option("-s, --space <space>", "The Space instead of its folder")
    .option("-m, --machine <name>", "Another of your machines")
    .action(async (dir: string | undefined, options: { space?: string; machine?: string }) => {
      const machine = await findOwned(options.machine ?? requireLocalMachine().name);
      const spaceId = options.space ? await resolveSpaceRef(options.space).catch(handleHttp) : null;
      const root = spaceId ? null : options.machine ? dir : await realpath(resolve(dir ?? process.cwd())).catch(() => resolve(dir ?? process.cwd()));
      const space = machine.spaces.find((item) => item.id === spaceId || item.root === root);
      if (!space) error(`${machine.name} does not serve ${spaceId ?? root}`);
      await createClient().machines.unserve(machine.name, space.id).catch(handleHttp);
      ok(`${machine.name} no longer serves ${space.root}`);
    });

  cmd
    .command("rename <name> <newName>")
    .description("Rename a machine")
    .action(async (name: string, next: string) => {
      await createClient().machines.rename(name, next).catch(handleHttp);
      const local = readMachineConfig();
      if (local?.name === name) writeMachineConfig({ ...local, name: next });
      ok(`Renamed ${name} to ${next}`);
    });

  cmd
    .command("rm <name>")
    .description("Remove a machine; the Spaces it served stay, offline")
    .action(async (name: string) => {
      const machine = await findOwned(name);
      await createClient().machines.remove(machine.name).catch(handleHttp);
      const local = readMachineConfig();
      if (local?.machineId === machine.id) {
        const pid = runningMachinePid();
        if (pid) await stopMachine(pid);
        forgetLocalMachine();
      }
      ok(`Removed ${name}`);
    });
}
