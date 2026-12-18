import assert from "node:assert/strict";
import { type ChildProcess, execFileSync, spawn } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, statSync, writeFileSync } from "node:fs";
import type { AddressInfo } from "node:net";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, mock, test } from "node:test";
import { fileURLToPath } from "node:url";
import * as schema from "@cohub/db";
import { disconnectSandboxWsClient, resolveSandboxConnectionOptions, startSandboxWsClient, waitForSandboxConnection } from "@cohub/sandbox-client";
import { serve } from "@hono/node-server";
import { eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/pglite";
import { Hono } from "hono";
import { createTestDatabase } from "../../../scripts/test/database.mjs";
import { FakeRedis } from "./machines-fake-redis.js";

process.env.LOG_LEVEL = "silent";

function hasGo() {
  try {
    execFileSync("go", ["version"], { stdio: "ignore" });
    return true;
  } catch {
    return false;
  }
}

const relay = { url: "", secret: "machines-e2e-secret" };
const client = await createTestDatabase();
const db = drizzle(client, { schema });
mock.module("../src/db/index.js", { exports: { db } });
mock.module("../src/space-sandboxes.js", {
  exports: {
    getSpaceSandboxBySpaceId: async (spaceId: string) =>
      (await db.select().from(schema.spaceSandboxes).where(eq(schema.spaceSandboxes.spaceId, spaceId)).limit(1))[0] ?? null,
  },
});
mock.module("../src/redis.js", { exports: { redisCommandClient: new FakeRedis() } });
mock.module("../src/config.js", { exports: { config: { relay, appEncryptionKey: "test-app-key", apiOrigin: "https://api.test" } } });
mock.module("../src/channels.js", { exports: { dispatchRealtimeEvent: async () => {} } });
mock.module("../src/space-events.js", { exports: { dispatchSpaceDomainEvent: async () => {} } });
const queued: Array<{ spaceId: string; data: { cwd: string; command: string } }> = [];
mock.module("../src/tasks.js", {
  exports: {
    enqueueTask: async (task: { spaceId: string; data: { cwd: string; command: string } }) => {
      queued.push(task);
      return { taskRunId: "task-e2e" };
    },
  },
});

const machines = await import("../src/machines.js");
const router = (await import("../src/routes/machines.route.js")).default;
const { localFileUrls } = await import("../src/local-file-urls.js");
const { runOnMachine } = await import("../src/machine-runs.js");
const { unstable_startWorker } = (await import(createRequire(new URL("../../relay/package.json", import.meta.url)).resolve("wrangler"))) as typeof import("wrangler");

const OWNER = "owner-e2e";
const GUEST = "guest-e2e";
const work = mkdtempSync(join(tmpdir(), "cohub-machines-e2e-"));
const root = join(work, "project");
let api: ReturnType<typeof serve>;
let apiUrl = "";
let worker: Awaited<ReturnType<typeof unstable_startWorker>>;
let sandboxd: ChildProcess | undefined;

async function until<T>(read: () => Promise<T | null | undefined | false>, what: string, timeoutMs = 20_000): Promise<T> {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const value = await read();
    if (value) return value;
    if (Date.now() > deadline) throw new Error(`timed out waiting for ${what}`);
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
}

async function localSpace(userId: string, name: string) {
  const id = (await client.query<{ id: string }>("INSERT INTO v2.spaces (user_uuid, name) VALUES ($1, $2) RETURNING id", [userId, name])).rows[0]?.id as string;
  await client.query("INSERT INTO v2.space_sandboxes (space_id, provider, status) VALUES ($1, 'local', 'stopped')", [id]);
  return id;
}

const sandboxRow = async (spaceId: string) =>
  (await client.query<{ status: string; machine_id: string | null; provider: string }>("SELECT status, machine_id, provider FROM v2.space_sandboxes WHERE space_id = $1", [spaceId])).rows[0];

before(async () => {
  if (!hasGo()) return;
  mkdirSync(root);
  writeFileSync(join(root, "hello.txt"), "hello from the machine");
  execFileSync("go", ["build", "-o", join(work, "sandboxd"), "."], { cwd: fileURLToPath(new URL("../../sandbox", import.meta.url)), stdio: "inherit" });

  const app = new Hono().route("/api/machines", router);
  api = serve({ fetch: app.fetch, port: 0, hostname: "127.0.0.1" });
  await new Promise<void>((resolve) => api.once("listening", resolve));
  apiUrl = `http://127.0.0.1:${(api.address() as AddressInfo).port}`;

  worker = await unstable_startWorker({
    config: fileURLToPath(new URL("../../relay/wrangler.toml", import.meta.url)),
    bindings: { RELAY_TOKEN_SECRET: { type: "plain_text", value: relay.secret }, API_URL: { type: "plain_text", value: apiUrl } },
    dev: { server: { port: 0 }, inspector: false, logLevel: "none" },
  });
  relay.url = (await worker.url).toString();
});

after(async () => {
  sandboxd?.kill("SIGTERM");
  await worker?.dispose();
  api?.close();
  await client.close();
  rmSync(work, { recursive: true, force: true });
});

test("a paired machine serves Spaces that the agent, the web and cohub run -m reach through the relay", { skip: hasGo() ? false : "go is not installed" }, async () => {
  for (const [id, username] of [[OWNER, "owner"], [GUEST, "guest"]]) {
    await client.query("INSERT INTO v2.user_profiles (user_uuid, logto_user_id, display_name, username, source) VALUES ($1, $1, $2, $2, '{}')", [id, username]);
  }
  const { code } = await machines.createMachinePairing(OWNER);
  const enrolled = await fetch(`${apiUrl}/api/machines/enroll`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ code, hostname: "e2e-box", os: "linux", arch: "x64" }),
  });
  assert.equal(enrolled.status, 201);
  const { machine, credential } = (await enrolled.json()) as { machine: { id: string; name: string }; credential: string };

  const configPath = join(work, "machine.json");
  writeFileSync(configPath, JSON.stringify({ apiUrl, machineId: machine.id, name: machine.name, credential, roots: [root] }));
  const env = { ...process.env, HOME: work, XDG_CACHE_HOME: join(work, ".cache") };
  const child = spawn(join(work, "sandboxd"), ["--machine", "--config", configPath], { env, stdio: ["ignore", "ignore", "inherit"] });
  sandboxd = child;
  const exited = new Promise<number | null>((resolve) => child.once("exit", resolve));
  await until(async () => (await machines.listMachines(OWNER)).machines.find((item) => item.id === machine.id)?.online, "the machine to connect");

  assert.deepEqual((await machines.listMachineFolders(OWNER, machine.name, undefined)).folders.map((folder) => folder.path), [root]);
  await assert.rejects(machines.listMachineFolders(OWNER, machine.name, work), { status: 403 });

  const spaceId = await localSpace(OWNER, "E2E");
  await machines.bindMachineSpace(OWNER, machine.name, spaceId, root);
  const sandbox = await until(async () => {
    const row = await sandboxRow(spaceId);
    return row?.status === "ready" ? row : null;
  }, "the Space to be served");

  const options = resolveSandboxConnectionOptions({ spaceId, sandbox: { ...sandbox, machineId: sandbox.machine_id }, signingKey: "unused", relay });
  await startSandboxWsClient({ spaceId, wsUrl: options.wsUrl, identity: "machines-e2e", headers: options.headers });
  try {
    const connection = await waitForSandboxConnection(spaceId, 15_000);
    const target = { spaceId, sandboxId: connection.sandboxId };
    const output: string[] = [];
    const run = await connection.request("process.start", { argv: ["sh", "-c", "pwd; printf ran-on-machine"] }, {
      ...target,
      onEvent: (event) => {
        if (event.type === "stdout") output.push(event.chunk);
      },
    });
    assert.equal(run.exitCode, 0);
    assert.match(output.join(""), /ran-on-machine/);

    const { readVersion } = await connection.request("fs.stat", { path: "hello.txt" }, target);
    const link = localFileUrls(spaceId, "hello.txt", readVersion, machine.id);
    assert.equal(await (await fetch(link.url)).text(), "hello from the machine");
  } finally {
    disconnectSandboxWsClient(spaceId);
  }

  // The owner and a user the machine is shared with each run in their own runs Space.
  await machines.shareMachine(OWNER, machine.name, "guest");
  const runsSpaceId = await localSpace(OWNER, "e2e-box runs");
  const guestRunsSpaceId = await localSpace(GUEST, "owner/e2e-box runs");
  await machines.bindMachineSpace(OWNER, machine.name, runsSpaceId, "@runs");
  await machines.bindMachineSpace(GUEST, `owner/${machine.name}`, guestRunsSpaceId, "@runs");
  const run = await runOnMachine({ userId: OWNER, name: machine.name, command: "make render", source: "cli" });
  const guestRun = await runOnMachine({ userId: GUEST, name: `owner/${machine.name}`, command: "nvidia-smi", source: "cli" });
  disconnectSandboxWsClient(runsSpaceId);
  disconnectSandboxWsClient(guestRunsSpaceId);
  assert.deepEqual([run.spaceId, guestRun.spaceId], [runsSpaceId, guestRunsSpaceId]);
  const runs = join(process.platform === "darwin" ? join(work, "Library", "Caches") : join(work, ".cache"), "cohub", "machine", "runs");
  assert.ok(statSync(join(runs, runsSpaceId, run.cwd)).isDirectory());
  assert.ok(statSync(join(runs, guestRunsSpaceId, guestRun.cwd)).isDirectory());
  assert.deepEqual(queued.map((task) => [task.spaceId, task.data.command, task.data.cwd]), [
    [runsSpaceId, "make render", `/workspace/${run.cwd}`],
    [guestRunsSpaceId, "nvidia-smi", `/workspace/${guestRun.cwd}`],
  ]);

  await machines.removeMachine(OWNER, machine.name);
  assert.equal(await exited, 3);
  assert.equal((await sandboxRow(spaceId))?.machine_id, null);
  assert.equal((await sandboxRow(guestRunsSpaceId))?.machine_id, null);
});
