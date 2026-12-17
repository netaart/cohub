import assert from "node:assert/strict";
import { after, beforeEach, mock, test } from "node:test";
import * as schema from "@cohub/db";
import { runtimeRegistrationKey } from "@cohub/protocol";
import { MACHINE_CREDENTIAL_HEADER, RELAY_CALLBACK_HEADER } from "@cohub/protocol/relay";
import { resolveSandboxConnectionOptions, signRelayCallbackToken, signRelayToken } from "@cohub/sandbox-client";
import { drizzle } from "drizzle-orm/pglite";
import { createTestDatabase } from "../../../scripts/test/database.mjs";

process.env.LOG_LEVEL = "silent";

const relay = { url: "https://relay.test", secret: "relay-secret" };
const client = await createTestDatabase();
after(() => client.close());

/** The few Redis commands pairing uses, in memory. */
class FakeRedis {
  values = new Map<string, string>();
  async get(key: string) {
    return this.values.get(key) ?? null;
  }
  async set(key: string, value: string, ..._options: unknown[]) {
    if (this.values.has(key)) return null;
    this.values.set(key, value);
    return "OK";
  }
  async getdel(key: string) {
    const value = this.values.get(key) ?? null;
    this.values.delete(key);
    return value;
  }
  pipeline() {
    const commands: Array<() => unknown> = [];
    const chain = {
      incr: (key: string) => {
        commands.push(() => {
          const next = Number(this.values.get(key) ?? 0) + 1;
          this.values.set(key, String(next));
          return next;
        });
        return chain;
      },
      expire: () => {
        commands.push(() => 1);
        return chain;
      },
      exec: async () => commands.map((command) => [null, command()]),
    };
    return chain;
  }
}

const redis = new FakeRedis();
const published: Array<{ rooms?: string[]; payload: unknown }> = [];
const controls: string[] = [];

mock.module("../src/db/index.js", { namedExports: { db: drizzle(client, { schema }) } });
mock.module("../src/redis.js", { namedExports: { redisCommandClient: redis } });
mock.module("../src/config.js", { namedExports: { config: { relay, appEncryptionKey: "test-app-key", apiOrigin: "https://api.test" } } });
mock.module("../src/channels.js", { namedExports: { dispatchRealtimeEvent: async (event: { rooms?: string[]; payload: unknown }) => { published.push(event); } } });
const spaceEvents: Array<{ spaceId: string; type: string; payload: Record<string, unknown> }> = [];
mock.module("../src/space-events.js", { namedExports: { dispatchSpaceDomainEvent: async (event: { spaceId: string; type: string; payload: Record<string, unknown> }) => { spaceEvents.push(event); } } });

const realFetch = globalThis.fetch;
globalThis.fetch = (async (input: string | URL | Request) => {
  controls.push(String(input));
  return new Response(JSON.stringify({ ok: true }));
}) as typeof fetch;
after(() => { globalThis.fetch = realFetch; });

const machines = await import("../src/machines.js");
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
  assert.deepEqual(await assigned.json(), { spaces: [{ spaceId, root: "/home/c/project" }] });

  await assert.rejects(machines.bindMachineSpace("owner-c", machine.name, await localSpace("owner-c"), "/home/c/project"), { status: 409 });
  await assert.rejects(machines.bindMachineSpace("owner-c", machine.name, await localSpace("owner-c", "Cloud", "cloud"), "/home/c/cloud"), { status: 409 });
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

  const peer = signRelayToken(relay.secret, { kind: "peer", sub: "user", mid: machine.id, space: served, scope: ["session"] }, 60).token;
  assert.equal((await relayCall("connected", machine.id, { connectionId: "c1" }, peer)).status, 401);
  assert.equal((await relayCall("connected", machine.id, { connectionId: "c1" })).status, 200);
  assert.equal((await relayCall("serving", machine.id, { connectionId: "c1", spaces: [{ spaceId: served }, { spaceId: broken, error: "no such folder" }, { spaceId: "not-bound" }] })).status, 200);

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
