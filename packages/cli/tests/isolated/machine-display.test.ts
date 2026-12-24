import assert from "node:assert/strict";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import { Command } from "commander";

const home = mkdtempSync(join(tmpdir(), "cohub-display-"));
process.env.HOME = home;
process.env.COHUB_BASE_URL = "https://display.test";
process.env.COHUB_EXECUTION_TOKEN = "test-session";
after(() => rmSync(home, { recursive: true, force: true }));
const { registerMachine } = await import("../../src/commands/machine.js");
const { machineConfigPath, writeMachineConfig } = await import("../../src/machine/local.js");

async function run(...args: string[]) {
  const program = new Command("cohub");
  registerMachine(program);
  await program.parseAsync(["machine", "display", ...args], { from: "user" });
}

test("display disable removes the local grant without changing the pairing", async () => {
  writeMachineConfig({ machineId: "m", name: "desk", apiUrl: "https://display.test", credential: "chm_test", roots: [] });
  const config = machineConfigPath();
  const before = readFileSync(config);
  writeFileSync(`${config}.display.json`, "{}");
  await run("disable");
  assert.equal(existsSync(`${config}.display.json`), false);
  assert.deepEqual(readFileSync(config), before);
});

test("CLI and SDK use a fresh display ticket and only its bearer at the relay", async (t) => {
  const calls: unknown[] = [];
  t.mock.method(globalThis, "fetch", async (url: string, init: RequestInit) => {
    const target = new URL(url);
    const action = target.pathname.split("/").pop();
    if (target.hostname === "display.test") {
      assert.equal(target.pathname, `/api/me/machines/desk/display/${action}`);
      assert.equal(init.method, "POST");
      return Response.json({ machineId: "m", url: `https://relay.test/machines/m/display/${action}`, token: `ticket-${action}` });
    }
    assert.equal(target.hostname, "relay.test");
    assert.equal(new Headers(init.headers).get("authorization"), `Bearer ticket-${action}`);
    assert.equal(init.credentials, "omit");
    assert.equal(init.redirect, "error");
    calls.push([init.method, init.body ? JSON.parse(String(init.body)) : null]);
    return action === "snapshot" ? new Response("jpeg", { headers: { "content-type": "image/jpeg" } }) : new Response(null, { status: 204 });
  });
  const path = join(home, "shot.jpg");
  await run("snapshot", "desk", path);
  assert.equal(readFileSync(path, "utf8"), "jpeg");
  await run("click", "desk", "0.1", "0.55");
  await run("text", "desk", "Hello");
  assert.deepEqual(calls, [["GET", null], ["POST", { type: "click", x: 0.1, y: 0.55 }], ["POST", { type: "text", text: "Hello" }]]);
});
