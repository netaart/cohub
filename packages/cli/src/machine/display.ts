import { writeFile } from "node:fs/promises";
import type { Command } from "commander";
import { createClient } from "../client.js";
import { error, handleHttp, ok } from "../output.js";
import { ensureSandboxdBinary } from "../commands/sandboxd-binary.js";
import { allowDisplay, askDesktopForScreen, denyDisplay, type MachineConfig } from "./local.js";

export function registerMachineDisplay(cmd: Command, local: () => MachineConfig, confirm: (notice: string, question: string, yes: undefined) => Promise<void>) {
  const display = cmd.command("display").description("View and control your computer's primary screen");

  display.command("enable").description("Allow the owner to view and control this screen, as pairing does").action(async () => {
    if (!process.stdin.isTTY || !process.stdout.isTTY || process.env.COHUB_EXECUTION_TOKEN) error("Enable screen control in a local interactive terminal");
    const { machineId, name } = local();
    await confirm(`The Cohub owner of ${name} can see this screen, click and type as you until you turn this off.`, "Allow screen control?", undefined);
    if (!askDesktopForScreen(await ensureSandboxdBinary())) error("This desktop did not share its screen");
    allowDisplay(machineId);
    ok("Screen control enabled. Turn it off with `cohub machine display disable`");
  });

  display.command("disable").description("Stop screen access on this computer now").action(() => {
    denyDisplay();
    ok("Screen control disabled");
  });

  display.command("snapshot <machine> <file>").description("Save a JPEG to a new file").action(async (name: string, file: string) => {
    const shot = await createClient().machines.displaySnapshot(name).catch(handleHttp);
    await writeFile(file, new Uint8Array(await shot.arrayBuffer()), { flag: "wx", mode: 0o600 }).catch(handleHttp);
    ok(`Saved ${file}`);
  });

  display.command("click <machine> <x> <y>").description("Click at normalized coordinates (0..1 from top left)").action(async (name: string, x: string, y: string) => {
    if (![x, y].every((value) => value.trim() && Number(value) >= 0 && Number(value) <= 1)) error("x and y must be between 0 and 1");
    await createClient().machines.displayInput(name, { type: "click", x: Number(x), y: Number(y) }).catch(handleHttp);
    ok("Click sent");
  });

  display.command("text <machine> <text>").description("Type into the focused field").action(async (name: string, text: string) => {
    await createClient().machines.displayInput(name, { type: "text", text }).catch(handleHttp);
    ok("Text sent");
  });
}
