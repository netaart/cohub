import { readFile } from "node:fs/promises";
import { SPACE_ENV_SECRET_MIN_LENGTH } from "@neta-art/cohub";
import { Option, type Command } from "commander";
import { createClient } from "../client.js";
import { formatBytes } from "./space-files.js";
import { error, handleHttp, json as outJson, jsonRequested, ok, table } from "../output.js";
import { readSecret } from "../secret-input.js";
import { resolveSpace } from "../space.js";

type EnvOptions = { json?: boolean; fromFile?: string; secret?: boolean; plain?: boolean };

const KINDS = ["secret", "plain"] as const;
const kind = (secret?: boolean) => (secret ? "secret" : "plain");

const size = (value: string) => Buffer.byteLength(value, "utf8");

export function registerSpaceEnv(spacesCmd: Command, deps: { createClient?: typeof createClient } = {}): void {
  const client = () => (deps.createClient ?? createClient)();
  const envCmd = spacesCmd.command("env").description("Env vars set on every process the Space runs");

  envCmd
    .command("ls")
    .alias("list")
    .description("List env names, kinds and sizes")
    .option("--json", "Output as JSON")
    .action(async (opts: EnvOptions) => {
      const spaceId = await resolveSpace(spacesCmd);
      try {
        const rows = (await client().space(spaceId).env.list()).env.map((entry) => ({ name: entry.name, secret: entry.secret === true, bytes: size(entry.value) }));
        if (jsonRequested(opts)) return outJson(rows);
        table(rows.map((row) => ({ name: row.name, kind: kind(row.secret), size: formatBytes(row.bytes) })), [
          { key: "name", label: "Name" },
          { key: "kind", label: "Kind" },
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
    .addOption(new Option("--secret", "Hide the value from the Agent's command output (default for a new env)").conflicts("plain"))
    .addOption(new Option("--plain", "Never hide the value, e.g. a port or a model name"))
    .option("--json", "Output as JSON")
    .action(async (name: string, opts: EnvOptions) => {
      const spaceId = await resolveSpace(spacesCmd);
      const value = opts.fromFile
        ? await readFile(opts.fromFile, "utf8").catch((e: unknown) => error(`Cannot read ${opts.fromFile}`, e instanceof Error ? e.message : String(e)))
        : await readSecret(`Value for ${name}`, { trim: false });
      try {
        const { env } = client().space(spaceId);
        const stored = opts.secret || opts.plain ? null : (await env.list()).env.find((entry) => entry.name === name);
        const secret = opts.plain ? false : stored ? stored.secret === true : true;
        if (secret && value.trim().length < SPACE_ENV_SECRET_MIN_LENGTH) {
          return error(`A secret needs at least ${SPACE_ENV_SECRET_MIN_LENGTH} characters`, "Use --plain for a shorter value");
        }
        await env.update(name, stored ? { value } : { value, secret });
        if (jsonRequested(opts)) return outJson({ name, secret, bytes: size(value) });
        ok(`Set ${kind(secret)} ${name} (${formatBytes(size(value))})`);
      } catch (e: unknown) {
        handleHttp(e);
      }
    });

  envCmd
    .command("mark <name> <kind>")
    .description(`Change an env's kind without its value: ${KINDS.join(" or ")}`)
    .option("--json", "Output as JSON")
    .action(async (name: string, value: string, opts: EnvOptions) => {
      if (!KINDS.some((item) => item === value)) return error(`Unknown kind: ${value}`, `Use ${KINDS.join(" or ")}`);
      const spaceId = await resolveSpace(spacesCmd);
      const secret = value === "secret";
      try {
        await client().space(spaceId).env.update(name, { secret });
        if (jsonRequested(opts)) return outJson({ name, secret });
        ok(`${name} is ${secret ? "a secret" : "plain"}`);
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
