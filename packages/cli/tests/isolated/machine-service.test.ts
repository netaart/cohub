import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { once } from "node:events";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { test, type TestContext } from "node:test";
import { setTimeout as delay } from "node:timers/promises";
import { installService, serviceDefinition, serviceTarget, uninstallService } from "../../src/machine/service-platform.js";

test("login definitions keep arguments separate and never use unconditional restarts", () => {
  const linux = serviceTarget("machine", "linux", "/home/me", {});
  const mac = serviceTarget("machine", "darwin", "/Users/me", {});
  const windows = serviceTarget("machine", "win32", "", { APPDATA: "C:\\Users\\me\\AppData\\Roaming" });
  const unit = serviceDefinition(linux, ["/bin/node", '/a %n $HOME "file"']);
  assert.ok(unit.includes('ExecStart=:"/bin/node" "/a %%n $HOME \\"file\\""'));
  assert.doesNotMatch(unit, /Restart=/);
  const plist = serviceDefinition(mac, ["/a b/<c>&d"]);
  assert.match(plist, /<string>\/a b\/&lt;c&gt;&amp;d<\/string>/);
  assert.doesNotMatch(plist, /KeepAlive/);
  assert.match(windows.path, /Programs\\Startup\\live.cohub.machine.cmd$/);
  const batch = serviceDefinition(windows, ["C:\\Program Files\\node.exe", "C:\\%USER% & !name!"]);
  assert.ok(batch.includes('"C:\\Program Files\\node.exe" "C:\\%%USER%% & !name!"'));
  assert.throws(() => serviceDefinition(windows, ['a"&bad']), /Invalid/);
  for (const target of [linux, mac, windows]) assert.throws(() => serviceDefinition(target, ["a\nb"]), /Invalid/);
});

test("LaunchAgent registration uses the current GUI domain and does not force a second instance", { skip: !process.getuid }, async (t) => {
  const home = mkdtempSync(join(import.meta.dirname, "launch-test-"));
  t.after(() => rmSync(home, { recursive: true, force: true }));
  const target = serviceTarget("machine", "darwin", home, {});
  const calls: string[][] = [];
  const mock = (...args: string[]) => { calls.push(args); };
  await installService(target, ["/usr/bin/node"], mock);
  await installService(target, ["/usr/bin/node"], mock);
  uninstallService(target, mock);
  const domain = `gui/${process.getuid!()}`;
  assert.deepEqual(calls.map((call) => call[1]), ["bootstrap", "print", "kickstart", "print", "bootout"]);
  assert.deepEqual(calls[0], ["/bin/launchctl", "bootstrap", domain, target.path]);
  assert.equal(existsSync(target.path), false);
});

const linux = { skip: process.platform !== "linux", timeout: 30_000 };
function fixture(t: TestContext) {
  const home = mkdtempSync(join(import.meta.dirname, "service test-"));
  t.after(() => rmSync(home, { recursive: true, force: true }));
  const env = { HOME: home, XDG_CONFIG_HOME: join(home, "xdg"), PATH: home, COHUB_SANDBOXD_BIN: join(home, "sandboxd.cjs"), COHUB_BASE_URL: "https://machine.invalid", ENV: "dev" };
  const calls = join(home, "calls");
  writeFileSync(join(home, "systemctl"), '#!/bin/sh\necho "$*" >> "$HOME/calls"\nif [ -e "$HOME/fail" ]; then exit 1; fi\n', { mode: 0o700 });
  writeFileSync(env.COHUB_SANDBOXD_BIN, `#!${process.execPath}
const fs = require('fs');
const root = process.env.HOME;
const code = fs.readFileSync(root + '/code', 'utf8');
fs.appendFileSync(root + '/starts', JSON.stringify([Date.now(), ...process.argv.slice(2)]) + '\\n');
if (code === 'stay') setInterval(() => {}, 60000);
else process.exit(Number(code));
`, { mode: 0o700 });
  const args = ["--import", "tsx", join(import.meta.dirname, "../../src/index.ts"), "machine"];
  function cli(...argv: string[]) {
    const result = spawnSync(process.execPath, [...args, ...argv], { env, encoding: "utf8", timeout: 10_000 });
    if (result.status !== 0) throw new Error(result.stderr || String(result.error));
    return result.stdout;
  }
  const status = () => JSON.parse(cli("service", "status", "--json"));
  const path = status().path;
  assert.ok(path.startsWith(env.XDG_CONFIG_HOME));
  const profile = path.split("live.cohub.")[1].replace(/\.service$/, "");
  const config = join(home, ".config/cohub", `${profile}.json`);
  mkdirSync(dirname(config), { recursive: true });
  const pair = (credential = "chm_private") => writeFileSync(config, JSON.stringify({ apiUrl: env.COHUB_BASE_URL, machineId: "m-1", name: "studio", credential, roots: [home] }));
  const install = () => cli("service", "install", "--yes");
  function launch(code: string) {
    writeFileSync(join(home, "code"), code);
    const line = readFileSync(path, "utf8").split("\n").find((line) => line.startsWith("ExecStart="))!;
    const command = [...line.matchAll(/"([^"]+)"/g)].map((match) => match[1]!);
    assert.deepEqual(command.slice(2, 5), ["machine", "service", "run"]);
    const child = spawn(process.execPath, [...args, ...command.slice(3)], { env: { ...env, ENV: "prod", COHUB_BASE_URL: "" }, stdio: ["ignore", "ignore", "pipe"] });
    t.after(() => { if (child.exitCode === null) child.kill(); });
    let stderr = "";
    child.stderr.on("data", (chunk) => { stderr += chunk; });
    return once(child, "exit").then(([exit]) => assert.equal(exit, 0, stderr));
  }
  const starts = () => readFileSync(join(home, "starts"), "utf8").trim().split("\n").map((line) => JSON.parse(line));
  async function started() {
    for (let n = 0; n < 200; n++) {
      if (existsSync(join(home, "starts"))) return;
      await delay(25);
    }
    const log = config.replace(/\.json$/, ".log");
    assert.fail(existsSync(log) ? readFileSync(log, "utf8") : "sandboxd did not start");
  }
  return { home, cli, status, install, path, config, calls, pair, launch, starts, started };
}

test("installation needs pairing and consent; rollback, repeat and removal affect only the user unit", linux, (t) => {
  const f = fixture(t);
  assert.throws(f.install, /Pair this computer/);
  f.pair();
  assert.throws(() => f.cli("service", "install"), /Confirmation required/);
  assert.equal(existsSync(f.calls), false);
  const fail = join(f.home, "fail");
  writeFileSync(fail, "");
  assert.throws(f.install, /systemctl/);
  assert.equal(existsSync(f.path), false);
  rmSync(fail);
  f.install();
  f.install();
  assert.equal(statSync(f.path).mode & 0o777, 0o600);
  assert.doesNotMatch(readFileSync(f.path, "utf8"), /chm_private|machine\.invalid/);
  assert.equal(f.status().installed, true);
  f.pair("chm_repaired");
  assert.equal(f.status().state, "pairing changed");
  assert.throws(f.install, /uninstall/);
  rmSync(f.config);
  f.cli("service", "uninstall");
  f.cli("service", "uninstall");
  assert.equal(f.status().installed, false);
  assert.match(readFileSync(f.calls, "utf8"), /--user enable --now live\.cohub\.machine\.dev\..*\n--user disable --now/);
  writeFileSync(f.path, "unrelated");
  assert.throws(() => f.cli("service", "uninstall"), /unrelated/);
  assert.equal(readFileSync(f.path, "utf8"), "unrelated");
});

test("service restores the endpoint, backs off on failure and does not retry a refused pairing", linux, async (t) => {
  const f = fixture(t);
  f.pair();
  f.install();
  const done = f.launch("1");
  await f.started();
  writeFileSync(join(f.home, "code"), "3");
  await done;
  assert.equal(f.status().state, "refused");
  await f.launch("0");
  const [first, second] = f.starts();
  assert.equal(f.starts().length, 2);
  assert.deepEqual(first.slice(1), ["--machine", "--config", f.config]);
  assert.ok(second[0] - first[0] >= 950);
});

test("down stops the service without unpairing or disabling the next login", linux, async (t) => {
  const f = fixture(t);
  f.pair();
  f.install();
  const done = f.launch("stay");
  await f.started();
  assert.ok(f.status().pid);
  f.cli("down");
  await done;
  assert.equal(f.status().state, "stopped");
  assert.equal(f.starts().length, 1);
  assert.ok(existsSync(f.config));
});

test("down cancels a retry even without a sandboxd PID", linux, async (t) => {
  const f = fixture(t);
  f.pair();
  f.install();
  const done = f.launch("1");
  await f.started();
  f.cli("down");
  await done;
  assert.equal(f.status().state, "stopped");
});

test("a changed pairing stops a live service and is never adopted on next login", linux, async (t) => {
  const f = fixture(t);
  f.pair();
  f.install();
  const done = f.launch("stay");
  await f.started();
  f.pair("chm_different");
  await done;
  await f.launch("0");
  assert.equal(f.starts().length, 1);
});
