import assert from "node:assert/strict";
import { after, mock, test } from "node:test";
import { type ConnectionError, createConnections, createConnectionsSecretBox } from "@cohub/core/connections";
import { GATEWAY_LISTENER_ROUTING_KEY, GATEWAY_NODES_KEY, gatewayListenerChannelsKey, gatewayNodeListenersKey, routeListenerChannel, type GatewayListenerChannel } from "@cohub/protocol/gateway";
import { drizzle } from "drizzle-orm/pglite";
import { createTestDatabase } from "../../../scripts/test/database.mjs";
import { linkedDiscordMember } from "../src/lib/channel-command-access.js";
import { permitsDiscordReply } from "../src/lib/connection-authority.js";

process.env.LOG_LEVEL = "silent";

const client = await createTestDatabase();
after(() => client.close());
const db = drizzle(client);

const strings = new Map<string, string>();
const hashes = new Map<string, Map<string, string>>();
const hash = (key: string) => {
  const found = hashes.get(key) ?? new Map<string, string>();
  hashes.set(key, found);
  return found;
};
const commands = {
  get: async (key: string) => strings.get(key) ?? null,
  set: async (key: string, value: string) => {
    strings.set(key, value);
    return "OK";
  },
  del: async (...keys: string[]) => keys.filter((key) => strings.delete(key) || hashes.delete(key)).length,
  exists: async (key: string) => Number(strings.has(key)),
  renamenx: async (from: string, to: string) => {
    if (strings.has(to)) return 0;
    strings.set(to, strings.get(from) as string);
    strings.delete(from);
    return 1;
  },
  hget: async (key: string, field: string) => hash(key).get(field) ?? null,
  hset: async (key: string, field: string, value: string) => {
    hash(key).set(field, value);
    return 1;
  },
  hdel: async (key: string, ...fields: string[]) => fields.filter((field) => hash(key).delete(field)).length,
  hmget: async (key: string, ...fields: string[]) => fields.map((field) => hash(key).get(field) ?? null),
  hgetall: async (key: string) => Object.fromEntries(hash(key)),
  zadd: async (key: string, _score: string, member: string) => hash(key).set(member, "1").size,
  zremrangebyscore: async () => 0,
  zrangebyscore: async (key: string) => [...hash(key).keys()],
};
type Chain = { [K in keyof typeof commands]: (...args: Parameters<(typeof commands)[K]>) => Chain } & { exec(): Promise<Array<[null, unknown]>> };
const chain = (): Chain => {
  const queued: Array<() => Promise<unknown>> = [];
  const self = { exec: async () => Promise.all(queued.map(async (run) => [null, await run()] as [null, unknown])) } as Chain;
  for (const name of Object.keys(commands) as Array<keyof typeof commands>) {
    (self as Record<string, unknown>)[name] = (...args: unknown[]) => {
      queued.push(() => (commands[name] as (...values: unknown[]) => Promise<unknown>)(...args));
      return self;
    };
  }
  return self;
};
const redis = { ...commands, multi: chain, pipeline: chain };
mock.module("../src/db/index.js", { namedExports: { db } });
mock.module("../src/channel-events.js", { namedExports: { announceChannels: () => undefined } });
mock.module("../src/redis.js", { namedExports: { redisCommandClient: redis, getGatewayNodeOutboundStreamKey: (nodeId: string) => `stream:${nodeId}` } });

const SECRET = "s3cretS3cretS3cretS3cretS3cret00";
const BOT_TOKEN = "MTIzNDU2Nzg5MDEyMzQ1Njc4.GabcDE.abcdefghijklmnopqrstuvwxyz0123456789ab";
const fetcher = (async (input: string | URL, init?: RequestInit) => {
  const url = new URL(String(input));
  const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
  if (url.pathname.endsWith("/tenant_access_token/internal")) {
    const body = JSON.parse(init?.body as string) as { app_secret: string };
    return body.app_secret === SECRET ? json({ code: 0, tenant_access_token: "t-1", expire: 7200 }) : json({ code: 10014, msg: "app secret invalid" });
  }
  if (url.pathname.endsWith("/bot/v3/info")) return json({ code: 0, bot: { app_name: "Cohub Bot", open_id: "ou_bot" } });
  if (url.pathname === "/api/v10/users/@me") return json({ id: "300000000000000001", username: "cohub", avatar: null });
  return new Response("{}", { status: 404 });
}) as typeof fetch;

const connections = createConnections({ db, box: createConnectionsSecretBox("test-app-key"), clients: {}, fetch: fetcher });
const { bindSpaceChannel, deleteSpaceChannels, updateSpaceChannel } = await import("../src/space-channels.js");
const { syncListeners } = await import("../src/channel-listeners.js");
const { migrateChannels } = await import("../src/channel-migration.js");
const { mergeChannelConfig } = await import("../src/lib/channel-model-config.js");

const one = async <T>(sql: string, params: unknown[] = []) => (await client.query<T>(sql, params)).rows[0] as T;
let spaces = 0;
const newSpace = async (owner: string) => (await one<{ id: string }>(`INSERT INTO v2.spaces (user_uuid, name) VALUES ($1, $2) RETURNING id`, [owner, `Space ${++spaces}`])).id;
const feishuBot = (userId: string, appId: string) => connections.create({ userId, connector: "feishu_bot", fields: { appId, appSecret: SECRET } });
const refused = (status: number, pattern: RegExp) => (error: Error & { status?: number }) => error.status === status && pattern.test(error.message);
await redis.zadd(GATEWAY_NODES_KEY, "0", "node-1");

test("Discord links are Space-local and replies require an explicit grant on a live turn", async () => {
  const spaceId = await newSpace("manager");
  await client.exec(`INSERT INTO v2.user_connections (user_id, connector, account_id, label, scopes, secret)
    VALUES ('manager', 'discord', '42', 'Lee', '[]', 'x'), ('elsewhere', 'discord', '42', 'Lee', '[]', 'x')`);
  assert.equal(await linkedDiscordMember(db, spaceId, "42"), "manager");
  await client.query(`UPDATE v2.user_connections SET status = 'needs_reauth' WHERE user_id = 'manager'`, []);
  assert.equal(await linkedDiscordMember(db, spaceId, "42"), null);

  const sessionId = crypto.randomUUID();
  const context = { kind: "channel", spaceChannelId: "grant", channel: { connectionId: "bot", chatId: "thread", messageId: "msg" } };
  const { id: turnId } = await one<{ id: string }>(`INSERT INTO v2.session_turns (space_id, session_id, user_uuid, sequence, status, meta, user_content)
    VALUES ($1, $2, 'manager', 1, 'running', $3, '[]') RETURNING id`, [spaceId, sessionId, JSON.stringify({ context, accessMode: "full_access", replyActions: ["send_file"] })]);
  const execution = {
    type: "execution", spaceId, sessionId, turnId, actorUserId: "manager", source: "discord", scopes: [], expiresAt: 0,
    viewerUserId: null, appId: null, appVersionId: null, taskRunId: null, action: null, attribution: { kind: "channel", id: "grant" },
  } satisfies import("../src/auth.js").ExecutionAuthPrincipal;
  const permits = (action: string) => permitsDiscordReply(db, execution, "bot", action, { channelId: "thread" });
  assert.ok(await permits("send_file"));
  assert.ok(!await permitsDiscordReply(db, execution, "bot", "send_file", { channelId: "other" }));
  assert.ok(!await permits("send_message"));
  await client.query(`UPDATE v2.session_turns SET status = 'completed' WHERE id = $1`, [turnId]);
  assert.ok(!await permits("send_file"));
});

test("a connection is a channel of its owner's Spaces, and each of its chats belongs to one of them", async () => {
  const bot = await feishuBot("owner", "cli_a1b2c3d4e5f6a7b8");
  const [first, second] = [await newSpace("owner"), await newSpace("owner")];
  const bind = (userId: string, spaceId: string, connectionId: string, scope: string[] | null = null) =>
    bindSpaceChannel({ userId, spaceId, connectionId, config: null, scope });

  await assert.rejects(bind("someone-else", first, bot.id), refused(403, /not owned/));
  const account = await one<{ id: string }>(
    `INSERT INTO v2.user_connections (user_id, connector, account_id, label, scopes, secret) VALUES ('owner', 'discord', 'u1', 'Carol', '[]', 'x') RETURNING id`,
  );
  await assert.rejects(bind("owner", first, account.id), refused(400, /cannot be used as channels/));

  await bind("owner", first, bot.id);
  await assert.rejects(bind("owner", first, bot.id), refused(409, /already a channel/));
  await assert.rejects(bind("owner", second, bot.id), refused(409, /every chat/));
  await bind("owner", second, bot.id, ["oc_sales"]);
  const scope = (spaceId: string, value: string[] | null) => updateSpaceChannel({ userId: "owner", spaceId, connectionId: bot.id, patch: { scope: value } });
  await assert.rejects(scope(first, ["oc_sales"]), refused(409, /already covers oc_sales/));
  await assert.rejects(scope(second, null), refused(409, /every chat/));

  const sameBot = await feishuBot("teammate", "cli_a1b2c3d4e5f6a7b8");
  await assert.rejects(bind("teammate", await newSpace("teammate"), sameBot.id), refused(409, /Another Cohub account/));
  await assert.rejects(connections.remove("owner", bot.id), (error: ConnectionError) => error.code === "connection_in_use");

  assert.deepEqual(await syncListeners(), { total: 1, bound: 1, skipped: 0, failed: 0 });
  assert.equal(await redis.hget(GATEWAY_LISTENER_ROUTING_KEY, bot.id), "node-1");
  assert.equal(JSON.parse(await redis.hget(gatewayNodeListenersKey("node-1"), bot.id) as string).connector, "feishu_bot");
  const channels = JSON.parse(await redis.get(gatewayListenerChannelsKey(bot.id)) as string) as GatewayListenerChannel[];
  assert.equal(routeListenerChannel(channels, ["oc_sales"])?.spaceId, second);
  assert.equal(routeListenerChannel(channels, ["oc_support"])?.spaceId, first);

  const revOf = async () => (JSON.parse(await redis.hget(gatewayNodeListenersKey("node-1"), bot.id) as string) as { rev: number }).rev;
  const started = await revOf();
  await client.query(`UPDATE v2.user_connections SET signed_in_at = now() + interval '1 hour' WHERE id = $1`, [bot.id]);
  await syncListeners();
  await connections.refuse(bot.id, "stale", started);
  assert.equal((await connections.get("owner", bot.id)).status, "active");

  assert.deepEqual((await connections.listenerSignIn(bot.id))?.credentials, { brand: "feishu", appId: "cli_a1b2c3d4e5f6a7b8", appSecret: SECRET, accessToken: "t-1" });
  assert.equal(await connections.listenerSignIn(account.id), null);

  await connections.refuse(bot.id, "The app's ID or secret is no longer valid", await revOf());
  assert.deepEqual(await syncListeners(), { total: 1, bound: 0, skipped: 1, failed: 0 });
  assert.equal(await redis.hget(GATEWAY_LISTENER_ROUTING_KEY, bot.id), null);
  assert.equal(await redis.get(gatewayListenerChannelsKey(bot.id)), null);

  assert.equal((await deleteSpaceChannels(db, { spaceId: first, userId: "owner" })).length, 1);
  assert.equal((await deleteSpaceChannels(db, { spaceId: second, connectionId: bot.id })).length, 1);
  await connections.remove("owner", bot.id);
});

test("channels move into connections under their ids; the ones a service refuses stay behind", async () => {
  const channel = async (provider: string, credentials: Record<string, string>, userId = "mover") =>
    (await one<{ id: string }>(`INSERT INTO v2.user_channels (user_uuid, provider, name, credentials) VALUES ($1, $2, 'Old', $3) RETURNING id`, [userId, provider, JSON.stringify(credentials)])).id;
  const spaceChannel = async (connectionId: string) =>
    (await one<{ id: string }>(`INSERT INTO v2.space_channels (space_id, channel_id) VALUES ($1, $2) RETURNING id`, [await newSpace("mover"), connectionId])).id;

  const feishu = await channel("feishu", { appId: "cli_0000111122223333", appSecret: SECRET, brand: "lark" });
  const stale = await channel("feishu", { appId: "cli_4444555566667777", appSecret: "revokedRevoked00" });
  const wechat = await channel("wechat", { token: "wx-bot-token", accountId: "bot-9@im.bot", baseUrl: "https://sz.weixin.qq.com" });
  const unnamed = await channel("wechat", { token: "wx-other-token" });
  const discord = await channel("discord", { token: BOT_TOKEN });
  const already = await connections.create({ userId: "mover", connector: "discord_bot", fields: { token: BOT_TOKEN } });
  const wechatChannel = await spaceChannel(wechat);
  const discordChannel = await spaceChannel(discord);
  await client.query(`INSERT INTO v2.labels (scope_type, scope_id, name, slug, source, system_key) VALUES ('space', 's', $1, $1, 'system', $2)`, [discord, `session-channel:${discord}`]);
  await redis.set(`gateway:wechat:${wechatChannel}:sync_buf`, "cursor");

  const run = async (dryRun = false) => Object.fromEntries((await migrateChannels({ db, connections, redis, dryRun })).map((outcome) => [outcome.channelId, outcome.result]));
  const expected = { [feishu]: "migrated", [stale]: "failed", [wechat]: "migrated", [unnamed]: "skipped", [discord]: "merged" };
  assert.deepEqual(await run(true), { ...expected, [stale]: "migrated", [discord]: "migrated" });
  assert.equal((await one<{ count: number }>(`SELECT count(*)::int AS count FROM v2.user_connections WHERE user_id = 'mover'`)).count, 1);
  assert.deepEqual(await run(), expected);

  const moved = await connections.get("mover", feishu);
  assert.deepEqual([moved.connector, moved.label, moved.settings], ["feishu_bot", "Cohub Bot", { brand: "lark", appId: "cli_0000111122223333" }]);
  const { secret } = await one<{ secret: string }>(`SELECT secret FROM v2.user_connections WHERE id = $1`, [wechat]);
  assert.ok(!secret.includes("wx-bot-token"));
  assert.deepEqual((await connections.listenerSignIn(wechat))?.credentials, { accountId: "bot-9@im.bot", baseUrl: "https://sz.weixin.qq.com", accessToken: "wx-bot-token" });
  assert.equal(await redis.get(`gateway:wechat:${wechat}:sync_buf`), "cursor");

  assert.equal((await one<{ channel_id: string }>(`SELECT channel_id FROM v2.space_channels WHERE id = $1`, [discordChannel])).channel_id, already.id);
  assert.equal((await one<{ name: string }>(`SELECT name FROM v2.labels WHERE system_key = $1`, [`session-channel:${already.id}`])).name, already.id);

  assert.deepEqual(await run(), { ...expected, [feishu]: "already", [wechat]: "already", [discord]: "already" });
});

test("a config patch changes the options it names and leaves the rest of their group", () => {
  const current = { model: { provider: "cohub", id: "a" }, inbound: { requireMentionInGroup: false }, outbound: { renderMode: "card" } };

  assert.deepEqual(mergeChannelConfig(current, { inbound: { chat: false } }), { ...current, inbound: { requireMentionInGroup: false, chat: false } });
  assert.deepEqual(mergeChannelConfig(current, { model: null }), { inbound: current.inbound, outbound: current.outbound });
  assert.equal(mergeChannelConfig(current, null), null);
});

