import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { type ChildProcess, execFileSync, spawn } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { after, before, mock, test } from "node:test";
import { fileURLToPath } from "node:url";
import * as schema from "@cohub/db";
import { MACHINE_RUN_STATE_HEADER } from "@cohub/protocol";
import { disconnectSandboxWsClient, resolveSandboxConnectionOptions, signRelayToken, startSandboxWsClient, waitForSandboxConnection } from "@cohub/sandbox-client";
import { serve } from "@hono/node-server";
import { eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/pglite";
import { Hono } from "hono";
import { getCookie } from "hono/cookie";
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

const relay = { url: "", secret: "machines-e2e-secret", previewHost: "" };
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
mock.module("../src/session-prompts.js", { exports: { submitSessionPrompt: async () => ({}) } });
mock.module("../src/realtime-events.js", { exports: { dispatchTaskCreated: async () => {}, dispatchTaskUpdated: async () => {} } });

const machines = await import("../src/machines.js");
const settings = await import("../src/machine-settings.js");
const router = (await import("../src/routes/machines.route.js")).default;
const { machinePorts } = await import("../src/machine-ports.js");
const { machineSpacePreviewToken, relayPortPreview } = await import("../src/machine-preview.js");
const { createPreviewRouter } = await import("../src/routes/preview-router.js");
const { createPreviewSessionToken, hasPreviewSessionPermission, verifyPreviewSessionToken } = await import("../src/preview-sessions.js");
const { localFileUrls } = await import("../src/local-file-urls.js");
const { machineRunOutputLink, runOnMachine, stopMachineRun } = await import("../src/machine-runs.js");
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

const taskRun = async (id: string) =>
  (await db.select().from(schema.taskRuns).where(eq(schema.taskRuns.id, id)).limit(1))[0];

async function ended(id: string) {
  const run = await until(async () => {
    const row = await taskRun(id);
    return row?.status === "completed" ? row : null;
  }, "the run to end");
  return run.result as { exitCode: number | null; output: string; termination: { reason: string; message?: string } };
}

const sandboxRow = async (spaceId: string) =>
  (await client.query<{ status: string; machine_id: string | null; provider: string }>("SELECT status, machine_id, provider FROM v2.space_sandboxes WHERE space_id = $1", [spaceId])).rows[0];

before(async () => {
  if (!hasGo()) return;
  mkdirSync(root);
  writeFileSync(join(root, "hello.txt"), "hello from the machine");
  writeFileSync(join(root, "你好 1.txt"), "你好");
  execFileSync("go", ["build", "-o", join(work, "sandboxd"), "."], { cwd: fileURLToPath(new URL("../../sandbox", import.meta.url)), stdio: "inherit" });

  const app = new Hono().route("/api/machines", router).route("/", createPreviewRouter({
    getPreviewSessionPrincipal: (c) => verifyPreviewSessionToken(getCookie(c, "__preview_session") ?? ""),
    hasPreviewSessionPermission,
    machineSpacePreviewToken,
    previewHostnames: () => ["127.0.0.1"],
    previewSessionTtlSeconds: 600,
    requireValidId: Boolean,
    resolveSpaceFileDownload: async () => ({ kind: "local", name: "a", size: 8, mimeType: "text/plain", open: () => new Blob(["from api"]).stream() }),
    spaceFsJsonError: () => ({ status: 500, body: { code: "FILE_ERROR", message: "file error" } }),
    streamSpaceFile: async () => { throw new Error("unexpected cloud read"); },
    verifyPreviewSessionToken,
  }));
  api = serve({ fetch: app.fetch, port: 0, hostname: "127.0.0.1" });
  await new Promise<void>((resolve) => api.once("listening", resolve));
  apiUrl = `http://127.0.0.1:${(api.address() as AddressInfo).port}`;
  relay.previewHost = new URL(apiUrl).host;

  worker = await unstable_startWorker({
    config: fileURLToPath(new URL("../../relay/wrangler.toml", import.meta.url)),
    bindings: { RELAY_TOKEN_SECRET: { type: "plain_text", value: relay.secret }, API_URL: { type: "plain_text", value: apiUrl }, PREVIEW_HOST: { type: "plain_text", value: new URL(apiUrl).host }, RELAY_HOST: { type: "plain_text", value: "relay.example.org" } },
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

test("a paired machine serves Spaces and runs commands that the agent, the web and the CLI reach through the relay", { skip: hasGo() ? false : "go is not installed" }, async () => {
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

  const site = createServer((request, response) => {
    response.setHeader("Set-Cookie", "from-site=yes");
    response.end(`${request.method} ${request.url} ${request.headers.cookie ?? "no-cookie"}`);
  });
  await new Promise<void>((resolve) => site.listen(0, "127.0.0.1", resolve));
  const port = (site.address() as AddressInfo).port;
  const configPath = join(work, "machine.json");
  const configure = (ports: number[]) => writeFileSync(configPath, JSON.stringify({ apiUrl, machineId: machine.id, name: machine.name, credential, roots: [root], ports }));
  configure([port]);
  const env = { ...process.env, HOME: work, XDG_CACHE_HOME: join(work, ".cache") };
  const child = spawn(join(work, "sandboxd"), ["--machine", "--config", configPath], { env, stdio: ["ignore", "ignore", "inherit"] });
  sandboxd = child;
  const exited = new Promise<number | null>((resolve) => child.once("exit", resolve));
  await until(async () => (await machines.listMachines(OWNER)).machines.find((item) => item.id === machine.id)?.online, "the machine to connect");

  assert.deepEqual((await machines.listMachineFolders(OWNER, machine.name, undefined)).folders.map((folder) => folder.path), [root]);
  await settings.setMachinePort(OWNER, machine.name, String(port), false);
  assert.deepEqual((await machinePorts(OWNER, machine.name)).ports, []);
  await settings.setMachinePort(OWNER, machine.name, String(port), true);
  const outside = join(dirname(root), "outside");
  mkdirSync(outside);
  assert.ok((await machines.listMachineFolders(OWNER, machine.name, dirname(root), true)).folders.some((folder) => folder.path === outside));
  assert.equal(await settings.servableRoot(OWNER, machine.name, outside), outside);
  assert.deepEqual((await machines.listMachineFolders(OWNER, machine.name, undefined)).folders.map((folder) => folder.path), [root, outside]);
  await assert.rejects(machines.listMachineFolders(OWNER, machine.name, work), { status: 403 });

  const spaceId = await localSpace(OWNER, "E2E");
  await machines.bindMachineSpace(OWNER, machine.name, spaceId, root);
  const sandbox = await until(async () => {
    const row = await sandboxRow(spaceId);
    return row?.status === "ready" ? row : null;
  }, "the Space to be served");

  const openPreview = async (url: string) => {
    const start = await worker.fetch(url, { redirect: "manual" });
    assert.equal(start.status, 302);
    assert.equal(new URL(start.headers.get("location") as string).search, "");
    const cookie = start.headers.get("set-cookie")?.split(";")[0];
    assert.ok(cookie);
    return cookie;
  };
  try {
    const { ports } = await machinePorts(OWNER, machine.name);
    assert.deepEqual(ports.map(({ port, expiresIn }) => ({ port, expiresIn })), [{ port, expiresIn: null }]);
    const url = ports[0]?.url as string;
    const cookie = await openPreview(url);
    const asset = new URL("/assets/main.js?q=1", url).href;
    const reply = await worker.fetch(asset, { headers: { cookie } });
    assert.equal(reply.headers.get("set-cookie"), "from-site=yes");
    assert.equal(await reply.text(), "GET /assets/main.js?q=1 no-cookie");
    assert.equal(await (await worker.fetch(new URL("/tree?token=app", url).href, { method: "POST", headers: { cookie: `${cookie}; from-site=yes` } })).text(), "POST /tree?token=app from-site=yes");
    assert.equal(new URL((await machinePorts(OWNER, machine.name)).ports[0]?.url as string).origin, new URL(url).origin);
    await settings.setMachinePort(OWNER, machine.name, String(port), false);
    await settings.setMachinePort(OWNER, machine.name, String(port), true);
    assert.equal((await worker.fetch(asset, { headers: { cookie } })).status, 403);
    const reopened = await openPreview((await machinePorts(OWNER, machine.name)).ports[0]?.url as string);
    assert.equal((await worker.fetch(asset, { headers: { cookie: reopened } })).status, 200);
    configure([]);
    assert.equal((await worker.fetch(asset, { headers: { cookie: reopened } })).status, 403);
  } finally {
    site.close();
  }

  // In production a port preview sits beside the relay, not below it, and reaches the Worker the same way.
  const beside = relayPortPreview({ ...relay, url: "https://relay.example.org" }, OWNER, machine.id, port).origin;
  assert.match(beside, /^https:\/\/[a-z0-9]{6}-relay\.example\.org$/);
  assert.equal(await (await worker.fetch(`${beside}/`)).text(), "Open this port from Cohub.");

  // Every preview starts at the API on /s/, which sends a machine Space's to the relay on /m/, on the same origin.
  const file = `${apiUrl}/s/${spaceId}/hello.txt`;
  const cookies = (response: { headers: { getSetCookie(): string[] } }) => response.headers.getSetCookie().map((value) => value.split(";")[0]).join("; ");
  const location = (response: { status: number; headers: { get(name: string): string | null } }) => {
    assert.equal(response.status, 302);
    return new URL(response.headers.get("location") as string, file);
  };
  const opened = await fetch(`${file}?v=1&token=${createPreviewSessionToken({ userUuid: OWNER, spaceId })}`, { redirect: "manual" });
  const session = cookies(opened);
  const next = location(opened);
  assert.deepEqual([next.origin, next.pathname, next.searchParams.get("v"), next.searchParams.get("token")], [apiUrl, `/m/${spaceId}/hello.txt`, "1", null]);
  const served = await worker.fetch(next.href);
  assert.equal(await served.text(), "hello from the machine");
  const cookie = cookies(served);
  assert.match(served.headers.get("set-cookie") ?? "", new RegExp(`Path=/m/${spaceId}/;`));
  const onMachine = `${apiUrl}/m/${spaceId}/hello.txt`;
  const partial = await worker.fetch(onMachine, { headers: { cookie, range: "bytes=0-4" } });
  assert.deepEqual([partial.status, await partial.text()], [206, "hello"]);
  const named = location(await fetch(`${apiUrl}/s/${spaceId}/${encodeURIComponent("你好 1.txt")}`, { headers: { cookie: session }, redirect: "manual" }));
  assert.equal(await (await worker.fetch(named.href)).text(), "你好");

  // Without a token, with another Space's or with one for an earlier folder, the browser asks the API again.
  assert.equal(location(await worker.fetch(`${onMachine}?v=1`, { redirect: "manual" })).href, `${file}?v=1`);
  const other = randomUUID();
  assert.equal(location(await worker.fetch(`${apiUrl}/m/${other}/hello.txt`, { headers: { cookie }, redirect: "manual" })).pathname, `/s/${other}/hello.txt`);
  const stale = signRelayToken(relay.secret, { kind: "preview", sub: OWNER, mid: machine.id, host: relay.previewHost, target: { space: spaceId, binding: "old" } }, 60).token;
  assert.equal(location(await worker.fetch(onMachine, { headers: { cookie: `__Secure-cohub-preview=${stale}` }, redirect: "manual" })).href, file);
  // A token refused as soon as it was given ends at the API instead of going around.
  const refused = location(await worker.fetch(`${onMachine}?__cohub_relay=${stale}`, { redirect: "manual" }));
  assert.equal(await (await fetch(refused, { headers: { cookie: session }, redirect: "manual" })).text(), "from api");

  // The API serves cloud Spaces, and machine Spaces on a preview host the relay is not on.
  const cloudSpace = await localSpace(OWNER, "Cloud");
  const cloud = await fetch(`${apiUrl}/s/${cloudSpace}/a.txt?token=${createPreviewSessionToken({ userUuid: OWNER, spaceId: cloudSpace })}`, { redirect: "manual" });
  assert.equal(await cloud.text(), "from api");
  relay.previewHost = "";
  assert.equal(await (await fetch(file, { headers: { cookie: session }, redirect: "manual" })).text(), "from api");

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

  // Commands run in the home folder of the user sandboxd runs as; the whole output stays on the machine.
  const run = await runOnMachine({ userId: OWNER, name: machine.name, command: "pwd; printf ran", source: "cli", chat: null, wake: false });
  const result = await ended(run.taskRunId);
  assert.deepEqual([result.termination.reason, result.exitCode, result.output], ["exited", 0, `${work}\nran`]);
  const link = await machineRunOutputLink(OWNER, run.taskRunId);
  const output = await fetch(link.url, { headers: { authorization: `Bearer ${link.token}` } });
  assert.equal(output.headers.get(MACHINE_RUN_STATE_HEADER), "ended");
  assert.equal(await output.text(), `${work}\nran`);

  // A user the machine is shared with follows their command as it runs, and stops it.
  await machines.shareMachine(OWNER, machine.name, "guest");
  await assert.rejects(machinePorts(GUEST, `owner/${machine.name}`), { status: 404 });
  const guestRun = await runOnMachine({ userId: GUEST, name: `owner/${machine.name}`, command: "printf waiting; sleep 60", source: "cli", chat: null, wake: false });
  await until(async () => (await taskRun(guestRun.taskRunId))?.status === "running", "the guest's run to start");
  const guestLink = await machineRunOutputLink(GUEST, guestRun.taskRunId);
  const following = await until(async () => {
    const response = await fetch(guestLink.url, { headers: { authorization: `Bearer ${guestLink.token}` } });
    return response.ok ? response : null;
  }, "the guest's output");
  assert.equal(following.headers.get(MACHINE_RUN_STATE_HEADER), "running");
  const reader = (following.body as ReadableStream<Uint8Array>).getReader();
  assert.equal(new TextDecoder().decode((await reader.read()).value), "waiting");
  await stopMachineRun(OWNER, guestRun.taskRunId);
  while (!(await reader.read()).done);
  const stopped = await ended(guestRun.taskRunId);
  assert.deepEqual([stopped.termination.reason, stopped.termination.message, stopped.output], ["aborted", "Stopped", "waiting"]);
  await assert.rejects(machineRunOutputLink(GUEST, run.taskRunId), { status: 404 });

  await machines.removeMachine(OWNER, machine.name);
  assert.equal(await exited, 3);
  assert.equal((await sandboxRow(spaceId))?.machine_id, null);
});
