import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { loginShellEnv } from "../src/host/login-env.js";
import { appendCliToPath } from "../src/runtime/cli-path.js";

function processRunning(pid: number): boolean {
  try {
    process.kill(pid, 0);
  } catch {
    return false;
  }
  try {
    const stat = readFileSync(`/proc/${pid}/stat`, "utf8");
    const state = stat.slice(stat.lastIndexOf(")") + 2, stat.lastIndexOf(")") + 3);
    if (state === "Z") return false;
  } catch {
    // /proc is Linux-only; kill(pid, 0) already succeeded.
  }
  return true;
}

const unix = { skip: process.platform === "win32" };

test("loginShellEnv captures user env, preserves service-owned vars, and strips probe artifacts", unix, async (t) => {
  const dir = mkdtempSync(join(tmpdir(), "login-env-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const shell = join(dir, "fake-shell");
  writeFileSync(
    shell,
    `#!/bin/sh
echo "welcome banner"
read _unused_stdin || true
export HOME="${dir}/wrong-home"
export USER_CUSTOM_TOKEN="from-shell"
export PATH="${dir}/user-bin:/usr/bin"
export COHUB_BASE_URL="https://shell.invalid"
export COHUB_INJECTED="nope"
export ENV="prod"
export DISPLAY=":0"
export WAYLAND_DISPLAY="wayland-0"
export GPG_TTY="not a tty"
export SHLVL="9"
shift 3
exec /bin/sh -c "$1"
`,
    { mode: 0o700 },
  );

  const env = await loginShellEnv({
    HOME: dir,
    SHELL: shell,
    PATH: `${dir}/service-bin:/usr/bin`,
    COHUB_BASE_URL: "https://service.invalid",
    ENV: "dev",
    DISPLAY: ":99",
  });
  assert.ok(env);
  assert.equal(env.HOME, dir);
  assert.equal(env.SHELL, shell);
  assert.equal(env.USER_CUSTOM_TOKEN, "from-shell");
  assert.equal(env.COHUB_BASE_URL, "https://service.invalid");
  assert.equal(env.COHUB_INJECTED, undefined);
  assert.equal(env.ENV, "dev");
  assert.equal(env.DISPLAY, ":99");
  assert.equal(env.WAYLAND_DISPLAY, "wayland-0");
  assert.equal(env.GPG_TTY, undefined);
  assert.equal(env.SHLVL, undefined);
  assert.equal(env.PWD, undefined);
  assert.equal(env._, undefined);
  assert.deepEqual(env.PATH?.split(delimiter), [`${dir}/user-bin`, "/usr/bin", `${dir}/service-bin`]);
});

test("loginShellEnv works with /bin/sh and never executes POSIX $ENV", unix, async (t) => {
  const dir = mkdtempSync(join(tmpdir(), "login-env-sh-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const canary = join(dir, "canary");
  const canaryScript = join(dir, "env-script");
  writeFileSync(canaryScript, `touch "${canary}"\nexit 1\n`, { mode: 0o700 });
  const env = await loginShellEnv({
    HOME: dir,
    SHELL: "/bin/sh",
    PATH: `${dir}/bin:/usr/bin`,
    ENV: canaryScript,
    COHUB_SECRET_TEST: "hidden-from-probe",
  });
  assert.ok(env);
  assert.equal(existsSync(canary), false, "POSIX $ENV script must not be sourced by probe shell");
  assert.equal(env.ENV, canaryScript);
  assert.equal(env.COHUB_SECRET_TEST, "hidden-from-probe");
  assert.ok(env.PATH?.split(delimiter).includes(`${dir}/bin`));
});

test("loginShellEnv SIGKILLs TERM-resistant descendants even when the caller process exits right after abort", unix, async (t) => {
  const dir = mkdtempSync(join(tmpdir(), "login-env-reap-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const helperPidFile = join(dir, "helper.pid");
  const shell = join(dir, "stuck-shell");
  // Shell leader exits on SIGTERM while its helper ignores SIGTERM; the caller aborts once ready and has no extra timers.
  writeFileSync(
    shell,
    `#!/bin/sh
/bin/sh -c 'trap "" TERM; echo $$ > "${helperPidFile}.tmp" && mv "${helperPidFile}.tmp" "${helperPidFile}"; sleep 30' &
sleep 30
`,
    { mode: 0o700 },
  );
  const modulePath = fileURLToPath(new URL("../src/host/login-env.ts", import.meta.url));
  const runner = `
import { existsSync } from "node:fs";
import { loginShellEnv } from ${JSON.stringify(modulePath)};
const controller = new AbortController();
const waitReady = setInterval(() => {
  if (existsSync(${JSON.stringify(helperPidFile)})) {
    clearInterval(waitReady);
    controller.abort();
  }
}, 20);
const env = await loginShellEnv({ HOME: ${JSON.stringify(dir)}, SHELL: ${JSON.stringify(shell)}, PATH: "/usr/bin:/bin" }, { signal: controller.signal, timeoutMs: 10_000 });
clearInterval(waitReady);
if (env !== null) process.exit(2);
`;
  const started = Date.now();
  const res = spawnSync(process.execPath, ["--import", "tsx", "--input-type=module", "-e", runner], { encoding: "utf8", timeout: 10_000 });
  assert.equal(res.status, 0, res.stderr);
  assert.ok(Date.now() - started < 5_000);
  const helperPid = Number(readFileSync(helperPidFile, "utf8").trim());
  assert.ok(Number.isSafeInteger(helperPid) && helperPid > 0);
  const deadline = Date.now() + 2_000;
  while (Date.now() < deadline && processRunning(helperPid)) {
    await new Promise((resolve) => setTimeout(resolve, 25));
  }
  assert.equal(processRunning(helperPid), false, "TERM-resistant descendant must be SIGKILLed with its process group");
});

test("loginShellEnv returns null when timeoutMs expires", unix, async (t) => {
  const dir = mkdtempSync(join(tmpdir(), "login-env-timeout-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const shell = join(dir, "slow-shell");
  writeFileSync(shell, "#!/bin/sh\nsleep 30\n", { mode: 0o700 });
  const started = Date.now();
  const env = await loginShellEnv({ HOME: dir, SHELL: shell, PATH: "/usr/bin:/bin" }, { timeoutMs: 150 });
  assert.equal(env, null);
  assert.ok(Date.now() - started < 3_000);
});

test("loginShellEnv cancels promptly when AbortSignal aborts", unix, async (t) => {
  const dir = mkdtempSync(join(tmpdir(), "login-env-abort-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const shell = join(dir, "slow-shell");
  writeFileSync(shell, "#!/bin/sh\nsleep 30\n", { mode: 0o700 });
  const controller = new AbortController();
  setTimeout(() => controller.abort(), 100);
  const started = Date.now();
  const env = await loginShellEnv({ HOME: dir, SHELL: shell, PATH: "/usr/bin:/bin" }, { signal: controller.signal, timeoutMs: 10_000 });
  assert.equal(env, null);
  assert.ok(Date.now() - started < 3_000);
});

test("loginShellEnv returns a shallow copy on win32 and appendCliToPath preserves Windows Path casing", (t) => {
  const dir = mkdtempSync(join(tmpdir(), "cli-path-win-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const base: NodeJS.ProcessEnv = { USERPROFILE: dir, PATH: undefined, Path: "C:\\Windows\\System32" };
  return loginShellEnv(base, "win32").then((env) => {
    assert.ok(env);
    assert.notEqual(env, base);
    const cliDir = appendCliToPath(env, "C:\\node\\node.exe", "C:\\cohub\\bin\\cohub.js", "win32");
    assert.equal("PATH" in env, false, "duplicate case-insensitive PATH key should be removed");
    assert.equal(env.Path, `C:\\Windows\\System32;${cliDir}`);
    assert.equal(existsSync(join(cliDir, "cohub.cmd")), true);
  });
});
