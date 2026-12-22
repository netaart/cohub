import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { once } from "node:events";
import { appendFileSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { test } from "node:test";

const entry = (level: string, msg: string, rest = {}) => `${JSON.stringify({ time: "2026-12-22T08:00:00Z", level, msg, ...rest })}\n`;

test("machine logs shows recent entries by level, keeps a crash and follows new ones", async (t) => {
  const home = mkdtempSync(join(tmpdir(), "machine-logs-"));
  t.after(() => rmSync(home, { recursive: true, force: true }));
  const env = { PATH: process.env.PATH, HOME: home, USERPROFILE: home, ENV: "dev", COHUB_BASE_URL: "https://machine.invalid", COHUB_CLI_AUTO_UPDATE: "0" };
  const args = ["--import", "tsx", join(import.meta.dirname, "../../src/index.ts"), "machine"];
  const cli = (...argv: string[]) => {
    const result = spawnSync(process.execPath, [...args, ...argv], { env, encoding: "utf8", timeout: 20_000 });
    assert.equal(result.status, 0, result.stderr);
    return result.stdout;
  };
  assert.match(cli("logs"), /Nothing logged/);

  const log = JSON.parse(cli("service", "status", "--json")).log as string;
  mkdirSync(dirname(log), { recursive: true });
  writeFileSync(log, `${entry("INFO", "relay tunnel connected")}${entry("ERROR", "cannot serve Space", { root: "/w/demo", error: "no such folder" })}panic: boom\n`);
  assert.match(cli("logs"), /INFO {3}relay tunnel connected\n.*ERROR {2}cannot serve Space {2}\/w\/demo · no such folder\npanic: boom\n$/);
  assert.doesNotMatch(cli("logs", "--level", "warn"), /connected/);
  assert.deepEqual(JSON.parse(cli("logs", "--limit", "1", "--json")), [{ level: "ERROR", msg: "panic: boom" }]);

  const follow = spawn(process.execPath, [...args, "logs", "--follow", "--limit", "1"], { env, stdio: ["ignore", "pipe", "inherit"] });
  t.after(() => { follow.kill("SIGKILL"); });
  let output = "";
  const until = async (text: string) => { while (!output.includes(text)) output += String((await once(follow.stdout, "data"))[0]); };
  await until("panic: boom");
  const line = entry("INFO", "serving Space", { root: "/w/next" });
  appendFileSync(log, line.slice(0, 20));
  appendFileSync(log, line.slice(20));
  await until("serving Space  /w/next\n");
  const exited = once(follow, "exit");
  follow.kill("SIGTERM");
  await exited;
});
