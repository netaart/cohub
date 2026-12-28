import { spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { userInfo } from "node:os";
import { delimiter, resolve as resolvePath } from "node:path";

const TIMEOUT_MS = 10_000;
const KILL_GRACE_MS = 500;
const MAX_BUFFER = 4 * 1024 * 1024;
// Cohub settings come from the host, never from the user's shell.
const SCOPED = /^(COHUB_.*|ENV)$/;
// Service-configured identity, display, and session variables take precedence over shell defaults.
const SERVICE_OWNED = /^(HOME|XDG_CONFIG_HOME|DISPLAY|XAUTHORITY|WAYLAND_DISPLAY|DBUS_SESSION_BUS_ADDRESS|XDG_RUNTIME_DIR)$/;
// Ephemeral variables produced by the probe shell itself.
const TRANSIENT = /^(?:_|SHLVL|PWD|OLDPWD|BASH_EXECUTION_STRING|ZSH_EXECUTION_STRING|GPG_TTY)$/;
const NON_LOGIN_SHELL = /(?:^|\/)(?:nologin|false)$/;

const quote = (value: string) => `'${value.replaceAll("'", `'\\''`)}'`;

function usableShell(shell: string | undefined | null): string | null {
  return shell && !NON_LOGIN_SHELL.test(shell) ? shell : null;
}

function resolveShell(base: NodeJS.ProcessEnv, platform: NodeJS.Platform): string {
  const configured = usableShell(base.SHELL);
  if (configured) return configured;
  try {
    const info = userInfo();
    const sameHome = !base.HOME || resolvePath(info.homedir) === resolvePath(base.HOME);
    const passwdShell = sameHome ? usableShell(info.shell) : null;
    if (passwdShell) return passwdShell;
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

function killGroup(pid: number | undefined, signal: NodeJS.Signals) {
  if (!pid) return;
  try {
    process.kill(-pid, signal);
  } catch {
    try {
      process.kill(pid, signal);
    } catch {
      // Process already exited.
    }
  }
}

export type LoginShellEnvOptions = {
  platform?: NodeJS.Platform;
  signal?: AbortSignal;
  timeoutMs?: number;
};

export async function loginShellEnv(
  base: NodeJS.ProcessEnv = process.env,
  platformOrOptions: NodeJS.Platform | LoginShellEnvOptions = process.platform,
): Promise<NodeJS.ProcessEnv | null> {
  const options = typeof platformOrOptions === "string" ? { platform: platformOrOptions } : platformOrOptions;
  const platform = options.platform ?? process.platform;
  const timeoutMs = options.timeoutMs ?? TIMEOUT_MS;
  if (platform === "win32") return { ...base };
  if (options.signal?.aborted) return null;

  const shell = resolveShell(base, platform);
  const prefix = randomUUID();
  const suffix = randomUUID();
  const mark = `${prefix}${suffix}`;
  // Assemble the marker at runtime so the literal delimiter never appears in $_ or *_EXECUTION_STRING.
  const script = `const m=${JSON.stringify(prefix)}+${JSON.stringify(suffix)};process.stdout.write(m+JSON.stringify(process.env)+m)`;
  const command = `${quote(process.execPath)} -e ${quote(script)}`;
  // Strip SCOPED vars from the probe (POSIX `sh -i` executes $ENV as a script) and expose the resolved SHELL.
  const probeEnv: NodeJS.ProcessEnv = {
    ...Object.fromEntries(Object.entries(base).filter(([key]) => !SCOPED.test(key))),
    SHELL: shell,
  };

  const output = await new Promise<string | null>((resolve) => {
    let settled = false;
    let stdout = "";
    let bytes = 0;
    let cancelled = false;
    let killTimer: NodeJS.Timeout | undefined;
    const child = spawn(shell, ["-l", "-i", "-c", command], {
      env: probeEnv,
      stdio: ["ignore", "pipe", "ignore"],
      detached: true,
    });
    const groupAlive = (pid: number | undefined) => {
      if (!pid) return false;
      try {
        process.kill(-pid, 0);
        return true;
      } catch (err) {
        return (err as NodeJS.ErrnoException).code === "EPERM";
      }
    };
    const finish = (value: string | null) => {
      if (settled) return;
      settled = true;
      clearTimeout(deadline);
      options.signal?.removeEventListener("abort", cancel);
      child.stdout?.destroy();
      resolve(value);
    };
    const terminate = () => {
      if (cancelled) return;
      cancelled = true;
      const pid = child.pid;
      killGroup(pid, "SIGTERM");
      // Keep the escalation timer referenced while the process group is still alive so shutdown cannot exit before SIGKILL.
      killTimer = setTimeout(() => {
        killTimer = undefined;
        if (!pid) return;
        try {
          process.kill(-pid, "SIGKILL");
        } catch {
          // Process group already exited.
        }
      }, KILL_GRACE_MS);
    };
    const cancel = () => {
      terminate();
      finish(null);
    };
    const deadline = setTimeout(cancel, timeoutMs);
    deadline.unref();
    options.signal?.addEventListener("abort", cancel, { once: true });

    child.stdout?.setEncoding("utf8");
    child.stdout?.on("data", (chunk: string) => {
      bytes += Buffer.byteLength(chunk);
      if (bytes > MAX_BUFFER) {
        cancel();
        return;
      }
      stdout += chunk;
    });
    child.once("error", () => finish(null));
    child.once("exit", () => {
      if (killTimer && !groupAlive(child.pid)) {
        clearTimeout(killTimer);
        killTimer = undefined;
      }
    });
    child.once("close", () => finish(stdout));
  });

  const parts = output?.split(mark);
  const json = parts && parts.length >= 3 ? parts[1] : undefined;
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
