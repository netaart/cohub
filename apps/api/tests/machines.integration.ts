import assert from "node:assert/strict";
import { after, beforeEach, mock, test } from "node:test";
import * as schema from "@cohub/db";
import { runtimeRegistrationKey } from "@cohub/protocol";
import { MACHINE_CREDENTIAL_HEADER, RELAY_CALLBACK_HEADER } from "@cohub/protocol/relay";
import { resolveSandboxConnectionOptions, signRelayCallbackToken, signRelayToken } from "@cohub/sandbox-client";
import { createSandboxLifecycleController } from "@cohub/sandbox-controller";
import { drizzle } from "drizzle-orm/pglite";
import { createTestDatabase } from "../../../scripts/test/database.mjs";
import { FakeRedis } from "./machines-fake-redis.js";

process.env.LOG_LEVEL = "silent";

const relay = { url: "https://relay.test", secret: "relay-secret" };
const client = await createTestDatabase();
after(() => client.close());

const redis = new FakeRedis();
const published: Array<{ rooms?: string[]; payload: unknown }> = [];
const controls: string[] = [];

mock.module("../src/db/index.js", { namedExports: { db: drizzle(client, { schema }) } });
mock.module("../src/redis.js", { namedExports: { redisCommandClient: redis } });
mock.module("../src/config.js", { namedExports: {
  sessionsNamespace: "sessions",
  config: {
    relay, appEncryptionKey: "test-app-key", workerSecret: "worker-secret", apiOrigin: "https://api.test",
    sandboxNodeSelector: {}, sandboxTolerations: [], sandboxImagePullSecret: "", sandboxImage: "sandbox:test", env: "test",
  },
} });
mock.module("../src/channels.js", { namedExports: { dispatchRealtimeEvent: async (event: { rooms?: string[]; payload: unknown }) => { published.push(event); } } });
mock.module("../src/space-sessions.js", { namedExports: { getSpaceById: async (id: string) => ({ id }) } });
const spaceEvents: Array<{ spaceId: string; type: string; payload: Record<string, unknown> }> = [];
mock.module("../src/space-events.js", { namedExports: { dispatchSpaceDomainEvent: async (event: { spaceId: string; type: string; payload: Record<string, unknown> }) => { spaceEvents.push(event); } } });
const taskEvents: Array<{ type: string; id: string; status: string }> = [];
mock.module("../src/realtime-events.js", {
  namedExports: {
    dispatchTaskCreated: async (task: { id: string; status: string }) => { taskEvents.push({ type: "created", id: task.id, status: task.status }); },
    dispatchTaskUpdated: async ({ task }: { task: { id: string; status: string } }) => { taskEvents.push({ type: "updated", id: task.id, status: task.status }); },
  },
});
const prompts: Array<{ sessionId: string; text: string }> = [];
mock.module("../src/session-prompts.js", {
  namedExports: {
    submitSessionPrompt: async (input: { sessionId: string; content: Array<{ text: string }> }) => {
      prompts.push({ sessionId: input.sessionId, text: input.content[0]?.text ?? "" });
      return {};
    },
  },
});

const realFetch = globalThis.fetch;
let answer: ((path: string, init: RequestInit) => Response) | null = null;
globalThis.fetch = (async (input: string | URL | Request, init: RequestInit = {}) => {
  controls.push(String(input));
  return answer?.(new URL(String(input)).pathname, init) ?? new Response(JSON.stringify({ ok: true }));
}) as typeof fetch;
after(() => { globalThis.fetch = realFetch; });

const machines = await import("../src/machines.js");
const runs = await import("../src/machine-runs.js");
const router = (await import("../src/routes/machines.route.js")).default;
const { localFileUrls } = await import("../src/local-file-urls.js");

async function localSpace(ownerId: string, name = `Space ${crypto.randomUUID().slice(0, 8)}`, provider = "local") {
  const { rows } = await client.query<{ id: string }>("INSERT INTO v2.spaces (user_uuid, name) VALUES ($1, $2) RETURNING id", [ownerId, name]);
  const id = rows[0]?.id as string;
  await client.query("INSERT INTO v2.space_sandboxes (space_id, provider, status) VALUES ($1, $2, 'stopped')", [id, provider]);
  return id;
}

async function sandboxRow(spaceId: string) {
  const { rows } = await client.query<{ status: string; machine_id: string | null; machine_root: string | null; meta: Record<string, unknown> | null; provider: string }>(
    "SELECT status, machine_id, machine_root, meta, provider FROM v2.space_sandboxes WHERE space_id = $1", [spaceId]);
  return rows[0];
}

async function pair(userId: string, hostname = "Dev-Box.local") {
  const { code } = await machines.createMachinePairing(userId);
  return machines.enrollMachine({ code, hostname, os: "linux", arch: "x64", version: "1.0.0" });
}

const relayCall = (path: string, machineId: string, body: unknown, token = signRelayCallbackToken(relay.secret, machineId)) =>
  router.request(`/relay/${path}`, { method: "POST", headers: { [RELAY_CALLBACK_HEADER]: token, "content-type": "application/json" }, body: JSON.stringify(body) });

beforeEach(() => {
  published.length = 0;
  controls.length = 0;
  spaceEvents.length = 0;
  taskEvents.length = 0;
  prompts.length = 0;
  answer = null;
});

test("a pairing code enrolls one machine, named after its hostname", async () => {
  const { code } = await machines.createMachinePairing("owner-a");
  assert.match(code, /^[2-9A-Z]{4}-[2-9A-Z]{4}-[2-9A-Z]{4}$/);
  const first = await machines.enrollMachine({ code: code.toLowerCase(), hostname: "Dev-Box.local", os: "linux", arch: "x64" });
  assert.equal(first.machine.name, "dev-box");
  assert.match(first.credential, /^chm_/);
  await assert.rejects(machines.enrollMachine({ code, hostname: "Dev-Box", os: "linux", arch: "x64" }), { status: 404 });

  const second = await pair("owner-a");
  assert.equal(second.machine.name, "dev-box-2");
  assert.equal((await pair("owner-b")).machine.name, "dev-box");
  assert.equal(machines.machineNameFromHostname("--My_Mac--.lan"), "my-mac");
  assert.equal(machines.machineNameFromHostname("…"), "machine");

  const response = await router.request("/spaces", { headers: { [MACHINE_CREDENTIAL_HEADER]: first.credential } });
  assert.deepEqual(await response.json(), { spaces: [] });
  assert.equal((await router.request("/spaces", { headers: { [MACHINE_CREDENTIAL_HEADER]: "chm_wrong" } })).status, 401);
  const token = await router.request("/token", { method: "POST", headers: { [MACHINE_CREDENTIAL_HEADER]: first.credential } });
  assert.equal((await token.json() as { relayUrl: string }).relayUrl, "wss://relay.test/machine");
});

test("a transfer ticket pins one method and path on an online machine accessible to the caller", async () => {
  const { machineTransferTicket } = await import("../src/machine-transfer.js");
  const { machine } = await pair("transfer-owner", "studio");
  const path = "~/work/a file";
  const ticket = (method: string, file = path, user = "transfer-owner") => machineTransferTicket(user, machine.name, { method, path: file });
  await assert.rejects(ticket("PUT"), { status: 409 });
  await relayCall("connected", machine.id, { connectionId: "transfer-conn" });
  await assert.rejects(ticket("GET", path, "stranger"), { status: 404 });
  await assert.rejects(machineTransferTicket("transfer-owner", machine.name, { path, method: "PUT", machineId: "stale" }), { status: 409 });
  await assert.rejects(ticket("DELETE"), { status: 400 });
  for (const invalid of ["relative", "~/../file", "/dir/", "/bad\0name"]) await assert.rejects(ticket("GET", invalid), { status: 400 });
  for (const method of ["GET", "PUT"]) {
    const result = await ticket(method);
    assert.equal(result.url, `https://relay.test/machines/${machine.id}/transfer`);
    const claims = JSON.parse(Buffer.from(result.token.split(".")[1]!, "base64url").toString());
    assert.equal(claims.path, path);
    assert.equal(claims.mid, machine.id);
    assert.equal(claims.space, "");
    assert.equal(claims.exp - claims.iat, 60);
    assert.deepEqual(claims.scope, [method === "GET" ? "transfer:read" : "transfer:write"]);
  }
});

test("wrong pairing codes are limited, but a right one always pairs", async () => {
  const { code } = await machines.createMachinePairing("owner-limit");
  const minute = Math.floor(Date.now() / 60_000);
  for (const window of [minute, minute + 1]) redis.values.set(`machine:pairing:failures:${window}`, "600");
  await assert.rejects(machines.enrollMachine({ code: "WRONG-CODE-XXXX", hostname: "limited", os: "linux", arch: "x64" }), { status: 429 });
  assert.equal((await machines.enrollMachine({ code, hostname: "limited", os: "linux", arch: "x64" })).machine.name, "limited");
  for (const window of [minute, minute + 1]) redis.values.delete(`machine:pairing:failures:${window}`);
});

test("a deactivated owner's machines are refused until the account returns", async () => {
  const { machine, credential } = await pair("owner-closed", "closed");
  await client.query("INSERT INTO v2.user_profiles (user_uuid, logto_user_id, display_name, source, deactivated_at) VALUES ($1, $1, 'Closed', '{}', now())", ["owner-closed"]);
  const token = () => router.request("/token", { method: "POST", headers: { [MACHINE_CREDENTIAL_HEADER]: credential } });
  assert.equal((await token()).status, 403);
  assert.equal((await relayCall("connected", machine.id, { connectionId: "conn-closed" })).status, 403);
  await machines.reconnectUserMachines("owner-closed");
  assert.ok(controls.some((url) => url.endsWith(`/internal/machines/${machine.id}/reconnect`)));

  await client.query("UPDATE v2.user_profiles SET deactivated_at = NULL WHERE user_uuid = $1", ["owner-closed"]);
  assert.equal((await token()).status, 200);
  assert.equal((await relayCall("connected", machine.id, { connectionId: "conn-open" })).status, 200);
});

test("a machine serves the owner's local Spaces, one per folder", async () => {
  const { machine, credential } = await pair("owner-c", "studio");
  const spaceId = await localSpace("owner-c");
  await machines.bindMachineSpace("owner-c", machine.name, spaceId, "/home/c/project");
  assert.ok(controls.some((url) => url.endsWith(`/internal/machines/${machine.id}/sync`)));
  const assigned = await router.request("/spaces", { headers: { [MACHINE_CREDENTIAL_HEADER]: credential } });
  const assignment = await assigned.json() as { spaces: { spaceId: string; root: string; binding: string }[] };
  assert.deepEqual(assignment.spaces.map(({ spaceId: id, root }) => ({ spaceId: id, root })), [{ spaceId, root: "/home/c/project" }]);
  assert.match(assignment.spaces[0]?.binding ?? "", /^[0-9a-f-]{36}$/);
  const firstBinding = assignment.spaces[0]?.binding;
  await machines.bindMachineSpace("owner-c", machine.name, spaceId, "/home/c/project");
  assert.equal((await machines.machineAssignments(machine.id)).spaces[0]?.binding, firstBinding);

  const spaced = await localSpace("owner-c", "Spaced");
  await machines.bindMachineSpace("owner-c", machine.name, spaced, "/home/c/project ");
  assert.equal((await machines.machineAssignments(machine.id)).spaces.find((item) => item.spaceId === spaced)?.root, "/home/c/project ");

  await assert.rejects(machines.bindMachineSpace("owner-c", machine.name, await localSpace("owner-c"), "/home/c/project"), { status: 409 });
  await assert.rejects(machines.bindMachineSpace("owner-c", machine.name, await localSpace("owner-c", "Cloud", "cloud"), "/home/c/cloud"), { status: 409 });
  await assert.rejects(machines.bindMachineSpace("owner-c", machine.name, await localSpace("owner-c", "Slash", "local"), "/home/c/project/"), { status: 409 });
  await assert.rejects(machines.bindMachineSpace("owner-c", machine.name, await localSpace("someone-else"), "/home/c/theirs"), { status: 404 });
  await assert.rejects(machines.bindMachineSpace("owner-c", machine.name, spaceId, "relative/path"), { status: 400 });
  const running = await localSpace("owner-c");
  redis.values.set(runtimeRegistrationKey(running), "{}");
  await assert.rejects(machines.bindMachineSpace("owner-c", machine.name, running, "/home/c/running"), { status: 409, message: /cohub runtime down/ });
});

test("the relay's reports decide what is served, and only for the current connection", async () => {
  const { machine } = await pair("owner-d", "render");
  const served = await localSpace("owner-d", "Served");
  const broken = await localSpace("owner-d", "Broken");
  await machines.bindMachineSpace("owner-d", machine.name, served, "/srv/served");
  await machines.bindMachineSpace("owner-d", machine.name, broken, "/srv/missing");

  const binding = (await machines.machineAssignments(machine.id)).spaces.find((item) => item.spaceId === served)?.binding;
  assert.ok(binding);
  const peer = signRelayToken(relay.secret, { kind: "peer", sub: "user", mid: machine.id, space: served, scope: ["session"] }, 60).token;
  assert.equal((await relayCall("connected", machine.id, { connectionId: "c1" }, peer)).status, 401);
  assert.equal((await relayCall("connected", machine.id, { connectionId: "c1" })).status, 200);
  assert.equal((await relayCall("serving", machine.id, { connectionId: "c1", spaces: [{ spaceId: served, binding }, { spaceId: broken, error: "no such folder" }, { spaceId: "not-bound" }] })).status, 200);

  const ready = await sandboxRow(served);
  assert.equal(ready?.status, "ready");
  assert.equal(ready?.meta?.wsEndpoint, `wss://relay.test/spaces/${served}/session`);
  const connection = resolveSandboxConnectionOptions({ spaceId: served, sandbox: { ...ready, machineId: ready?.machine_id }, signingKey: "unused", relay });
  assert.equal(connection.wsUrl, `wss://relay.test/spaces/${served}/session`);
  assert.match(connection.headers.authorization ?? "", /^Bearer /);
  assert.equal((await sandboxRow(broken))?.status, "stopped");

  const listed = await machines.listMachines("owner-d");
  const view = listed.machines.find((item) => item.id === machine.id);
  assert.equal(view?.online, true);
  assert.deepEqual(view?.spaces.map((space) => [space.name, space.status, space.error]), [["Broken", "error", "no such folder"], ["Served", "serving", null]]);
  assert.ok(published.some((event) => event.rooms?.some((room) => room.includes("owner-d"))));

  // A report for the folder a Space was bound to before does not mark its new folder ready.
  await machines.bindMachineSpace("owner-d", machine.name, served, "/srv/served-elsewhere");
  assert.equal((await sandboxRow(served))?.status, "stopped");
  await relayCall("serving", machine.id, { connectionId: "c1", spaces: [{ spaceId: served, binding }, { spaceId: broken, error: "no such folder" }] });
  assert.equal((await sandboxRow(served))?.status, "stopped");
  const rebound = (await machines.machineAssignments(machine.id)).spaces.find((item) => item.spaceId === served)?.binding;
  assert.ok(rebound && rebound !== binding);
  await relayCall("serving", machine.id, { connectionId: "c1", spaces: [{ spaceId: served, binding: rebound }, { spaceId: broken, error: "no such folder" }] });
  assert.equal((await sandboxRow(served))?.status, "ready");

  // A replaced connection closes after its successor connected; its report changes nothing.
  await relayCall("connected", machine.id, { connectionId: "c2" });
  await relayCall("disconnected", machine.id, { connectionId: "c1" });
  assert.equal((await sandboxRow(served))?.status, "ready");
  await relayCall("disconnected", machine.id, { connectionId: "c2" });
  assert.equal((await sandboxRow(served))?.status, "stopped");
  assert.equal((await sandboxRow(served))?.meta?.wsEndpoint, undefined);
  assert.equal((await machines.listMachines("owner-d")).machines.find((item) => item.id === machine.id)?.online, false);
  assert.throws(() => resolveSandboxConnectionOptions({ spaceId: served, sandbox: { provider: "local", status: "stopped", machineId: machine.id }, signingKey: "unused", relay }));
});

test("an agent's heartbeat neither takes a served Space offline nor revives a disconnected one", async () => {
  const { machine } = await pair("owner-heartbeat", "beat");
  const spaceId = await localSpace("owner-heartbeat");
  await machines.bindMachineSpace("owner-heartbeat", machine.name, spaceId, "/srv/beat");
  await relayCall("connected", machine.id, { connectionId: "c1" });
  await relayCall("serving", machine.id, { connectionId: "c1", spaces: [{ spaceId }] });
  const lifecycle = createSandboxLifecycleController({ db: drizzle(client, { schema }) as never, infra: null });
  const heartbeat = () => lifecycle.recordHeartbeat({ spaceId, heartbeat: { sandboxId: "beat", status: "ready" } as never });
  const connect = async () => {
    const row = await sandboxRow(spaceId);
    return resolveSandboxConnectionOptions({ spaceId, sandbox: { ...row, machineId: row?.machine_id }, signingKey: "unused", relay });
  };

  await heartbeat();
  assert.ok(await connect());
  assert.equal((await machines.listMachines("owner-heartbeat")).machines[0]?.spaces[0]?.status, "serving");

  await relayCall("disconnected", machine.id, { connectionId: "c1" });
  await heartbeat();
  await assert.rejects(connect(), /offline/);
  assert.equal((await sandboxRow(spaceId))?.status, "stopped");
});

test("removing a machine keeps its Spaces and ends its connection", async () => {
  const { machine, credential } = await pair("owner-e", "laptop");
  const spaceId = await localSpace("owner-e");
  await machines.bindMachineSpace("owner-e", machine.name, spaceId, "/home/e");
  await relayCall("connected", machine.id, { connectionId: "c1" });
  await relayCall("serving", machine.id, { connectionId: "c1", spaces: [{ spaceId }] });

  await machines.renameMachine("owner-e", "laptop", "work-laptop");
  await assert.rejects(machines.renameMachine("owner-e", "work-laptop", "Bad Name"), { status: 400 });
  await machines.removeMachine("owner-e", "work-laptop");

  const row = await sandboxRow(spaceId);
  assert.deepEqual([row?.provider, row?.status, row?.machine_id, row?.machine_root], ["local", "stopped", null, null]);
  assert.ok(controls.some((url) => url.endsWith(`/internal/machines/${machine.id}/evict`)));
  assert.equal((await router.request("/spaces", { headers: { [MACHINE_CREDENTIAL_HEADER]: credential } })).status, 401);
  assert.equal((await relayCall("connected", machine.id, { connectionId: "c2" })).status, 404);
  assert.deepEqual((await machines.listMachines("owner-e")).machines, []);
});

test("a machine's file links go to the relay, pinned to one version", () => {
  const machineId = crypto.randomUUID();
  const spaceId = crypto.randomUUID();
  const link = new URL(localFileUrls(spaceId, "clips/a b.mp4", "10:20:30", machineId).url);
  assert.equal(`${link.origin}${link.pathname}`, `https://relay.test/spaces/${spaceId}/files`);
  assert.equal(link.searchParams.get("path"), "clips/a b.mp4");
  const claims = JSON.parse(Buffer.from(link.searchParams.get("token")?.split(".")[1] ?? "", "base64url").toString());
  assert.deepEqual([claims.kind, claims.mid, claims.space, claims.scope, claims.path, claims.version], ["peer", machineId, spaceId, ["files:read"], "clips/a b.mp4", "10:20:30"]);
  assert.match(localFileUrls(spaceId, "a.mp4", "1", null).url, /^https:\/\/api\.test\/api\/spaces\/.+\/fs\/stream\?ticket=/);
});

test("a machine's file changes reach its own Spaces only, from its current connection", async () => {
  const { machine } = await pair("owner-f", "watcher");
  const spaceId = await localSpace("owner-f");
  const foreign = await localSpace("owner-g");
  await machines.bindMachineSpace("owner-f", machine.name, spaceId, "/w");
  await relayCall("connected", machine.id, { connectionId: "c1" });
  const change = { seq: 7, changes: [{ type: "created", path: "notes.md", nodeType: "file" }] };
  const events = [{ space: spaceId, type: "fs.changed", payload: change }, { space: foreign, type: "fs.changed", payload: change }, { space: spaceId, type: "unknown", payload: {} }];

  assert.equal((await relayCall("events", machine.id, { connectionId: "stale", events })).status, 200);
  assert.equal(spaceEvents.length, 0);
  assert.equal((await relayCall("events", machine.id, { connectionId: "c1", events })).status, 200);
  assert.deepEqual(spaceEvents.map((event) => [event.spaceId, event.type, event.payload.source, event.payload.seq]), [[spaceId, "space.fs.changed", "sandbox-watch", 7]]);
});

test("a Space's Runtime status follows its machine and names neither it nor its folder", async () => {
  const { machine } = await pair("owner-runtime", "secret-name");
  const spaceId = await localSpace("owner-runtime");
  await machines.bindMachineSpace("owner-runtime", machine.name, spaceId, "/home/private");
  const read = async () => machines.machineRuntimeStatus({ machineId: machine.id, status: String((await sandboxRow(spaceId))?.status) });
  const runtimeEvents = () => published.splice(0).filter((event) => (event as { type?: string }).type === "space.runtime.changed").length;
  const serving = (items: unknown[]) => relayCall("serving", machine.id, { connectionId: "c1", spaces: items });

  await relayCall("connected", machine.id, { connectionId: "c1" });
  runtimeEvents();
  await serving([{ spaceId }]);
  assert.equal(runtimeEvents(), 1);
  const status = await read();
  assert.deepEqual([status.online, status.machine], [true, { os: "linux", online: true }]);
  assert.doesNotMatch(JSON.stringify(status), /secret-name|private/);
  await serving([{ spaceId }]);
  assert.equal(runtimeEvents(), 0);
  const capabilities = { harnesses: ["claude" as const], models: [] };
  const chatSync = { harnesses: ["claude"], state: "importing", files: 3, done: 1, failed: 0 };
  const registration = { version: 1, spaceId, connectionId: crypto.randomUUID(), runtimeId: crypto.randomUUID(), endpoint: "ws://gateway", ownerUserId: "owner-runtime", capabilities, chatSync };
  const row = { machineId: machine.id, status: "ready" };
  const running = await machines.machineRuntimeStatus(row, registration as unknown as Parameters<typeof machines.machineRuntimeStatus>[1]);
  assert.deepEqual(running.machine?.chatSync, chatSync);
  assert.deepEqual([running.capabilities, running.runtimeId], [capabilities, registration.runtimeId]);

  await serving([{ spaceId, error: "cannot open /home/private" }]);
  assert.equal(runtimeEvents(), 1);
  const failed = await read();
  assert.deepEqual([failed.online, failed.machine?.online], [false, true]);
  assert.doesNotMatch(JSON.stringify(failed), /private/);

  await relayCall("disconnected", machine.id, { connectionId: "c1" });
  assert.equal(runtimeEvents(), 1);
  assert.equal((await read()).machine?.online, false);
});

test("a machine's Harness token opens only its owner's Space, only for what a Runtime needs, while it serves it", async () => {
  const { Hono } = await import("hono");
  const { authenticateMachineRuntime, machineRuntimeMayCall } = await import("../src/machine-runtime.js");
  const { hasPermission } = await import("../src/permissions.js");
  const { getOptionalAuth } = await import("../src/lib/middleware.js");
  const { machine, credential } = await pair("owner-harness", "coder");
  const spaceId = await localSpace("owner-harness");
  const other = await localSpace("owner-harness", "Other");
  await machines.bindMachineSpace("owner-harness", machine.name, spaceId, "/work");
  const request = (id: string, key = credential) => router.request(`/spaces/${id}/runtime-token`, { method: "POST", headers: { [MACHINE_CREDENTIAL_HEADER]: key } });
  assert.equal((await request(spaceId, "chm_wrong")).status, 401);
  assert.equal((await request(other)).status, 403);
  const { token } = await (await request(spaceId)).json() as { token: string };

  const principal = await authenticateMachineRuntime(token);
  assert.ok(principal && principal !== "refused");
  const app = new Hono<{ Variables: { principal: unknown } }>().get("/", async (c) => {
    c.set("principal", { type: "machine_runtime", machineRuntime: principal });
    const user = getOptionalAuth(c);
    const can = (permission: Parameters<typeof hasPermission>[1], id: string) => hasPermission(user, permission, { spaceId: id });
    return c.json([await can("sandbox.manage", spaceId), await can("space.edit", spaceId), await can("sandbox.manage", other), await can("space.create", spaceId)]);
  });
  assert.deepEqual(await (await app.request("/")).json(), [true, false, false, false]);
  const id = crypto.randomUUID();
  for (const [method, path] of [["POST", `/api/spaces/${id}/runtime/archives/prepare`], ["POST", `/api/spaces/${id}/runtime/archives/commit`], ["GET", `/api/spaces/${id}/runtime/archives/${id}/${id}`], ["GET", `/api/sessions/${id}/turns`], ["GET", `/api/sessions/${id}/turns/${id}`], ["POST", `/api/sessions/${id}/turns/${id}/signed-urls`]] as const) {
    assert.ok(machineRuntimeMayCall(method, path), path);
  }
  for (const [method, path] of [["GET", "/api/me/machines"], ["POST", `/api/spaces/${id}/prompt`], ["DELETE", `/api/spaces/${id}`], ["GET", `/api/spaces/${id}/runtime/archives/../../../me`]] as const) {
    assert.equal(machineRuntimeMayCall(method, path), false, path);
  }
  assert.equal(await authenticateMachineRuntime(`${token.slice(0, -4)}AAAA`), null);

  // It registers the Harnesses; the files stay with the relay, and a signed-in CLI cannot take the Space over.
  const { authorizeLocalSandbox } = await import("../src/lib/sandbox/authorize-local-sandbox.js");
  const authorize = async (as: unknown, purpose?: string, target = spaceId) => (await new Hono<{ Variables: { principal: unknown } }>()
    .use(async (c, next) => { c.set("principal", as); await next(); })
    .post("/", authorizeLocalSandbox)
    .request("/", { method: "POST", headers: { "content-type": "application/json", "x-worker-secret": "worker-secret" }, body: JSON.stringify({ spaceId: target, purpose }) })).status;
  const asMachine = { type: "machine_runtime", machineRuntime: principal };
  assert.equal(await authorize(asMachine, "harness"), 200);
  assert.equal(await authorize(asMachine, "files"), 409);
  assert.equal(await authorize(asMachine), 409);
  assert.equal(await authorize(asMachine, "harness", other), 403);
  await client.query("INSERT INTO v2.space_members (space_id, user_id, role, created_by, updated_by) VALUES ($1, 'owner-harness', 'host', 'owner-harness', 'owner-harness')", [spaceId]);
  assert.equal(await authorize({ type: "user", user: { uuid: "owner-harness" } }, "harness"), 409);

  // Its own lease does not keep the Space from moving; the old token and lease end with the binding.
  redis.values.set(runtimeRegistrationKey(spaceId), "{}");
  await machines.bindMachineSpace("owner-harness", machine.name, spaceId, "/moved");
  assert.equal(redis.values.has(runtimeRegistrationKey(spaceId)), false);
  assert.equal(await authenticateMachineRuntime(token), "refused");

  await profile("owner-harness", "harnessowner");
  await profile("guest-harness", "harnessguest");
  await machines.shareMachine("owner-harness", machine.name, "harnessguest");
  const theirs = await localSpace("guest-harness");
  await machines.bindMachineSpace("guest-harness", `harnessowner/${machine.name}`, theirs, "/theirs");
  assert.equal((await request(theirs)).status, 403);
});

async function profile(userId: string, username: string) {
  await client.query("INSERT INTO v2.user_profiles (user_uuid, logto_user_id, display_name, username, source) VALUES ($1, $1, $2, $2, '{}')", [userId, username]);
}

test("display tickets require the owner, not a grant, app or execution token", async () => {
  const { Hono } = await import("hono");
  const me = (await import("../src/routes/me-machines.route.js")).default;
  const { machine } = await onlineMachine("display-owner", "screenhost");
  await profile("display-guest", "screenuser");
  await machines.shareMachine("display-owner", "gpu", "screenuser");
  const request = (principal: unknown, action = "snapshot", name = "gpu") => {
    const app = new Hono();
    app.use(async (c, next) => {
      c.set("principal", principal);
      await next();
    });
    return app.route("/", me).request(`/machines/${encodeURIComponent(name)}/display/${action}`, { method: "POST" });
  };
  const owner = { type: "user", user: { uuid: "display-owner" } };
  assert.equal((await request(null)).status, 401);
  assert.equal((await request({ type: "execution", execution: { actorUserId: "display-owner" } })).status, 403);
  assert.equal((await request({ type: "app_session", appSession: { userUuid: "display-owner" } })).status, 403);
  assert.equal((await request({ type: "user", user: { uuid: "display-guest" } }, "input", "screenhost/gpu")).status, 404);
  assert.equal((await request(owner, "snapshot", "screenhost/gpu")).status, 200);
  assert.equal((await request(owner, "enable")).status, 400);
  for (const [action, scope] of [["snapshot", ["display:read"]], ["input", ["display:input"]], ["live", ["display:read", "display:input"]]] as const) {
    const response = await request(owner, action);
    assert.equal(response.status, 200);
    assert.match(response.headers.get("cache-control") ?? "", /no-store/);
    const ticket = await response.json() as { token: string; url: string; iceServers?: unknown };
    assert.equal(ticket.url, `${relay.url}/machines/${machine.id}/display/${action}`);
    const claims = JSON.parse(Buffer.from(ticket.token.split(".")[1] ?? "", "base64url").toString());
    assert.deepEqual([claims.sub, claims.mid, claims.space, claims.scope, claims.exp - claims.iat], ["display-owner", machine.id, "", scope, 30]);
    assert.equal(Array.isArray(ticket.iceServers), action === "live");
  }
  await machines.removeMachine("display-owner", "gpu");
  assert.equal((await request(owner)).status, 404);
});

test("only a machine's owner allows its ports and folders, and allows a folder by serving it", async () => {
  const { Hono } = await import("hono");
  const me = (await import("../src/routes/me-machines.route.js")).default;
  await onlineMachine("allow-owner", "allowhost");
  await profile("allow-guest", "allowguest");
  await machines.shareMachine("allow-owner", "gpu", "allowguest");
  const user = (uuid: string) => ({ type: "user", user: { uuid } });
  const request = (principal: unknown, method: string, path: string, body?: unknown) => {
    const app = new Hono();
    app.use(async (c, next) => {
      c.set("principal", principal);
      await next();
    });
    return app.route("/", me).request(path, { method, headers: { "content-type": "application/json" }, body: body === undefined ? undefined : JSON.stringify(body) });
  };
  const changes: unknown[] = [];
  let status = 200;
  answer = (path, init) => {
    if (path.endsWith("/ports")) return Response.json([{ port: 5173, label: "k3f9a2m7qx" }]);
    if (!path.endsWith("/settings")) return Response.json({ ok: true });
    changes.push(JSON.parse(String(init.body)));
    return Response.json(status === 200 ? { ports: [5173], folder: "/data/real" } : { message: "/data/link does not exist on this computer" }, { status });
  };

  for (const [method, path, body] of [["PUT", "ports/5173"], ["DELETE", "ports/5173"], ["PUT", "folders", { path: "/data" }], ["GET", "folders?all=true"]] as const) {
    assert.equal((await request({ type: "execution", execution: { actorUserId: "allow-owner" } }, method, `/machines/gpu/${path}`, body)).status, 403);
    assert.equal((await request(user("allow-guest"), method, `/machines/allowhost%2Fgpu/${path}`, body)).status, 404);
  }
  const theirs = await localSpace("allow-guest");
  assert.equal((await request(user("allow-guest"), "PUT", `/machines/allowhost%2Fgpu/spaces/${theirs}`, { root: "/data/theirs" })).status, 200);
  assert.equal((await sandboxRow(theirs))?.machine_root, "/data/theirs");
  assert.deepEqual(changes, []);

  assert.equal((await request(user("allow-owner"), "PUT", "/machines/gpu/ports/0")).status, 400);
  const ports = await (await request(user("allow-owner"), "PUT", "/machines/gpu/ports/5173")).json();
  assert.deepEqual(ports, { ports: [{ port: 5173, url: "https://k3f9a2m7qx-relay.test/", expiresIn: null }] });
  assert.deepEqual(await (await request(user("allow-owner"), "PUT", "/machines/gpu/folders", { path: "/data/link" })).json(), { path: "/data/real" });
  const mine = await localSpace("allow-owner");
  assert.equal((await request(user("allow-owner"), "PUT", `/machines/gpu/spaces/${mine}`, { root: "/data/link" })).status, 200);
  assert.equal((await sandboxRow(mine))?.machine_root, "/data/real");
  assert.deepEqual(changes, [{ allowPort: 5173 }, { allowFolder: "/data/link" }, { allowFolder: "/data/link" }]);

  status = 422;
  const missing = await request(user("allow-owner"), "PUT", "/machines/gpu/folders", { path: "/data/link" });
  assert.deepEqual([missing.status, await missing.json()], [409, { message: "/data/link does not exist on this computer" }]);
  status = 404;
  assert.match((await (await request(user("allow-owner"), "PUT", "/machines/gpu/ports/3000")).json() as { message: string }).message, /Update Cohub on gpu/);
  assert.equal((await request(user("allow-owner"), "PUT", `/machines/gpu/spaces/${mine}`, { root: "/data/old" })).status, 200);
});

test("transfer tickets require a current grant and a trusted caller", async () => {
  const { Hono } = await import("hono");
  const me = (await import("../src/routes/me-machines.route.js")).default;
  await onlineMachine("copy-owner", "copyhost");
  await profile("copy-guest", "copyguest");
  await machines.shareMachine("copy-owner", "gpu", "copyguest");
  const execution = { actorUserId: "copy-guest", scopes: [], source: "agent_turn", spaceId: await localSpace("copy-guest"), sessionId: crypto.randomUUID(), turnId: crypto.randomUUID() };
  const request = (principal: unknown) => {
    const app = new Hono();
    app.use(async (c, next) => {
      c.set("principal", principal);
      await next();
    });
    return app.route("/", me).request("/machines/copyhost%2Fgpu/transfer", {
      method: "POST", body: JSON.stringify({ path: "/work/input", method: "PUT" }),
    });
  };
  const agent = { type: "execution", execution };
  assert.equal((await request(null)).status, 401);
  assert.equal((await request({ type: "user", user: { uuid: "copy-guest" } })).status, 200);
  assert.equal((await request(agent)).status, 200);
  assert.equal((await request({ ...agent, execution: { ...execution, scopes: ["file.read"] } })).status, 403);
  await machines.unshareMachine("copy-owner", "gpu", "copy-guest");
  assert.equal((await request(agent)).status, 404);
});

test("a shared machine serves its grantees' own Spaces until the grant ends", async () => {
  await profile("owner-s", "alice");
  await profile("guest-s", "bob");
  await profile("other-s", "carol");
  const { machine, credential } = await pair("owner-s", "gpu");
  await assert.rejects(machines.bindMachineSpace("guest-s", "alice/gpu", await localSpace("guest-s"), "/srv/bob"), { status: 404 });

  await machines.shareMachine("owner-s", "gpu", "@Bob");
  await machines.shareMachine("owner-s", "gpu", "bob");
  const { rows: notices } = await client.query<{ payload: { machine?: string }; count: number }>("SELECT payload, count FROM v2.inbox_items WHERE recipient_id = $1", ["guest-s"]);
  assert.deepEqual(notices.map((notice) => [notice.payload.machine, notice.count]), [["alice/gpu", 1]]);
  await assert.rejects(machines.shareMachine("owner-s", "gpu", "alice"), { status: 400 });
  await assert.rejects(machines.shareMachine("owner-s", "gpu", "nobody"), { status: 404 });
  await assert.rejects(machines.shareMachine("guest-s", "alice/gpu", "carol"), { status: 404 });

  const ownerSpace = await localSpace("owner-s", "Alice work");
  const guestSpace = await localSpace("guest-s", "Bob work");
  await machines.bindMachineSpace("owner-s", "alice/gpu", ownerSpace, "/srv/alice");
  await machines.bindMachineSpace("guest-s", "alice/gpu", guestSpace, "/srv/bob");
  await assert.rejects(machines.bindMachineSpace("guest-s", "alice/gpu", await localSpace("guest-s"), "/srv/alice"), { status: 409 });
  await assert.rejects(machines.bindMachineSpace("guest-s", "alice/gpu", await localSpace("owner-s"), "/srv/taken"), { status: 404 });
  await assert.rejects(machines.bindMachineSpace("other-s", "alice/gpu", await localSpace("other-s"), "/srv/carol"), { status: 404 });
  await assert.rejects(machines.unbindMachineSpace("guest-s", "alice/gpu", ownerSpace), { status: 404 });
  await assert.rejects(machines.renameMachine("guest-s", "alice/gpu", "mine"), { status: 404 });
  await assert.rejects(machines.removeMachine("guest-s", "alice/gpu"), { status: 404 });

  const assigned = await (await router.request("/spaces", { headers: { [MACHINE_CREDENTIAL_HEADER]: credential } })).json() as { spaces: { spaceId: string }[] };
  assert.deepEqual(new Set(assigned.spaces.map((space) => space.spaceId)), new Set([ownerSpace, guestSpace]));

  const owned = (await machines.listMachines("owner-s")).machines[0];
  assert.deepEqual(owned?.spaces.map((space) => [space.name, space.owner.username]), [["Alice work", "alice"], ["Bob work", "bob"]]);
  assert.deepEqual(owned?.grants.map((grant) => grant.user.username), ["bob"]);
  const shared = (await machines.listMachines("guest-s")).shared;
  assert.deepEqual(shared.map((item) => [item.name, item.owner.username, item.spaces.map((space) => space.name)]), [["alice/gpu", "alice", ["Bob work"]]]);
  assert.ok(published.some((event) => event.rooms?.some((room) => room.includes("guest-s"))));

  controls.length = 0;
  await machines.unshareMachine("owner-s", "gpu", "guest-s");
  assert.ok(controls.some((url) => url.endsWith(`/internal/machines/${machine.id}/sync`)));
  assert.deepEqual([(await sandboxRow(guestSpace))?.machine_id, (await sandboxRow(ownerSpace))?.machine_id], [null, machine.id]);
  assert.deepEqual((await machines.listMachines("guest-s")).shared, []);
  await assert.rejects(machines.unshareMachine("owner-s", "gpu", "guest-s"), { status: 404 });
});

test("a grantee leaves a shared machine, and the owner may stop serving their Spaces", async () => {
  await profile("owner-l", "dana");
  await profile("guest-l", "erin");
  const { machine } = await pair("owner-l", "box");
  await machines.shareMachine("owner-l", "box", "erin");
  const first = await localSpace("guest-l");
  const second = await localSpace("guest-l");
  await machines.bindMachineSpace("guest-l", "dana/box", first, "/data/one");
  await machines.bindMachineSpace("guest-l", "dana/box", second, "/data/two");

  await machines.unbindMachineSpace("owner-l", "box", first);
  assert.equal((await sandboxRow(first))?.machine_id, null);
  await assert.rejects(machines.leaveMachine("owner-l", "box"), { status: 400 });

  await machines.leaveMachine("guest-l", "dana/box");
  assert.equal((await sandboxRow(second))?.machine_id, null);
  assert.deepEqual((await machines.listMachines("owner-l")).machines.find((item) => item.id === machine.id)?.grants, []);
  await assert.rejects(machines.leaveMachine("guest-l", "dana/box"), { status: 404 });
});

type RunResult = { exitCode: number | null; output: string; durationMs: number; termination: { reason: string; message?: string } };

async function taskRun(id: string) {
  const { rows } = await client.query<{ status: string; space_id: string | null; session_id: string | null; job_id: string; result: RunResult | null; payload: { data: Record<string, unknown> } }>(
    "SELECT status, space_id, session_id, job_id, result, payload FROM v2.task_runs WHERE id = $1", [id]);
  return rows[0];
}

const syncRuns = async (credential: string, report: { running: string[]; ending?: string[]; stopping?: boolean; instance?: string; ended: unknown[] }) => {
  const response = await router.request("/runs/sync", { method: "POST", headers: { [MACHINE_CREDENTIAL_HEADER]: credential, "content-type": "application/json" }, body: JSON.stringify(report) });
  assert.equal(response.status, 200);
  return response.json() as Promise<{ start: { id: string; command: string }[]; stop: string[] }>;
};

const end = (id: string, fields: Record<string, unknown> = {}) => ({ id, reason: "exited", exitCode: 0, output: "", outputTruncated: false, durationMs: 1500, ...fields });

async function onlineMachine(userId: string, username: string) {
  await profile(userId, username);
  const paired = await pair(userId, "gpu");
  await relayCall("connected", paired.machine.id, { connectionId: "c1" });
  return paired;
}

const run = (userId: string, name: string, command: string, chat: { spaceId: string; sessionId: string | null; turnId: string | null } | null = null, wake = false) =>
  runs.runOnMachine({ userId, name, command, source: "cli", chat, wake });

test("a command runs on a machine as a Task Run, until the machine reports how it ended", async () => {
  await profile("runner-o", "rita");
  const { machine, credential } = await pair("runner-o", "gpu");
  await assert.rejects(run("runner-o", "gpu", "nvidia-smi"), { status: 409 });
  await relayCall("connected", machine.id, { connectionId: "c1" });

  controls.length = 0;
  const { taskRunId } = await run("runner-o", "gpu", "python train.py");
  assert.ok(controls.some((url) => url.endsWith(`/internal/machines/${machine.id}/runs`)));
  assert.deepEqual(taskEvents, [{ type: "created", id: taskRunId, status: "pending" }]);
  const queued = await taskRun(taskRunId);
  assert.deepEqual([queued?.status, queued?.space_id, queued?.job_id, queued?.payload.data.cwd], ["pending", null, `machine:${taskRunId}`, "~"]);

  assert.deepEqual(await syncRuns(credential, { running: [], ended: [] }), { start: [{ id: taskRunId, command: "python train.py" }], stop: [] });
  assert.equal((await taskRun(taskRunId))?.status, "running");
  assert.deepEqual(await syncRuns(credential, { running: [taskRunId], ended: [] }), { start: [], stop: [] });
  assert.deepEqual((await machines.listMachines("runner-o")).machines[0]?.runs.map((item) => [item.command, item.status, item.user.username]), [["python train.py", "running", "rita"]]);

  await syncRuns(credential, { running: [], ended: [end(taskRunId, { exitCode: 2, output: "loss: nan" })] });
  const done = await taskRun(taskRunId);
  assert.deepEqual([done?.status, done?.result?.exitCode, done?.result?.output, done?.result?.durationMs, done?.result?.termination.reason], ["completed", 2, "loss: nan", 1500, "exited"]);
  assert.deepEqual((await machines.listMachines("runner-o")).machines[0]?.runs.map((item) => [item.status, item.exitCode]), [["exited", 2]]);
  await syncRuns(credential, { running: [], ended: [end(taskRunId, { exitCode: 0 })] });
  assert.equal((await taskRun(taskRunId))?.result?.exitCode, 2);

  const lost = await run("runner-o", "gpu", "make");
  await syncRuns(credential, { running: [], ended: [] });
  await syncRuns(credential, { running: [], ended: [] });
  assert.match((await taskRun(lost.taskRunId))?.result?.termination.message ?? "", /lost this command/);

  const late = await run("runner-o", "gpu", "make");
  await client.query("UPDATE v2.task_runs SET created_at = now() - interval '11 minutes' WHERE id = $1", [late.taskRunId]);
  assert.deepEqual((await syncRuns(credential, { running: [], ended: [] })).start, []);
  assert.match((await taskRun(late.taskRunId))?.result?.termination.message ?? "", /did not pick up/);

  const stranger = crypto.randomUUID();
  assert.deepEqual(await syncRuns(credential, { running: [stranger], ended: [end(stranger)] }), { start: [], stop: [stranger] });
  const malformed = await router.request("/runs/sync", { method: "POST", headers: { [MACHINE_CREDENTIAL_HEADER]: credential, "content-type": "application/json" }, body: JSON.stringify({ running: ["x"], ended: [] }) });
  assert.equal(malformed.status, 400);
});

test("runs reported as ending are not lost, and a stopping machine ends what it held", async () => {
  const { machine, credential } = await onlineMachine("ending-o", "eve");
  const ending = await run("ending-o", "gpu", "make big");
  const held = await run("ending-o", "gpu", "make hold");
  const queued = await run("ending-o", "gpu", "make later");
  assert.deepEqual((await syncRuns(credential, { running: [ending.taskRunId, held.taskRunId, queued.taskRunId], ended: [] })).start.map((item) => item.id).sort(), [ending.taskRunId, held.taskRunId, queued.taskRunId].sort());
  // The machine ended the first run but has sent no room for its end yet.
  assert.deepEqual(await syncRuns(credential, { running: [held.taskRunId, queued.taskRunId], ending: [ending.taskRunId], ended: [] }), { start: [], stop: [] });
  assert.equal((await taskRun(ending.taskRunId))?.status, "running");
  // Sandboxd is stopping: what it still held ends here, and a command sent before it returns is never started.
  const later = await run("ending-o", "gpu", "make never");
  assert.deepEqual(await syncRuns(credential, { running: [held.taskRunId, queued.taskRunId], ending: [ending.taskRunId], stopping: true, ended: [] }), { start: [], stop: [] });
  assert.match((await taskRun(held.taskRunId))?.result?.termination?.message ?? "", /sandboxd stopped/);
  assert.match((await taskRun(queued.taskRunId))?.result?.termination?.message ?? "", /sandboxd stopped/);
  assert.match((await taskRun(later.taskRunId))?.result?.termination?.message ?? "", /machine stopped/);
  assert.equal((await taskRun(ending.taskRunId))?.status, "running");
  await syncRuns(credential, { running: [], ended: [end(ending.taskRunId, { output: "done" })] });
  assert.equal((await taskRun(ending.taskRunId))?.status, "completed");
  assert.equal((await machines.machineDisconnected(machine.id, "c1")), true);
});

test("stopping a running command while its machine is offline waits for it, and removing a machine wakes the Chats", async () => {
  const { machine, credential } = await onlineMachine("wake-o", "wanda");
  const offline = await run("wake-o", "gpu", "sleep 100");
  await syncRuns(credential, { running: [offline.taskRunId], ended: [] });
  await machines.machineDisconnected(machine.id, "c1");
  await runs.stopMachineRun("wake-o", offline.taskRunId);
  // The command may still run on the offline machine: its stop waits for the machine's word.
  assert.equal((await taskRun(offline.taskRunId))?.status, "running");
  await relayCall("connected", machine.id, { connectionId: "c1b" });
  assert.deepEqual(await syncRuns(credential, { running: [offline.taskRunId], ended: [] }), { start: [], stop: [offline.taskRunId] });
  await syncRuns(credential, { running: [], ended: [end(offline.taskRunId, { reason: "aborted", exitCode: null, message: "Stopped" })] });
  assert.match((await taskRun(offline.taskRunId))?.result?.termination?.message ?? "", /Stopped/);

  const spaceId = await localSpace("wake-o");
  const sessionId = crypto.randomUUID();
  await client.query("INSERT INTO v2.space_members (space_id, user_id, role, created_by, updated_by) VALUES ($1, $2, 'host', $2, $2) ON CONFLICT DO NOTHING", [spaceId, "wake-o"]);
  await client.query("INSERT INTO v2.space_sessions (id, space_id, user_uuid, title) VALUES ($1, $2, $3, 'Chat')", [sessionId, spaceId, "wake-o"]);
  await relayCall("connected", machine.id, { connectionId: "c2" });
  const left = await run("wake-o", "gpu", "make docs", { spaceId, sessionId, turnId: null }, true);
  const stopped = await run("wake-o", "gpu", "make clean", { spaceId, sessionId, turnId: null }, true);
  await runs.stopMachineRun("wake-o", stopped.taskRunId);
  await machines.removeMachine("wake-o", "gpu");
  assert.equal(prompts.length, 1);
  assert.match(prompts[0]?.text ?? "", /make docs/);
  assert.equal((await taskRun(left.taskRunId))?.status, "completed");
});

test("only the sandboxd instance behind the current connection claims or loses runs", async () => {
  const { machine, credential } = await onlineMachine("fence-o", "fay");
  const first = "a".repeat(32);
  const second = "b".repeat(32);
  await relayCall("connected", machine.id, { connectionId: "c1", instance: first });
  const early = await run("fence-o", "gpu", "make one");
  assert.deepEqual((await syncRuns(credential, { running: [], ended: [], instance: first })).start.map((item) => item.id), [early.taskRunId]);

  // The replacement connects: the old instance's closing report must not end what the new one runs.
  await relayCall("connected", machine.id, { connectionId: "c2", instance: second });
  const next = await run("fence-o", "gpu", "make two");
  assert.deepEqual(await syncRuns(credential, { running: [], ending: [], stopping: true, ended: [], instance: first }), { start: [], stop: [] });
  assert.equal((await taskRun(early.taskRunId))?.status, "running");
  // But a run the old instance saw end really ended, and its answer is kept.
  assert.deepEqual(await syncRuns(credential, { running: [], ended: [end(early.taskRunId, { output: "old" })], instance: first }), { start: [], stop: [] });
  assert.equal((await taskRun(early.taskRunId))?.status, "completed");
  const orders = await syncRuns(credential, { running: [], ending: [], ended: [], instance: second });
  assert.deepEqual(orders.start.map((item) => item.id), [next.taskRunId]);
  assert.equal((await taskRun(next.taskRunId))?.status, "running");

  const later = await run("fence-o", "gpu", "make three");
  assert.deepEqual(await syncRuns(credential, { running: [], ended: [], instance: first }), { start: [], stop: [] });
  assert.equal((await taskRun(later.taskRunId))?.status, "pending");
  assert.deepEqual((await syncRuns(credential, { running: [next.taskRunId], ended: [], instance: second })).start.map((item) => item.id), [later.taskRunId]);
});

test("the name \"shared\" is reserved for routes", async () => {
  await profile("reserved-o", "rae");
  const paired = await pair("reserved-o", "shared");
  assert.equal(paired.machine.name, "shared-2");
  await assert.rejects(machines.renameMachine("reserved-o", "shared-2", "shared"), { status: 400 });
});

test("a run stops at once before it starts, and on its machine once it runs", async () => {
  const { credential } = await onlineMachine("stopper-o", "sam");
  const early = await run("stopper-o", "gpu", "sleep 100");
  await runs.stopMachineRun("stopper-o", early.taskRunId);
  assert.equal((await taskRun(early.taskRunId))?.result?.termination.message, "Stopped before it started");
  await assert.rejects(runs.stopMachineRun("stopper-o", early.taskRunId), { status: 409 });

  const later = await run("stopper-o", "gpu", "sleep 100");
  assert.deepEqual((await syncRuns(credential, { running: [], ended: [] })).start.map((item) => item.id), [later.taskRunId]);
  controls.length = 0;
  await runs.stopMachineRun("stopper-o", later.taskRunId);
  assert.equal((await taskRun(later.taskRunId))?.status, "running");
  assert.ok(controls.some((url) => url.endsWith("/runs")));
  assert.deepEqual(await syncRuns(credential, { running: [later.taskRunId], ended: [] }), { start: [], stop: [later.taskRunId] });
  await syncRuns(credential, { running: [], ended: [end(later.taskRunId, { reason: "aborted", exitCode: null, message: "Stopped" })] });
  assert.deepEqual([(await taskRun(later.taskRunId))?.status, (await taskRun(later.taskRunId))?.result?.termination.reason], ["completed", "aborted"]);
  await assert.rejects(runs.stopMachineRun("someone-else", later.taskRunId), { status: 404 });
});

test("a run an agent left running tells its Chat how it ended, unless someone stopped it", async () => {
  const { credential } = await onlineMachine("chat-o", "cleo");
  const spaceId = await localSpace("chat-o");
  const sessionId = crypto.randomUUID();
  await client.query("INSERT INTO v2.space_members (space_id, user_id, role, created_by, updated_by) VALUES ($1, $2, 'host', $2, $2) ON CONFLICT DO NOTHING", [spaceId, "chat-o"]);
  await client.query("INSERT INTO v2.space_sessions (id, space_id, user_uuid, title) VALUES ($1, $2, $3, 'Chat')", [sessionId, spaceId, "chat-o"]);
  const chat = { spaceId, sessionId, turnId: crypto.randomUUID() };
  const left = await run("chat-o", "gpu", "make render", chat, true);
  const waited = await run("chat-o", "gpu", "make test", chat, false);
  const stopped = await run("chat-o", "gpu", "make clean", chat, true);
  assert.deepEqual([(await taskRun(left.taskRunId))?.space_id, (await taskRun(left.taskRunId))?.session_id], [spaceId, chat.sessionId]);
  await syncRuns(credential, { running: [], ended: [] });
  await runs.stopMachineRun("chat-o", stopped.taskRunId);
  await syncRuns(credential, { running: [], ended: [end(left.taskRunId, { output: "rendered" }), end(waited.taskRunId), end(stopped.taskRunId, { reason: "aborted", exitCode: null })] });
  assert.equal(prompts.length, 1);
  assert.equal(prompts[0]?.sessionId, chat.sessionId);
  assert.match(prompts[0]?.text ?? "", /^Command on gpu finished\.[\s\S]*make render[\s\S]*rendered/);
});

test("grantees run commands on a shared machine; ending the grant stops them, removing the machine ends every run", async () => {
  const { machine, credential } = await onlineMachine("share-o", "olga");
  await profile("share-g", "gus");
  await profile("share-x", "xena");
  await machines.shareMachine("share-o", "gpu", "gus");
  const mine = await run("share-o", "gpu", "htop");
  const theirs = await run("share-g", "olga/gpu", "nvidia-smi");
  const queuedTheirs = await run("share-g", "olga/gpu", "make");
  await assert.rejects(run("share-x", "olga/gpu", "rm -rf ~"), { status: 404 });
  const queuedElsewhere = await taskRun(theirs.taskRunId);
  assert.equal((queuedElsewhere?.payload.data.machine as { name?: string } | undefined)?.name, "olga/gpu");

  assert.deepEqual((await machines.listMachines("share-o")).machines[0]?.runs.map((item) => [item.command, item.user.username]), [["make", "gus"], ["nvidia-smi", "gus"], ["htop", "olga"]]);
  assert.deepEqual((await machines.listMachines("share-g")).shared[0]?.runs.map((item) => item.command), ["make", "nvidia-smi"]);

  const link = await runs.machineRunOutputLink("share-o", theirs.taskRunId);
  assert.equal(link.url, `${relay.url}/machines/${machine.id}/runs/${theirs.taskRunId}/output`);
  const claims = JSON.parse(Buffer.from(link.token.split(".")[1] ?? "", "base64url").toString()) as Record<string, unknown>;
  assert.deepEqual([claims.kind, claims.mid, claims.space, claims.scope, claims.run, claims.sub], ["peer", machine.id, "", ["runs:read"], theirs.taskRunId, "share-o"]);
  await runs.machineRunOutputLink("share-g", theirs.taskRunId);
  await assert.rejects(runs.machineRunOutputLink("share-g", mine.taskRunId), { status: 404 });
  await assert.rejects(runs.machineRunOutputLink("share-x", theirs.taskRunId), { status: 404 });

  await syncRuns(credential, { running: [], ended: [] });
  await client.query("UPDATE v2.task_runs SET status = 'pending', started_at = null WHERE id = $1", [queuedTheirs.taskRunId]);
  controls.length = 0;
  await machines.unshareMachine("share-o", "gpu", "share-g");
  assert.ok(controls.some((url) => url.endsWith("/runs")));
  assert.equal((await taskRun(queuedTheirs.taskRunId))?.result?.termination.message, "The machine is no longer shared with you");
  assert.deepEqual((await syncRuns(credential, { running: [mine.taskRunId, theirs.taskRunId], ended: [] })).stop, [theirs.taskRunId]);
  await assert.rejects(runs.machineRunOutputLink("share-g", theirs.taskRunId), { status: 404 });

  await machines.removeMachine("share-o", "gpu");
  assert.deepEqual([(await taskRun(mine.taskRunId))?.status, (await taskRun(mine.taskRunId))?.result?.termination.message], ["completed", "The machine was removed from Cohub"]);
  assert.equal((await client.query("SELECT 1 FROM v2.machine_runs WHERE machine_id = $1", [machine.id])).rows.length, 0);
});

async function machineRequest(principal: unknown, path: string, init?: RequestInit) {
  const { Hono } = await import("hono");
  const me = (await import("../src/routes/me-machines.route.js")).default;
  const app = new Hono();
  app.use(async (c, next) => {
    c.set("principal", principal);
    await next();
  });
  return app.route("/", me).request(path, init);
}

test("a command from a cached shared machine cannot run on a replacement with the same name", async () => {
  const { machine } = await onlineMachine("pin-owner", "station");
  await profile("pin-guest", "visitor");
  await machines.shareMachine("pin-owner", "gpu", "visitor");
  const submit = (machineId: string) => machineRequest({ type: "user", user: { uuid: "pin-guest" } }, "/machines/station%2Fgpu/runs", {
    method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ machineId, command: "pwd" }),
  });
  assert.equal((await submit("invalid")).status, 400);
  assert.equal((await submit(crypto.randomUUID())).status, 409);
  assert.equal(taskEvents.length, 0);
  assert.equal((await submit(machine.id)).status, 201);
  assert.equal(taskEvents.length, 1);
});

test("machine discovery returns only the caller's command targets, never the management list", async () => {
  const request = (principal: unknown, path = "/machines/discover?userId=discover-owner") => machineRequest(principal, path);
  await onlineMachine("discover-owner", "host");
  await pair("discover-owner", "private");
  await profile("discover-actor", "operator");
  await pair("discover-actor", "home");
  await machines.shareMachine("discover-owner", "gpu", "operator");
  await run("discover-owner", "gpu", "private command");
  const execution = {
    actorUserId: "discover-actor", scopes: [], source: "agent_turn",
    spaceId: await localSpace("discover-actor"), sessionId: crypto.randomUUID(), turnId: crypto.randomUUID(),
  };
  const agent = { type: "execution", execution };
  const expected = { machines: [{ name: "home", online: false }, { name: "host/gpu", online: true }] };
  assert.deepEqual(await (await request(agent)).json(), expected);
  assert.deepEqual(await (await request({ type: "user", user: { uuid: execution.actorUserId } })).json(), expected);
  assert.equal((await request(agent, "/machines")).status, 403);
  assert.equal((await request(null)).status, 401);
  assert.equal((await request({ type: "app_session", appSession: { userUuid: execution.actorUserId } })).status, 403);
  for (const denied of [
    { actorUserId: null }, { appId: "app" }, { viewerUserId: "viewer" }, { scopes: ["file.read"] },
    { source: "discord" }, { sessionId: null }, { turnId: null },
  ]) {
    assert.equal((await request({ ...agent, execution: { ...execution, ...denied } })).status, 403);
  }
  await machines.unshareMachine("discover-owner", "gpu", execution.actorUserId);
  assert.deepEqual(await (await request(agent)).json(), { machines: [{ name: "home", online: false }] });
});

test("agents acting for their user alone may run commands on machines, apps may not", async () => {
  await onlineMachine("agent-o", "ada");
  const spaceId = await localSpace("agent-o");
  const execution = { actorUserId: "agent-o", appId: null, viewerUserId: null, scopes: [], source: "agent_turn", spaceId, sessionId: crypto.randomUUID(), turnId: crypto.randomUUID() };
  const caller = runs.machineCaller({ type: "execution", execution } as never);
  assert.deepEqual(caller, { userId: "agent-o", chat: { spaceId, sessionId: execution.sessionId, turnId: execution.turnId }, source: "agent_turn" });
  const { taskRunId } = await runs.runOnMachine({ ...(caller as NonNullable<typeof caller>), name: "gpu", command: "make", wake: true });
  assert.deepEqual((await taskRun(taskRunId))?.payload.data.notify, { kind: "session_prompt", sessionId: execution.sessionId });

  assert.deepEqual(runs.machineCaller({ type: "user", user: { uuid: "agent-o" } } as never), { userId: "agent-o", chat: null, source: "cli" });
  for (const principal of [
    { type: "execution", execution: { ...execution, appId: "app-1" } },
    { type: "execution", execution: { ...execution, viewerUserId: "viewer" } },
    { type: "execution", execution: { ...execution, scopes: ["file.read"] } },
    { type: "execution", execution: { ...execution, source: "discord" } },
    { type: "app_session", appSession: { userUuid: "agent-o" } },
    null,
  ]) {
    assert.equal(runs.machineCaller(principal as never), null);
  }
});
