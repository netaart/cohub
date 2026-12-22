import { accessSync, constants } from "node:fs";
import { resolve } from "node:path";
import type { Command } from "commander";
import { ensureSandboxdBinary } from "../commands/sandboxd-binary.js";
import { error, json, jsonRequested, ok } from "../output.js";
import { type BackgroundMachine, machineLogPath, machineLogSize, runningMachinePid } from "./local.js";
import { installService, readService, serviceDefinition, serviceTarget, enableAtBoot, uninstallService } from "./service-platform.js";
import { cancelService, pairingKey, serviceArgv, serviceProfile, superviseMachine, supervisorState } from "./service-runner.js";

type Confirm = (notice: string, question: string, yes: boolean | undefined) => Promise<void>;

/** Only this computer's user may change what starts at login, not a Chat's command. */
export const serviceAllowed = () => !process.env.COHUB_EXECUTION_TOKEN;

function requireSandboxd(path: string) {
  const binary = resolve(path);
  accessSync(binary, constants.X_OK);
  if (!/sandboxd/i.test(binary)) throw new Error("Use a binary named sandboxd so `cohub machine down` can identify it");
  return binary;
}

const whenItStarts = (atBoot: boolean) => atBoot ? "when this computer starts" : "when you sign in to this computer";

/** Whether the login service serves this pairing. */
export function serviceInstalled(): boolean {
  try {
    return readService(serviceTarget(serviceProfile()))?.includes(pairingKey()) ?? false;
  } catch {
    return false;
  }
}

/** Starts the machine as a login service, replacing one an earlier pairing or CLI left. */
export async function startService(path: string): Promise<{ machine: BackgroundMachine; starts: string }> {
  const profile = serviceProfile();
  const target = serviceTarget(profile);
  const argv = serviceArgv(profile, pairingKey(), requireSandboxd(path));
  const existing = readService(target);
  if (existing && existing !== serviceDefinition(target, argv)) uninstallService(target);
  if (supervisorState() === "refused") cancelService(true);
  const logOffset = machineLogSize();
  await installService(target, argv);
  const deadline = Date.now() + 10_000;
  let ran = false;
  return {
    starts: whenItStarts(enableAtBoot(target)),
    machine: {
      logOffset,
      exitCode: () => {
        const state = supervisorState();
        if (state === "refused") return 3;
        if (state === "running") ran = true;
        return state === "stopped" && (ran || Date.now() > deadline) ? null : undefined;
      },
    },
  };
}

/** Removes the login service along with this computer's pairing. */
export function removeService() {
  uninstallService(serviceTarget(serviceProfile()));
  cancelService(true);
}

async function install(confirm: Confirm, yes?: boolean) {
  if (!serviceAllowed()) throw new Error("Install from a local terminal without COHUB_EXECUTION_TOKEN");
  const profile = serviceProfile();
  const target = serviceTarget(profile);
  const key = pairingKey();
  if (supervisorState() === "refused") throw new Error("Cohub stopped this machine. Check `cohub machine status`, then uninstall the service before installing again");
  await confirm("Cohub will start now, and again after this computer restarts. Anyone with command access to this machine can run commands as you, not just in allowed folders.", "Install the machine service?", yes);
  const binary = requireSandboxd(await ensureSandboxdBinary());
  if (pairingKey() !== key) throw new Error("Pairing changed during installation; try again");
  const manual = supervisorState() !== "running" && runningMachinePid();
  await installService(target, serviceArgv(profile, key, binary));
  ok(`Installed ${target.manager} service, which starts ${whenItStarts(enableAtBoot(target))}. ${manual ? "It takes over from the current background process then." : "Check `cohub machine service status` for startup."}`);
}

function status(options: { json?: boolean }) {
  const target = serviceTarget(serviceProfile());
  const definition = readService(target);
  let state = definition ? supervisorState() : "not installed";
  if (definition) {
    try {
      if (!definition.includes(pairingKey())) state = "pairing changed";
    } catch {
      state = "pairing unavailable";
    }
  }
  const pid = state === "running" ? runningMachinePid() : null;
  if (state === "running" && !pid) state = "waiting";
  const log = machineLogPath();
  if (jsonRequested(options)) return json({ manager: target.manager, path: target.path, installed: Boolean(definition), state, pid, log });
  process.stdout.write(`${target.manager}: ${state}${pid ? ` (pid ${pid})` : ""}\n${definition ? `  Service  ${target.path}\n  Logs     ${log}\n` : ""}`);
}

function uninstall() {
  removeService();
  ok("Machine service uninstalled. Pairing and allowed folders are unchanged. `cohub machine up -d` serves without it");
}

function guarded<Args extends unknown[]>(action: (...args: Args) => void | Promise<void>) {
  return async (...args: Args) => {
    try {
      await action(...args);
    } catch (err) {
      error(err instanceof Error ? err.message : String(err));
    }
  };
}

export function registerMachineService(machine: Command, confirm: Confirm) {
  const service = machine.command("service").description("Start this paired machine automatically, as `machine up` sets up");
  machine.hook("preAction", (_, action) => {
    if (action.parent === machine && action.name() === "down") cancelService();
  });
  service.command("install").description("Start now and at login as this user, with this machine's command and file access")
    .option("-y, --yes", "Install without asking")
    .action(guarded((options: { yes?: boolean }) => install(confirm, options.yes)));
  service.command("status").description("Show the local service and its sandboxd process").option("--json", "JSON output")
    .action(guarded(status));
  service.command("uninstall").description("Stop the service and disable automatic startup without unpairing")
    .action(guarded(uninstall));
  service.command("run <profile> <key> <binary>", { hidden: true }).action(guarded(superviseMachine));
}
