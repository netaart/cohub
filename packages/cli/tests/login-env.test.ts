import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, join } from "node:path";
import { test } from "node:test";
import { loginShellEnv } from "../src/host/login-env.js";

const unix = { skip: process.platform === "win32" };

test("loginShellEnv captures user env, preserves service-owned vars, and strips probe artifacts", unix, async (t) => {
  const dir = mkdtempSync(join(tmpdir(), "login-env-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const shell = join(dir, "fake-shell");
  writeFileSync(
    shell,
    `#!/bin/sh
echo "welcome banner"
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

test("loginShellEnv works with /bin/sh even when $_ holds the probe command", unix, async (t) => {
  const dir = mkdtempSync(join(tmpdir(), "login-env-sh-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const env = await loginShellEnv({ HOME: dir, SHELL: "/bin/sh", PATH: `${dir}/bin:/usr/bin`, ENV: "dev" });
  assert.ok(env);
  assert.equal(env.ENV, "dev");
  assert.ok(env.PATH?.split(delimiter).includes(`${dir}/bin`));
});
