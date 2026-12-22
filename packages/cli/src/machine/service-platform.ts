import { execFileSync, spawn } from "node:child_process";
import { lstatSync, mkdirSync, readFileSync, unlinkSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join, win32 } from "node:path";

export function serviceTarget(profile: string, platform = process.platform, home = homedir(), env = process.env) {
  const label = `live.cohub.${profile}`;
  switch (platform) {
    case "linux": {
      const dir = env.XDG_CONFIG_HOME || join(home, ".config");
      if (!dir.startsWith("/")) throw new Error("XDG_CONFIG_HOME must be absolute");
      const name = `${label}.service`;
      return { manager: "systemd", name, path: join(dir, "systemd/user", name) } as const;
    }
    case "darwin":
      return { manager: "launchd", name: label, path: join(home, "Library/LaunchAgents", `${label}.plist`) } as const;
    case "win32": {
      const dir = env.APPDATA;
      if (!dir || !win32.isAbsolute(dir)) throw new Error("APPDATA must point to your roaming profile");
      return { manager: "startup", name: label, path: win32.join(dir, "Microsoft/Windows/Start Menu/Programs/Startup", `${label}.cmd`) } as const;
    }
    default:
      throw new Error(`Machine services are not supported on ${platform}`);
  }
}

type Target = ReturnType<typeof serviceTarget>;
const marker = "Managed by cohub machine service";
function header(target: Target) {
  if (target.manager === "launchd") return `<?xml version="1.0" encoding="UTF-8"?>\n<!-- ${marker} -->\n`;
  return target.manager === "startup" ? `@rem ${marker}\r\n` : `# ${marker}\n`;
}

export function serviceDefinition(target: Target, argv: string[]) {
  if (argv.some((arg) => /[\r\n\0]/.test(arg))) throw new Error("Invalid service argument");
  const prefix = header(target);
  switch (target.manager) {
    case "systemd": {
      const quote = (arg: string) => `"${arg.replaceAll("\\", "\\\\").replaceAll('"', '\\"').replaceAll("%", "%%")}"`;
      return `${prefix}[Unit]
Description=Cohub machine

[Service]
ExecStart=:${argv.map(quote).join(" ")}
UMask=0077

[Install]
WantedBy=default.target
`;
    }
    case "launchd": {
      const xml = (arg: string) => arg.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");
      return `${prefix}<plist version="1.0"><dict>
<key>Label</key><string>${xml(target.name)}</string>
<key>ProgramArguments</key><array>
${argv.map((arg) => `<string>${xml(arg)}</string>`).join("\n")}
</array>
<key>RunAtLoad</key><true/>
</dict></plist>
`;
    }
    case "startup":
      if (argv.some((arg) => arg.includes('"'))) throw new Error("Invalid Windows service path");
      return `${prefix}@echo off\r\nsetlocal DisableDelayedExpansion\r\nchcp 65001 >nul\r\nstart "" /min ${argv.map((arg) => `"${arg.replaceAll("%", "%%")}"`).join(" ")}\r\n`;
  }
}

export function readService(target: Target) {
  const info = lstatSync(target.path, { throwIfNoEntry: false });
  if (!info) return null;
  const text = info.isFile() ? readFileSync(target.path, "utf8") : "";
  if (!text.startsWith(header(target))) throw new Error(`Refusing to manage an unrelated file: ${target.path}`);
  return text;
}

function execute(file: string, ...args: string[]) {
  execFileSync(file, args, { stdio: ["ignore", "ignore", "pipe"], timeout: 30_000 });
}

function loaded(domain: string, run: typeof execute) {
  try {
    run("/bin/launchctl", "print", domain);
    return true;
  } catch (err) {
    if ((err as { status?: number }).status === 113) return false;
    throw err;
  }
}

export async function installService(target: Target, argv: string[], run = execute) {
  const definition = serviceDefinition(target, argv);
  const existing = readService(target);
  if (existing && existing !== definition) throw new Error("Service settings changed. Run `cohub machine service uninstall` first");
  if (!existing) {
    mkdirSync(dirname(target.path), { recursive: true, mode: 0o700 });
    writeFileSync(target.path, definition, { flag: "wx", mode: 0o600 });
  }
  let enabling = false;
  try {
    switch (target.manager) {
      case "systemd":
        run("systemctl", "--user", "daemon-reload");
        enabling = true;
        run("systemctl", "--user", "enable", "--now", target.name);
        break;
      case "launchd": {
        const domain = `gui/${process.getuid!()}`;
        const job = `${domain}/${target.name}`;
        if (existing && loaded(job, run)) run("/bin/launchctl", "kickstart", job);
        else run("/bin/launchctl", "bootstrap", domain, target.path);
        break;
      }
      case "startup": {
        const child = spawn(argv[0]!, argv.slice(1), { detached: true, windowsHide: true, stdio: "ignore" });
        await new Promise<void>((resolve, reject) => child.once("spawn", resolve).once("error", reject));
        child.unref();
        break;
      }
    }
  } catch (err) {
    if (!existing) {
      if (enabling) {
        try {
          run("systemctl", "--user", "disable", "--now", target.name);
        } catch {
          // Removing the definition also invalidates any running supervisor.
        }
      }
      unlinkSync(target.path);
    }
    throw err;
  }
}

/** Lets the service start before its user signs in and outlive their last session; false where it cannot. */
export function enableAtBoot(target: Target, run = execute) {
  if (target.manager !== "systemd") return false;
  try {
    run("loginctl", "--no-ask-password", "enable-linger");
    return true;
  } catch {
    return false;
  }
}

export function uninstallService(target: Target, run = execute) {
  if (!readService(target)) return;
  if (target.manager === "systemd") run("systemctl", "--user", "disable", "--now", target.name);
  if (target.manager === "launchd") {
    const job = `gui/${process.getuid!()}/${target.name}`;
    if (loaded(job, run)) run("/bin/launchctl", "bootout", job);
  }
  unlinkSync(target.path);
  if (target.manager === "systemd") run("systemctl", "--user", "daemon-reload");
}
