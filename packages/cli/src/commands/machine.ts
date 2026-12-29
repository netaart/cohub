import { spawn } from "node:child_process";
import { realpath, stat } from "node:fs/promises";
import { arch, platform, userInfo } from "node:os";
import { resolve } from "node:path";
import { createInterface } from "node:readline";
import { isLocalHarness, CohubHttpClient, type Machine, type MachineRun, type Machines, type MachineSpace, type MachineUser, type SharedMachine } from "@neta-art/cohub";
import { type Command, Option } from "commander";
import { readAuthSession } from "../auth.js";
import { createClient } from "../client.js";
import {
  allowDisplay,
  allowMachineRoot,
  currentApiUrl,
  disallowMachineRoot,
  detectHostname,
  askDesktopForScreen,
  displayAllowed,
  forgetLocalMachine,
  formatMachineLog,
  machineConfigPath,
  machineLogPath,
  machineProcessEnv,
  OUTDATED_SANDBOXD_LOG,
  readMachineConfig,
  runningMachinePid,
  startMachineInBackground,
  stopMachine,
  waitForBackgroundMachine,
  writeMachineConfig,
  type MachineConfig,
} from "../machine/local.js";
import { registerMachineDisplay } from "../machine/display.js";
import { registerMachineCopy } from "../machine/copy.js";
import { registerMachineHarnesses, startMachineHarnesses } from "../machine/harnesses.js";
import { registerMachineLogs } from "../machine/logs.js";
import { machineBasename, normalizeMachineRoot } from "../machine/root.js";
import { registerMachineService, removeService, serviceAllowed, serviceInstalled, startService } from "../machine/service.js";
import { error, formatLocalDateTime, handleHttp, json as outJson, jsonRequested, ok } from "../output.js";
import { runtimeWebUrl } from "../runtime/presentation.js";
import { getRuntimeSpaceBinding } from "../runtime/space-binding.js";
import { currentIdentityKey, resolveSpace, resolveSpaceRef } from "../space.js";
import { CLI_VERSION } from "../version.js";
import { ensureSandboxdBinary } from "./sandboxd-binary.js";

const userLabel = (user: MachineUser) => user.username ? `@${user.username}` : user.displayName;

function machineState(machine: { online: boolean; lastSeenAt: string | null }) {
  if (machine.online) return "online";
  return machine.lastSeenAt ? `offline since ${formatLocalDateTime(machine.lastSeenAt)}` : "never connected";
}

/** A machine's Spaces, with whose they are when the machine's owner shared it with them. */
function printSpaces(machine: { spaces: MachineSpace[]; grants?: Machine["grants"] }, indent: string) {
  const grantees = new Set(machine.grants?.map((grant) => grant.user.id));
  for (const space of machine.spaces) {
    const whose = grantees.has(space.owner.id) ? `  ${userLabel(space.owner)}` : "";
    process.stdout.write(`${indent}${space.status.padEnd(7)}  ${space.name}  ${space.root}${whose}${space.error ? `  ${space.error}` : ""}\n`);
  }
}

const COMMAND_SHOWN = 60;

/** The commands running on a machine, with whose they are when the machine's owner shared it with them. */
function printRuns(machine: { runs: MachineRun[]; grants?: Machine["grants"] }, indent: string) {
  const grantees = new Set(machine.grants?.map((grant) => grant.user.id));
  for (const run of machine.runs) {
    if (run.status !== "pending" && run.status !== "running") continue;
    const command = run.command.length > COMMAND_SHOWN ? `${run.command.slice(0, COMMAND_SHOWN - 1)}…` : run.command;
    const whose = grantees.has(run.user.id) ? `  ${userLabel(run.user)}` : "";
    process.stdout.write(`${indent}${run.status.padEnd(7)}  ${command}${whose}  ${run.id}\n`);
  }
}

function printMachines(result: Machines, local: MachineConfig | null) {
  if (!result.machines.length && !result.shared.length) {
    process.stdout.write("No machines. Pair this one with `cohub machine up`, or another with `cohub machine pair`\n");
    return;
  }
  for (const machine of result.machines) {
    const here = machine.id === local?.machineId ? " (this machine)" : "";
    process.stdout.write(`\n  ${machine.name}${here}  ${machineState(machine)}  ${machine.os}/${machine.arch}\n`);
    printSpaces(machine, "    ");
    printRuns(machine, "    ");
    if (machine.grants.length) process.stdout.write(`    shared with ${machine.grants.map((grant) => userLabel(grant.user)).join(", ")}\n`);
  }
  if (result.shared.length) process.stdout.write("\n  Shared with you\n");
  for (const machine of result.shared) {
    process.stdout.write(`\n  ${machine.name}  ${machineState(machine)}  ${machine.os}/${machine.arch}\n`);
    printSpaces(machine, "    ");
    printRuns(machine, "    ");
  }
  process.stdout.write("\n");
}

function requireLocalMachine(): MachineConfig {
  const config = readMachineConfig();
  if (!config) error("This machine is not paired", "Run `cohub machine up` to pair it");
  if (config.apiUrl !== currentApiUrl()) error(`This machine is paired with ${config.apiUrl}`, `Switch to that endpoint, or remove ${machineConfigPath()} to pair again`);
  return config;
}

/** The local machine's name as Cohub knows it now, since it may have been renamed elsewhere. */
async function localMachineName(result?: Machines): Promise<string> {
  const local = requireLocalMachine();
  const listed = result ?? await createClient().machines.list().catch(handleHttp);
  const machine = listed.machines.find((item) => item.id === local.machineId);
  if (!machine) error(`${local.name} was removed from Cohub`, `Remove ${machineConfigPath()} and run \`cohub machine up\` to pair again`);
  if (machine.name !== local.name) writeMachineConfig({ ...local, name: machine.name });
  return machine.name;
}

async function findOwned(name: string): Promise<Machine> {
  const result = await createClient().machines.list();
  const machine = result.machines.find((item) => item.name === name);
  if (!machine) error(`Machine "${name}" not found`, `Yours: ${result.machines.map((item) => item.name).join(", ") || "none"}`);
  return machine;
}

/** One of the user's machines, or one shared with them by `<owner>/<name>`. */
async function findReachable(name: string): Promise<Machine | SharedMachine> {
  const result = await createClient().machines.list();
  const reachable = [...result.machines, ...result.shared];
  const machine = reachable.find((item) => item.name === name);
  if (!machine) error(`Machine "${name}" not found`, `Yours and shared with you: ${reachable.map((item) => item.name).join(", ") || "none"}`);
  return machine;
}

async function localFolder(dir: string | undefined): Promise<string> {
  const root = await realpath(resolve(dir ?? process.cwd())).catch(() => error(`No such folder: ${dir ?? process.cwd()}`));
  if (!(await stat(root)).isDirectory()) error(`${root} is not a folder`);
  return root;
}

async function confirm(notice: string, question: string, yes: boolean | undefined) {
  if (yes) return;
  if (!process.stdin.isTTY || !process.stdout.isTTY) error("Confirmation required", `${notice} Pass --yes to go ahead`);
  process.stdout.write(`${notice}\n${question} [y/N] `);
  for await (const chunk of process.stdin) {
    const answer = String(chunk).trim().toLowerCase();
    if (answer === "y" || answer === "yes") return;
    break;
  }
  error("Cancelled");
}

type PairingChoices = { yes?: boolean; display: boolean; service: boolean };

const consentToPairing = ({ yes, display, service }: PairingChoices) => confirm(
  [
    `Cohub's agents will run commands on this computer as ${userInfo().username}, with that user's access to all of its files. Cohub serves only folders you allow, but commands are not confined to them.`,
    "Your Spaces automatically import and sync local Harness chats in their folders, including earlier conversations.",
    display && "The machine's owner can view this screen, click and type on it.",
    service && "Cohub runs in the background and starts again after this computer restarts.",
  ].filter(Boolean).join("\n"),
  "Pair this computer?",
  yes,
);

const consentToSharing = (name: string, username: string, yes: boolean | undefined) => confirm(
  `@${username} will be able to serve folders ${name} allows as their own Spaces and run commands on ${name}. Their commands run as the user ${name} runs as, with that user's access to all of its files, not only the folders it allows, and can read that user's Cohub sign-in and machine config. Anyone ${username} lets prompt in their Spaces can also run commands on it.`,
  `Share ${name} with @${username}?`,
  yes,
);

/** Pair this machine: with a code from another device, or directly when this CLI is signed in. */
async function pairThisMachine(code: string | undefined): Promise<MachineConfig> {
  const apiUrl = currentApiUrl();
  const input = { hostname: detectHostname(), os: platform(), arch: arch(), version: CLI_VERSION };
  let pairing = code;
  if (!pairing) {
    if (!readAuthSession() && !process.env.COHUB_EXECUTION_TOKEN) {
      error("Sign in to pair this machine", "Run `cohub auth login`, or pair with a code: create one in Library → Machines or with `cohub machine pair` elsewhere, then run `cohub machine up --pair <code>`");
    }
    pairing = (await createClient().machines.createPairing()).code;
  }
  const anonymous = new CohubHttpClient({ getAccessToken: () => null });
  const { machine, credential } = await anonymous.machines.enroll({ ...input, code: pairing });
  const config = { apiUrl, machineId: machine.id, name: machine.name, credential, roots: [] };
  writeMachineConfig(config);
  return config;
}

function outdatedSandboxd(): never {
  error("This sandboxd cannot serve machines", "Update the CLI with `npm install -g @neta-art/cohub-cli@latest`, or point COHUB_SANDBOXD_BIN at a newer sandboxd");
}

function machineExited(code: number | null, log: string[]): never {
  if (log.some((line) => OUTDATED_SANDBOXD_LOG.test(line))) outdatedSandboxd();
  if (code === 3) error("Cohub stopped this machine", "It was removed, its owner's account is deactivated, or another `cohub machine up` took over. Run `cohub machine status`");
  const last = log.map(formatMachineLog).filter(Boolean).slice(-3).join("\n  ");
  error(`sandboxd exited with code ${code ?? "unknown"}`, `${last ? `${last}\n  ` : ""}Logs  ${machineLogPath()}`);
}

async function runInForeground(sandboxd: string, config: MachineConfig): Promise<number> {
  const env = machineProcessEnv();
  const child = spawn(sandboxd, ["--machine", "--config", machineConfigPath()], { env, stdio: ["ignore", "pipe", "pipe"] });
  if (child.pid) startMachineHarnesses(child.pid, env);
  let outdated = false;
  createInterface({ input: child.stdout }).on("line", (line) => {
    const text = formatMachineLog(line);
    if (text) process.stdout.write(`${text}\n`);
  });
  createInterface({ input: child.stderr }).on("line", (line) => {
    if (OUTDATED_SANDBOXD_LOG.test(line)) outdated = true;
    else process.stderr.write(`${line}\n`);
  });
  const forward = (signal: NodeJS.Signals) => child.kill(signal);
  process.on("SIGINT", forward);
  process.on("SIGTERM", forward);
  process.stdout.write(`Serving as ${config.name}. Press Ctrl-C to stop\n`);
  const code = await new Promise<number>((done) => child.once("exit", (exitCode) => done(exitCode ?? 1)));
  process.off("SIGINT", forward);
  process.off("SIGTERM", forward);
  if (outdated) outdatedSandboxd();
  return code;
}

/** Starts the machine as a login service; null where this computer has none to offer, as in a container. */
async function tryService(sandboxd: string) {
  try {
    return await startService(sandboxd);
  } catch (err) {
    const reason = (err instanceof Error ? err.message : String(err)).trim().split("\n").at(-1);
    process.stdout.write(`Cannot start automatically on this computer: ${reason}\n`);
    return null;
  }
}

async function updatePort(value: string, allow: boolean, name: string | undefined) {
  const port = Number(value);
  if (!/^\d{1,5}$/.test(value) || port < 1 || port > 65535) return error("Expected a port between 1 and 65535");
  const done = `${allow ? "Allowed" : "No longer allowed"}: http://localhost:${port}`;
  if (name) {
    const { machines } = createClient();
    const { ports } = await (allow ? machines.allowPort(name, port) : machines.disallowPort(name, port)).catch(handleHttp);
    const address = ports.find((item) => item.port === port)?.url;
    return ok(`${done} on ${name}${address ? `, public at ${address}` : ""}`);
  }
  const config = requireLocalMachine();
  const ports = new Set(config.ports);
  if (allow) ports.add(port);
  else ports.delete(port);
  writeMachineConfig({ ...config, ports: [...ports].sort((a, b) => a - b) });
  ok(allow ? `${done}. See its public address with \`cohub machine ports ${config.name}\`` : done);
}

export function registerMachine(program: Command): void {
  const cmd = program.command("machine").description("Computers that serve Spaces from their folders");
  registerMachineDisplay(cmd, requireLocalMachine, confirm);
  registerMachineService(cmd, confirm);
  registerMachineCopy(cmd);
  registerMachineLogs(cmd);
  registerMachineHarnesses(cmd);
  cmd.command("import")
    .description("Import missing local chats into a Space served by your machine")
    .option("-s, --space <space>", "Target Space: ID, slug, or username/slug")
    .option("--harness <name>", "Filter by local Harness")
    .option("--session <id>", "Filter by native session ID")
    .option("--json", "JSON output")
    .action(async (options: { space?: string; harness?: string; session?: string; json?: boolean }) => {
      const spaceId = options.space ? await resolveSpaceRef(options.space).catch(handleHttp) : await resolveSpace(program);
      const { harness, session } = options;
      if (harness !== undefined && !isLocalHarness(harness)) return error(`Unknown local Harness: ${harness}`);
      const result = await createClient().space(spaceId).importMachineChats({ harness, nativeSessionId: session }).catch(handleHttp);
      if (jsonRequested(options)) outJson(result);
      else if (result.accepted) ok(`Import requested. Check progress with cohub runtime status -s ${spaceId}`);
      else error("Import unavailable", `Check the machine, Harness and active imports with cohub runtime status -s ${spaceId}`);
      if (!result.accepted) process.exitCode = 1;
    });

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
    .command("ls")
    .description("Show machine names and availability for `cohub run -m`, including shared machines")
    .option("--json", "JSON output")
    .action(async (options: { json?: boolean }) => {
      const result = await createClient().machines.discover().catch(handleHttp);
      if (jsonRequested(options)) return outJson(result);
      if (!result.machines.length) return void process.stdout.write("No machines available\n");
      for (const { name, online } of result.machines) process.stdout.write(`${name}  ${online ? "online" : "offline"}\n`);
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
    .description("Pair this computer if needed, then keep it serving in the background, also after a restart")
    .option("--pair <code>", "Pair with a code from Library → Machines or `cohub machine pair`")
    .option("--allow-root <dir>", "Let Cohub serve this folder and everything in it (repeatable)", (dir: string, dirs: string[]) => [...dirs, dir], [] as string[])
    .option("-d, --detach", "Run in the background without starting automatically")
    .addOption(new Option("--foreground", "Run in this terminal until Ctrl-C").conflicts("detach"))
    .option("--no-display", "Pair without letting the owner view and control this screen")
    .option("-y, --yes", "Pair without asking")
    .action(async (options: { pair?: string; allowRoot: string[]; detach?: boolean; foreground?: boolean; display: boolean; yes?: boolean }) => {
      const service = serviceAllowed() && !options.detach && !options.foreground;
      let config = readMachineConfig();
      if (config && config.apiUrl !== currentApiUrl()) error(`This machine is paired with ${config.apiUrl}`, `Switch to that endpoint, or remove ${machineConfigPath()} to pair again`);
      if (config && options.pair) error(`This machine is already paired as ${config.name}`, "Remove it with `cohub machine rm` first to pair it again");
      const allowed = await Promise.all(options.allowRoot.map(localFolder));
      const paired = !config;
      if (!config) {
        // A Chat's command may pair a computer, but only its user may share the screen.
        const display = options.display && !process.env.COHUB_EXECUTION_TOKEN;
        await consentToPairing({ yes: options.yes, display, service });
        config = await pairThisMachine(options.pair).catch(handleHttp);
        if (display) allowDisplay(config.machineId);
        process.stdout.write(`Paired as ${config.name}${display ? ". You can view and control its screen from Cohub; `cohub machine display disable` stops that" : ""}\n`);
      }
      for (const root of allowed) {
        config = allowMachineRoot(config, root);
        process.stdout.write(`Allowed ${root}\n`);
      }
      const running = runningMachinePid();
      if (running) {
        process.stdout.write(`${config.name} is already serving in the background (pid ${running}). Stop it with \`cohub machine down\`\n`);
        // Restarting would end the commands it runs, so the service takes over from the next start.
        if (service && !serviceInstalled()) {
          const started = await tryService(await ensureSandboxdBinary());
          if (started) process.stdout.write(`From now on it also starts ${started.starts}\n`);
        }
        return;
      }
      const sandboxd = await ensureSandboxdBinary({ onStatus: (message) => process.stderr.write(`${message}\n`) });
      if (paired && displayAllowed(config.machineId) && process.stdin.isTTY && !askDesktopForScreen(sandboxd)) {
        process.stdout.write("This desktop did not share its screen; `cohub machine display enable` asks again\n");
      }
      if (options.foreground) {
        const code = await runInForeground(sandboxd, config);
        if (code === 3) machineExited(code, []);
        process.exitCode = code;
        return;
      }
      const started = service ? await tryService(sandboxd) : null;
      const machine = started?.machine ?? startMachineInBackground(sandboxd);
      const { state, code, log } = await waitForBackgroundMachine(machine);
      if (state === "exited") machineExited(code, log);
      const waiting = state === "connecting" ? log.map(formatMachineLog).filter(Boolean).at(-1) : null;
      process.stdout.write([
        state === "connected" ? `${config.name} is serving in the background` : `${config.name} started in the background and is still connecting${waiting ? `: ${waiting}` : ""}`,
        started ? `  Starts ${started.starts}; turn that off with \`cohub machine service uninstall\`` : "  Run `cohub machine up` again after this computer restarts",
        `  Logs  cohub machine logs --follow\n`,
      ].join("\n"));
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
      ok(serviceInstalled() ? "Stopped until this computer restarts or you run `cohub machine up`" : "Stopped");
    });

  cmd
    .command("status")
    .description("This computer: its name, whether it serves, and its Spaces")
    .option("--json", "JSON output")
    .action(async (options: { json?: boolean }) => {
      const config = readMachineConfig();
      const pid = runningMachinePid();
      const machine = config ? (await createClient().machines.list().catch(handleHttp)).machines.find((item) => item.id === config.machineId) ?? null : null;
      if (jsonRequested(options)) return outJson({ paired: Boolean(config), name: config?.name ?? null, pid, allowed: config?.roots ?? [], ports: config?.ports ?? [], display: config ? displayAllowed(config.machineId) : false, machine });
      if (!config) return void process.stdout.write("Not paired. Run `cohub machine up`\n");
      if (!machine) return error(`${config.name} was removed from Cohub`, `Remove ${machineConfigPath()} and run \`cohub machine up\` to pair again`);
      process.stdout.write(`${machine.name}  ${machineState(machine)}  ${pid ? `background pid ${pid}` : "not running in the background"}\n`);
      printSpaces(machine, "  ");
      printRuns(machine, "  ");
      if (machine.grants.length) process.stdout.write(`Shared with ${machine.grants.map((grant) => userLabel(grant.user)).join(", ")}\n`);
      process.stdout.write(config.roots.length ? `Allowed folders\n${config.roots.map((root) => `  ${root}\n`).join("")}` : "No folders allowed yet. Allow one with `cohub machine allow <dir>`\n");
      if (config.ports?.length) process.stdout.write(`Allowed ports\n  ${config.ports.join(", ")}\n`);
      process.stdout.write(displayAllowed(config.machineId) ? "Screen control on\n" : "Screen control off. Turn it on with `cohub machine display enable`\n");
    });

  cmd
    .command("allow-port <port>")
    .description("Open a local server on this computer to anyone with its public address, over HTTP and WebSocket")
    .option("-m, --machine <name>", "Another of your machines")
    .action((value: string, options: { machine?: string }) => updatePort(value, true, options.machine));

  cmd
    .command("disallow-port <port>")
    .description("Close this local port")
    .option("-m, --machine <name>", "Another of your machines")
    .action((value: string, options: { machine?: string }) => updatePort(value, false, options.machine));

  cmd
    .command("ports <name>")
    .description("List a machine's allowed ports and their public addresses")
    .option("--json", "JSON output")
    .action(async (name: string, options: { json?: boolean }) => {
      const result = await createClient().machines.ports(name).catch(handleHttp);
      if (jsonRequested(options)) return outJson(result);
      if (!result.ports.length) return void process.stdout.write(`No ports allowed. Allow one with \`cohub machine allow-port <port> -m ${name}\`\n`);
      for (const item of result.ports) process.stdout.write(`${item.port}  ${item.url}\n`);
    });

  cmd
    .command("folders [path]")
    .description("List the folders a machine allows, or the subfolders of one")
    .option("-m, --machine <name>", "Another machine: yours, or <owner>/<name> shared with you")
    .option("-a, --all", "Any folder of your own machine, not only allowed ones")
    .option("--json", "JSON output")
    .action(async (path: string | undefined, options: { machine?: string; all?: boolean; json?: boolean }) => {
      const name = options.machine ?? await localMachineName();
      const listing = await createClient().machines.folders(name, path, { all: options.all }).catch(handleHttp);
      if (jsonRequested(options)) return outJson(listing);
      if (!listing.path && !listing.folders.length) return void process.stdout.write(`${name} allows no folders yet. Allow one with \`cohub machine allow <dir> -m ${name}\`\n`);
      for (const folder of listing.folders) process.stdout.write(`${folder.path}\n`);
    });

  cmd
    .command("allow [dir]")
    .description("Let Cohub serve this folder of this computer, and everything in it")
    .option("-m, --machine <name>", "Another of your machines; dir is then an absolute path on it")
    .action(async (dir: string | undefined, options: { machine?: string }) => {
      if (options.machine) {
        const { path } = await createClient().machines.allowFolder(options.machine, dir ?? "").catch(handleHttp);
        return ok(`Allowed ${path} on ${options.machine}`);
      }
      const root = await localFolder(dir);
      allowMachineRoot(requireLocalMachine(), root);
      ok(`Allowed ${root}`);
    });

  cmd
    .command("disallow [dir]")
    .description("Stop allowing a folder; Spaces served from inside it go offline")
    .action(async (dir: string | undefined) => {
      const config = requireLocalMachine();
      const root = await realpath(resolve(dir ?? process.cwd())).catch(() => resolve(dir ?? process.cwd()));
      if (!disallowMachineRoot(config, root)) error(`${root} is not an allowed folder`, `Allowed: ${config.roots.join(", ") || "none"}`);
      ok(`No longer allowed: ${root}`);
    });

  cmd
    .command("serve [dir]")
    .description("Serve a folder of this computer as a Space")
    .option("-s, --space <space>", "Serve an existing local Space: ID, slug, or username/slug")
    .option("--name <name>", "Name of the new Space")
    .option("-m, --machine <name>", "Serve from another machine, yours or <owner>/<name> shared with you; dir is then an absolute path on it")
    .option("--json", "JSON output")
    .action(async (dir: string | undefined, options: { space?: string; name?: string; machine?: string; json?: boolean }) => {
      const remote = Boolean(options.machine);
      const client = createClient();
      let folder: string | null = null;
      if (!options.machine) {
        const local = requireLocalMachine();
        folder = await localFolder(dir);
        // Serving a folder from this computer is the consent to serve it.
        allowMachineRoot(local, folder);
      }
      const machine = await findReachable(options.machine ?? await localMachineName());
      const root = normalizeMachineRoot(options.machine ? dir ?? "" : folder ?? "", machine.os);
      if (!root) error("Give the folder's absolute path on that machine");
      const existing = machine.spaces.find((space) => space.root === root);
      if (existing && !options.space) {
        if (jsonRequested(options)) return outJson({ spaceId: existing.id, root, machine: machine.name });
        ok(`${machine.name} already serves ${root}\n    ${runtimeWebUrl(existing.id)}`);
        return;
      }
      const identity = currentIdentityKey();
      const linked = !options.space && !remote && identity && folder ? await getRuntimeSpaceBinding(folder, identity).catch(() => null) : null;
      let spaceId: string;
      if (options.space) {
        spaceId = await resolveSpaceRef(options.space).catch(handleHttp);
        await client.machines.serve(machine.name, spaceId, root).catch(handleHttp);
      } else if (linked) {
        spaceId = linked.spaceId;
        await client.machines.serve(machine.name, spaceId, root).catch(handleHttp);
      } else {
        // Creating and binding in one request leaves no empty Space behind if the folder can't be served.
        spaceId = (await client.spaces.create({
          name: options.name?.trim() || machineBasename(root, machine.os) || "Workspace",
          config: { sandbox: { provider: "local" } },
          machine: { name: machine.name, root },
        }).catch(handleHttp)).space.id;
      }
      if (jsonRequested(options)) return outJson({ spaceId, root, machine: machine.name });
      ok(`${machine.name} serves ${root}\n    ${runtimeWebUrl(spaceId)}`);
      if ("owner" in machine) {
        process.stdout.write(`  ${machine.name} serves only folders it allows; if it refuses, ask ${userLabel(machine.owner)} to run \`cohub machine allow ${root}\` on it\n`);
      }
    });

  cmd
    .command("unserve [dir]")
    .description("Stop serving a folder; its Space stays, offline")
    .option("-s, --space <space>", "The Space instead of its folder")
    .option("-m, --machine <name>", "Another machine: yours, or <owner>/<name> shared with you")
    .action(async (dir: string | undefined, options: { space?: string; machine?: string }) => {
      const machine = await findReachable(options.machine ?? await localMachineName());
      const spaceId = options.space ? await resolveSpaceRef(options.space).catch(handleHttp) : null;
      const folder = spaceId ? null : options.machine ? dir ?? "" : await realpath(resolve(dir ?? process.cwd())).catch(() => resolve(dir ?? process.cwd()));
      const root = folder === null ? null : normalizeMachineRoot(folder, machine.os) ?? (options.machine ? null : folder);
      if (!spaceId && !root) error("Give the folder's absolute path on that machine");
      const space = machine.spaces.find((item) => item.id === spaceId || item.root === root);
      if (!space) error(`${machine.name} does not serve ${spaceId ?? root}`);
      await createClient().machines.unserve(machine.name, space.id).catch(handleHttp);
      ok(`${machine.name} no longer serves ${space.root}`);
    });

  cmd
    .command("share <name> <username>")
    .description("Let a user serve their Spaces from a machine's allowed folders and run commands on it, as <your username>/<name>")
    .option("-y, --yes", "Share without asking")
    .action(async (name: string, username: string, options: { yes?: boolean }) => {
      const handle = username.trim().replace(/^@/, "");
      await findOwned(name);
      await consentToSharing(name, handle, options.yes);
      const result = await createClient().machines.share(name, handle).catch(handleHttp);
      const shared = result.machines.find((item) => item.name === name)?.grants.length ?? 1;
      ok(`Shared ${name} with @${handle} · now shared with ${shared}`);
    });

  cmd
    .command("unshare <name> <username>")
    .description("Stop sharing a machine with a user; their Spaces on it stay, offline")
    .action(async (name: string, username: string) => {
      const machine = await findOwned(name);
      const handle = username.trim().replace(/^@/, "").toLowerCase();
      const grant = machine.grants.find((item) => item.user.username?.toLowerCase() === handle || item.user.id === username);
      if (!grant) error(`${name} is not shared with ${username}`, `Shared with: ${machine.grants.map((item) => userLabel(item.user)).join(", ") || "nobody"}`);
      await createClient().machines.unshare(name, grant.user.id).catch(handleHttp);
      ok(`Stopped sharing ${name} with ${userLabel(grant.user)}`);
    });

  cmd
    .command("leave <name>")
    .description("Remove a machine someone shared with you (named <owner>/<name>); your Spaces on it stay, offline")
    .action(async (name: string) => {
      await createClient().machines.leave(name).catch(handleHttp);
      ok(`Left ${name}`);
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
        try {
          removeService();
        } catch (err) {
          process.stderr.write(`Could not remove the login service: ${err instanceof Error ? err.message : String(err)}\n`);
        }
        forgetLocalMachine();
      }
      ok(`Removed ${name}`);
    });
}
