import { createHash } from "node:crypto";
import { mkdirSync, renameSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { packagePath } from "../package-paths.js";

const ENTRY = packagePath("bin", "cohub.js");

/**
 * Puts this Runtime's own `cohub` last on PATH, so what it runs can always call the CLI while a
 * `cohub` already on PATH (a global install that updates itself) still comes first.
 */
export function appendCliToPath(
  env: NodeJS.ProcessEnv = process.env,
  node = process.execPath,
  entry = ENTRY,
  platform: NodeJS.Platform = process.platform,
): string {
  const windows = platform === "win32";
  const pathDelimiter = windows ? ";" : ":";
  const home = (windows ? env.USERPROFILE : env.HOME) || homedir();
  const dir = join(home, ".cache", "cohub", "cli", createHash("sha256").update(`${node}\0${entry}`).digest("hex").slice(0, 12));
  const script = windows
    ? `@"${node}" "${entry}" %*\r\n`
    : `#!/bin/sh\nexec ${quote(node)} ${quote(entry)} "$@"\n`;
  mkdirSync(dir, { recursive: true });
  const file = join(dir, windows ? "cohub.cmd" : "cohub");
  const temporary = `${file}.${process.pid}`;
  writeFileSync(temporary, script, { mode: 0o755 });
  renameSync(temporary, file);
  const pathKey = windows
    ? (Object.keys(env).find((key) => key.toLowerCase() === "path" && env[key] !== undefined) ?? "PATH")
    : "PATH";
  if (windows) {
    for (const key of Object.keys(env)) {
      if (key !== pathKey && key.toLowerCase() === "path") delete env[key];
    }
  }
  const path = env[pathKey]?.split(pathDelimiter).filter((item) => item && dirname(item) !== dirname(dir)) ?? [];
  if (!path.includes(dir)) env[pathKey] = [...path, dir].join(pathDelimiter);
  return dir;
}

const quote = (value: string) => `'${value.replaceAll("'", `'\\''`)}'`;
