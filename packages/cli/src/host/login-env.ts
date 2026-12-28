import { execFile } from "node:child_process";
import { randomUUID } from "node:crypto";
import { userInfo } from "node:os";
import { delimiter } from "node:path";

const TIMEOUT_MS = 10_000;
// Cohub settings come from the host, never from the user's shell.
const SCOPED = /^(COHUB_.*|ENV)$/;
// Service-configured display and session sockets (such as a virtual display drop-in) take precedence over shell defaults.
const SERVICE_OWNED = /^(DISPLAY|XAUTHORITY|WAYLAND_DISPLAY|DBUS_SESSION_BUS_ADDRESS|XDG_RUNTIME_DIR)$/;
// Ephemeral variables produced by the probe shell itself.
const TRANSIENT = /^(?:_|SHLVL|PWD|OLDPWD|BASH_EXECUTION_STRING|ZSH_EXECUTION_STRING|GPG_TTY)$/;

const quote = (value: string) => `'${value.replaceAll("'", `'\\''`)}'`;

function resolveShell(base: NodeJS.ProcessEnv, platform: NodeJS.Platform): string {
  if (base.SHELL) return base.SHELL;
  try {
    const info = userInfo();
    if ((!base.HOME || info.homedir === base.HOME) && info.shell && !/(?:^|\/)(?:nologin|false)$/.test(info.shell)) {
      return info.shell;
    }
  } catch {
    // Fall back when passwd lookup is unavailable.
  }
  return platform === "darwin" ? "/bin/zsh" : "/bin/sh";
}

function mergePath(preferred: string | undefined, fallback: string | undefined): string | undefined {
  const parts = [
    ...(preferred?.split(delimiter) ?? []),
    ...(fallback?.split(delimiter) ?? []),
  ].filter(Boolean);
  return parts.length > 0 ? [...new Set(parts)].join(delimiter) : undefined;
}

export async function loginShellEnv(base: NodeJS.ProcessEnv = process.env, platform = process.platform): Promise<NodeJS.ProcessEnv | null> {
  if (platform === "win32") return { ...base };
  const shell = resolveShell(base, platform);
  const prefix = randomUUID();
  const suffix = randomUUID();
  const mark = `${prefix}${suffix}`;
  // Assemble the marker at runtime so the literal delimiter never appears in $_ or *_EXECUTION_STRING.
  const script = `const m=${JSON.stringify(prefix)}+${JSON.stringify(suffix)};process.stdout.write(m+JSON.stringify(process.env)+m)`;
  const command = `${quote(process.execPath)} -e ${quote(script)}`;
  const output = await new Promise<string | null>((resolve) => {
    const child = execFile(shell, ["-l", "-i", "-c", command], {
      encoding: "utf8",
      timeout: TIMEOUT_MS,
      maxBuffer: 4 * 1024 * 1024,
      env: base,
    }, (_error, stdout) => resolve(typeof stdout === "string" ? stdout : null));
    child.stdin?.end();
  });
  const json = output?.split(mark)[1];
  if (!json) return null;
  try {
    const shellEnv = JSON.parse(json) as NodeJS.ProcessEnv;
    const inherited = Object.fromEntries(
      Object.entries(shellEnv).filter(([key]) => !SCOPED.test(key) && !TRANSIENT.test(key)),
    );
    const preserved = Object.fromEntries(
      Object.entries(base).filter(([key, value]) => value !== undefined && (SCOPED.test(key) || SERVICE_OWNED.test(key))),
    );
    const merged: NodeJS.ProcessEnv = { ...inherited, ...preserved };
    const path = mergePath(inherited.PATH, base.PATH);
    if (path !== undefined) merged.PATH = path;
    return merged;
  } catch {
    return null;
  }
}
