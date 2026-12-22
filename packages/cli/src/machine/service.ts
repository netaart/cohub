import { accessSync, constants } from "node:fs";
import { resolve } from "node:path";
import type { Command } from "commander";
import { ensureSandboxdBinary } from "../commands/sandboxd-binary.js";
import { error, json, jsonRequested, ok } from "../output.js";
import { machineLogPath, runningMachinePid } from "./local.js";
import { installService, readService, serviceTarget, uninstallService } from "./service-platform.js";
import { cancelService, pairingKey, serviceArgv, serviceProfile, superviseMachine, supervisorState } from "./service-runner.js";

type Confirm = (notice: string, question: string, yes: boolean | undefined) => Promise<void>;

async function install(confirm: Confirm, yes?: boolean) {
  if (process.env.COHUB_EXECUTION_TOKEN) throw new Error("Install from a local terminal without COHUB_EXECUTION_TOKEN");
  const profile = serviceProfile();
  const target = serviceTarget(profile);
  const key = pairingKey();
  if (supervisorState() === "refused") throw new Error("Cohub stopped this machine. Check `cohub machine status`, then uninstall the service before installing again");
  await confirm("Cohub will start now and at each user login. Anyone with command access to this machine can run commands as you, not just in allowed folders.", "Install the machine service?", yes);
  const binary = resolve(await ensureSandboxdBinary());
  accessSync(binary, constants.X_OK);
  if (!/sandboxd/i.test(binary)) throw new Error("Use a binary named sandboxd so `cohub machine down` can identify it");
  if (pairingKey() !== key) throw new Error("Pairing changed during installation; try again");
  const manual = supervisorState() !== "running" && runningMachinePid();
  await installService(target, serviceArgv(profile, key, binary));
  ok(`Installed ${target.manager} service for this user. ${manual ? "The current background process stays unmanaged until next login." : "Check `cohub machine service status` for startup."}`);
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
  uninstallService(serviceTarget(serviceProfile()));
  cancelService(true);
  ok("Machine service uninstalled. Pairing and allowed folders are unchanged");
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
  const service = machine.command("service").description("Automatically serve this paired machine at user login");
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
