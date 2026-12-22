import assert from "node:assert/strict";
import { after, mock, test } from "node:test";
import * as schema from "@cohub/db";
import { drizzle } from "drizzle-orm/pglite";
import { Hono } from "hono";
import type { RequestPrincipal } from "../src/lib/middleware.js";
import { createTestDatabase } from "../../../scripts/test/database.mjs";

process.env.LOG_LEVEL = "silent";

const client = await createTestDatabase();
after(() => client.close());
const cached = new Map<string, string>();
mock.module("../src/db/index.js", { exports: { db: drizzle(client, { schema }) } });
mock.module("../src/redis.js", { exports: {
  redisCommandClient: { set: async (key: string, value: string) => { cached.set(key, value); return "OK"; } },
  redisBestEffortCommandClient: {}, isRedisReady: async () => false,
  getAgentInstanceInputQueueKey: () => "", getGatewayNodeOutboundStreamKey: () => "", REALTIME_OUTBOUND_CHANNEL: "", xaddWithMaxlen: async () => null,
} });

const { config } = await import("../src/config.js");
config.appEncryptionKey = "test-only-signing-key";
const { default: envRouter } = await import("../src/routes/spaces/env.route.js");
const { backfillSpaceEnv } = await import("../src/space-env.js");

const api = new Hono();
api.use("*", async (c, next) => { c.set("principal", { type: "user", user: { uuid: "owner" } } satisfies RequestPrincipal); await next(); });
api.route("/spaces", envRouter);

const space = async (meta: object = {}) => {
  const id = (await client.query<{ id: string }>(`INSERT INTO v2.spaces (user_uuid, name, meta) VALUES ('owner', $1, $2) RETURNING id`, [crypto.randomUUID(), meta])).rows[0]?.id ?? "";
  await client.query(`INSERT INTO v2.space_members (space_id, user_id, role, created_by, updated_by) VALUES ($1, 'owner', 'host', 'owner', 'owner')`, [id]);
  return id;
};
const send = (spaceId: string, method: string, path = "", body?: object) => api.request(`/spaces/${spaceId}/env${path}`, {
  method,
  ...(body ? { headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) } : {}),
});
const list = async (spaceId: string) => ((await (await send(spaceId, "GET")).json()) as { env: Array<{ name: string; value: string; secret: boolean }> }).env;
const stored = async (spaceId: string) =>
  (await client.query<{ name: string; sealed: string }>(`SELECT name, sealed FROM v2.space_env WHERE space_id = $1 ORDER BY name`, [spaceId])).rows;

const kubeconfig = `apiVersion: v1\nclusters:\n- cluster:\n    certificate-authority-data: ${"QUJD".repeat(5000)}\n`;

test("stores env encrypted, keeps legacy env on first write, and mirrors it for running agents", async () => {
  const id = await space({ extraEnv: [{ name: "LEGACY", value: "from-meta" }], config: { keep: true } });
  assert.deepEqual(await list(id), [{ name: "LEGACY", value: "from-meta", secret: false }]);

  const created = await send(id, "POST", "", { name: "KUBECONFIG_DATA", value: kubeconfig, secret: true });
  assert.equal(created.status, 201);
  assert.deepEqual(await list(id), [{ name: "KUBECONFIG_DATA", value: kubeconfig, secret: true }, { name: "LEGACY", value: "from-meta", secret: false }]);

  const rows = await stored(id);
  assert.deepEqual(rows.map((row) => row.name), ["KUBECONFIG_DATA", "LEGACY"]);
  assert.ok(rows.every((row) => !row.sealed.includes("from-meta") && !row.sealed.includes("apiVersion")));
  const [meta] = (await client.query<{ meta: { config: unknown; extraEnv: unknown[] } }>(`SELECT meta FROM v2.spaces WHERE id = $1`, [id])).rows;
  assert.deepEqual(meta?.meta.config, { keep: true });
  assert.equal(meta?.meta.extraEnv.length, 2);
  assert.equal(JSON.parse(cached.get(`space:env:${id}`) ?? "[]").length, 2);
});

test("backfill copies legacy env and repairs drift left by pods that only wrote meta", async () => {
  const legacy = await space({ extraEnv: [{ name: "A", value: "1" }] });
  const drifted = await space();
  await send(drifted, "PUT", "/A", { value: "old-value", secret: true });
  await client.query(`UPDATE v2.spaces SET meta = '{"extraEnv":[{"name":"A","value":"new-value"},{"name":"B","value":"2"}]}' WHERE id = $1`, [drifted]);

  const preview = await backfillSpaceEnv({ dryRun: true });
  assert.deepEqual(new Set(preview.repaired), new Set([legacy, drifted]));
  assert.equal((await stored(legacy)).length, 0);

  await backfillSpaceEnv();
  assert.deepEqual(await list(legacy), [{ name: "A", value: "1", secret: false }]);
  assert.deepEqual(await list(drifted), [{ name: "A", value: "new-value", secret: true }, { name: "B", value: "2", secret: false }]);
  assert.deepEqual((await backfillSpaceEnv()).repaired, []);
});

test("a kind set by the user survives value updates, changes on its own, and needs a long enough secret", async () => {
  const id = await space();
  await send(id, "PUT", "/TOKEN", { value: "first-token", secret: true });
  await send(id, "PUT", "/TOKEN", { value: "second-token" });
  assert.deepEqual(await list(id), [{ name: "TOKEN", value: "second-token", secret: true }]);

  assert.equal((await send(id, "PUT", "/TOKEN", { secret: false })).status, 200);
  assert.deepEqual(await list(id), [{ name: "TOKEN", value: "second-token", secret: false }]);

  await send(id, "PUT", "/PORT", { value: "3000" });
  assert.equal((await send(id, "PUT", "/PORT", { secret: true })).status, 400);
  assert.equal((await send(id, "PUT", "/MISSING", { secret: true })).status, 404);
  assert.deepEqual((await list(id)).map((entry) => entry.secret), [false, false]);
});
