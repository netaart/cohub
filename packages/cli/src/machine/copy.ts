import { randomUUID } from "node:crypto";
import { openAsBlob } from "node:fs";
import { link, lstat, open, unlink } from "node:fs/promises";
import { homedir } from "node:os";
import { basename, dirname, join } from "node:path";
import { pipeline } from "node:stream/promises";
import type { Command } from "commander";
import { createClient } from "../client.js";
import { handleHttp, json, jsonRequested, ok } from "../output.js";

function remote(value: string) {
  if (process.platform === "win32" && /^[a-z]:[\\/]/i.test(value)) return null;
  const match = /^((?:@?[^/:\\]+\/)?[a-z0-9-]+):(.+)$/.exec(value);
  return match ? { name: match[1]!, file: match[2]! } : null;
}

function local(value: string) {
  return value.startsWith("~/") ? join(homedir(), value.slice(2)) : value;
}

export async function copyMachineFile(source: string, destination: string) {
  const from = remote(source);
  const to = remote(destination);
  if (Boolean(from) === Boolean(to)) throw new Error("Give one local path and one machine:path, e.g. cohub machine cp ./notes studio:~/work/notes");
  const { machines } = createClient();
  if (to) {
    const input = local(source);
    if (!(await lstat(input)).isFile()) throw new Error(`Not a regular file: ${input}`);
    const file = /[\\/]$/.test(to.file) ? to.file + basename(input) : to.file;
    const blob = await openAsBlob(input);
    await machines.upload(to.name, file, blob);
    return { source, destination: `${to.name}:${file}`, bytes: blob.size };
  }
  if (!from) throw new Error("Missing source machine");
  let output = local(destination);
  const existing = await lstat(output).catch((err: NodeJS.ErrnoException) => {
    if (err.code !== "ENOENT") throw err;
    return null;
  });
  if (existing?.isDirectory()) {
    const leaf = from.file.split(/[\\/]/).at(-1);
    if (!leaf || leaf === "." || leaf === "..") throw new Error("Give a machine file name");
    output = join(output, leaf);
  } else if (existing) {
    throw new Error(`Destination already exists: ${output}`);
  }
  const temp = join(dirname(output), `.cohub-transfer-${randomUUID()}`);
  const handle = await open(temp, "wx", 0o600);
  try {
    const response = await machines.download(from.name, from.file);
    const stream = handle.createWriteStream();
    await pipeline(response.body!, stream);
    await link(temp, output);
    return { source, destination: output, bytes: stream.bytesWritten };
  } finally {
    await handle.close();
    await unlink(temp);
  }
}

export function registerMachineCopy(cmd: Command) {
  cmd.command("cp <source> <destination>")
    .description("Copy one file without overwriting. Use machine:~/path or owner/machine:/path on one side")
    .option("--json", "JSON output")
    .action(async (source: string, destination: string, options: { json?: boolean }) => {
      const result = await copyMachineFile(source, destination).catch(handleHttp);
      if (jsonRequested(options)) return json(result);
      ok(`Copied ${result.bytes} bytes to ${result.destination}`);
    });
}
