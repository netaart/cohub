import { readFile } from "node:fs/promises";
import type { Command } from "commander";
import { createClient } from "../client.js";
import { formatBytes } from "./space-files.js";
import { error, handleHttp, json as outJson, jsonRequested, ok, table } from "../output.js";
import { readSecret } from "../secret-input.js";
import { resolveSpace } from "../space.js";

type EnvOptions = { json?: boolean; fromFile?: string };

const size = (value: string) => Buffer.byteLength(value, "utf8");

export function registerSpaceEnv(spacesCmd: Command, deps: { createClient?: typeof createClient } = {}): void {
  const client = () => (deps.createClient ?? createClient)();
  const envCmd = spacesCmd.command("env").description("Env vars set on every process the Space runs");

  envCmd
    .command("ls")
    .alias("list")
    .description("List env names and sizes")
    .option("--json", "Output as JSON")
    .action(async (opts: EnvOptions) => {
      const spaceId = await resolveSpace(spacesCmd);
      try {
        const rows = (await client().space(spaceId).env.list()).env.map((entry) => ({ name: entry.name, bytes: size(entry.value) }));
        if (jsonRequested(opts)) return outJson(rows);
        table(rows.map((row) => ({ name: row.name, size: formatBytes(row.bytes) })), [
          { key: "name", label: "Name" },
          { key: "size", label: "Size" },
        ]);
      } catch (e: unknown) {
        handleHttp(e);
      }
    });

  envCmd
    .command("set <name>")
    .description("Create or replace an env; the value is read from stdin, a prompt, or --from-file")
    .option("--from-file <path>", "Use a file's content as the value, e.g. a kubeconfig")
    .option("--json", "Output as JSON")
    .action(async (name: string, opts: EnvOptions) => {
      const spaceId = await resolveSpace(spacesCmd);
      const value = opts.fromFile
        ? await readFile(opts.fromFile, "utf8").catch((e: unknown) => error(`Cannot read ${opts.fromFile}`, e instanceof Error ? e.message : String(e)))
        : await readSecret(`Value for ${name}`, { trim: false });
      try {
        await client().space(spaceId).env.update(name, value);
        if (jsonRequested(opts)) return outJson({ name, bytes: size(value) });
        ok(`Set ${name} (${formatBytes(size(value))})`);
      } catch (e: unknown) {
        handleHttp(e);
      }
    });

  envCmd
    .command("rm <name>")
    .alias("remove")
    .description("Remove an env")
    .option("--json", "Output as JSON")
    .action(async (name: string, opts: EnvOptions) => {
      const spaceId = await resolveSpace(spacesCmd);
      try {
        await client().space(spaceId).env.remove(name);
        if (jsonRequested(opts)) return outJson({ name, removed: true });
        ok(`Removed ${name}`);
      } catch (e: unknown) {
        handleHttp(e);
      }
    });
}
