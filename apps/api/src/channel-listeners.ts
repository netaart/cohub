import { createHash, randomUUID } from "node:crypto";
import { spaceChannels, userConnections } from "@cohub/db";
import { createLogger } from "@cohub/infra/logging";
import { isChannelConnectorId } from "@cohub/protocol";
import {
  GATEWAY_LISTENER_ROUTING_KEY,
  GATEWAY_NODES_KEY,
  gatewayListenerChannelsKey,
  gatewayNodeListenersKey,
  gatewayNodeWebhooksKey,
  type ChannelConfig,
  type GatewayListenerChannel,
  type GatewayListenerTask,
} from "@cohub/protocol/gateway";
import { eq, inArray } from "drizzle-orm";
import { clearChannelHealth } from "./channel-health.js";
import { db } from "./db/index.js";
import { getGatewayNodeOutboundStreamKey, redisCommandClient as redis } from "./redis.js";

const logger = createLogger({ serviceName: "cohub-api" });
const GATEWAY_NODE_TTL_MS = 15_000;
const OUTBOUND_STREAM_SCAN_COUNT = 500;
const MIGRATIONS = "gateway:listener_migrations";
const OUTBOUND_ROUTE_RETRY_DELAYS_MS = [200, 800, 2_000];

const SYNC_LOCK_KEY = "gateway:listener_sync";
const SYNC_LOCK_TTL_MS = 30_000;
const SYNC_LOCK_POLL_MS = 50;

async function exclusively<T>(run: () => Promise<T>): Promise<T> {
  const token = randomUUID();
  for (let waited = 0; await redis.set(SYNC_LOCK_KEY, token, "PX", SYNC_LOCK_TTL_MS, "NX") !== "OK"; waited += SYNC_LOCK_POLL_MS) {
    if (waited >= SYNC_LOCK_TTL_MS) throw new Error("Timed out waiting for another listener sync");
    await new Promise((resolve) => setTimeout(resolve, SYNC_LOCK_POLL_MS));
  }
  try {
    return await run();
  } finally {
    if (await redis.get(SYNC_LOCK_KEY).catch(() => null) === token) await redis.del(SYNC_LOCK_KEY).catch(() => undefined);
  }
}

export type ListenerSyncStats = { total: number; bound: number; skipped: number; failed: number };

const scoreNode = (connectionId: string, nodeId: string) =>
  createHash("sha256").update(`${connectionId}:${nodeId}`).digest().readBigUInt64BE(0);

async function activeNodes(): Promise<string[]> {
  const alive = Date.now() - GATEWAY_NODE_TTL_MS;
  await redis.zremrangebyscore(GATEWAY_NODES_KEY, 0, alive);
  return redis.zrangebyscore(GATEWAY_NODES_KEY, alive, "+inf");
}

function pickNode(connectionId: string, nodes: string[]): string {
  const [first, ...rest] = nodes;
  if (!first) throw new Error("No active gateway nodes available");
  return rest.reduce((best, node) => (scoreNode(connectionId, node) > scoreNode(connectionId, best) ? node : best), first);
}

type Queued = { connectionId?: string; meta?: Record<string, unknown> };

async function moveQueued(fromStream: string, toStream: string, connectionId: string, rewrite: (entry: Queued) => Queued) {
  let start = "-";
  for (;;) {
    const messages = await redis.xrange(fromStream, start, "+", "COUNT", OUTBOUND_STREAM_SCAN_COUNT);
    for (const [id, fields] of messages) {
      const payload = fields[fields.indexOf("payload") + 1];
      if (!payload) continue;
      let entry: Queued;
      try {
        entry = JSON.parse(payload) as Queued;
      } catch {
        continue;
      }
      if (entry.connectionId !== connectionId) continue;
      await redis.eval(`
        if #redis.call('XRANGE', KEYS[1], ARGV[1], ARGV[1], 'COUNT', 1) == 0 then return 0 end
        redis.call('XADD', KEYS[2], '*', 'payload', ARGV[2])
        return redis.call('XDEL', KEYS[1], ARGV[1])
      `, 2, fromStream, toStream, id, JSON.stringify(rewrite(entry)));
    }
    if (messages.length < OUTBOUND_STREAM_SCAN_COUNT) break;
    start = `(${messages.at(-1)?.[0]}`;
  }
}

/** The route switch records the source atomically. Keep it until both streams are drained. */
async function drainMigrations() {
  const migrations = await redis.hgetall(MIGRATIONS);
  for (const [key, from] of Object.entries(migrations)) {
    const id = key.slice(0, key.indexOf(":"));
    const to = await redis.hget(GATEWAY_LISTENER_ROUTING_KEY, id);
    if (to && to !== from) {
      await moveQueued(getGatewayNodeOutboundStreamKey(from), getGatewayNodeOutboundStreamKey(to), id,
        (command) => ({ ...command, meta: { ...command.meta, targetNodeId: to } }));
      await moveQueued(gatewayNodeWebhooksKey(from), gatewayNodeWebhooksKey(to), id, (entry) => entry);
    }
    await redis.hdel(MIGRATIONS, key);
  }
}

export function startMigrationRecovery() {
  const schedule = () => setTimeout(async () => {
    try {
      if (await redis.hlen(MIGRATIONS)) await exclusively(drainMigrations);
    } catch (error) {
      logger.warn("[Listeners] queued work migration pending", { error });
    } finally {
      schedule();
    }
  }, 15_000).unref();
  schedule();
}

async function stopListener(connectionId: string, nodeId: string | undefined) {
  const pipeline = redis.multi()
    .hdel(GATEWAY_LISTENER_ROUTING_KEY, connectionId)
    .del(gatewayListenerChannelsKey(connectionId));
  if (nodeId) pipeline.hdel(gatewayNodeListenersKey(nodeId), connectionId);
  await pipeline.exec();
  await clearChannelHealth(connectionId).catch(() => undefined);
}

/**
 * Brings the gateway in line with the database: a node listens on every active connection a Space uses as a
 * channel, knows those channels, and stops listening on the rest. Pass ids to sync only those connections.
 */
export async function syncListeners(only?: string[]): Promise<ListenerSyncStats> {
  if (only?.length === 0) return { total: 0, bound: 0, skipped: 0, failed: 0 };
  return exclusively(() => syncNow(only));
}

async function syncNow(only?: string[]): Promise<ListenerSyncStats> {
  const stats: ListenerSyncStats = { total: 0, bound: 0, skipped: 0, failed: 0 };
  const [channels, routing] = await Promise.all([
    db.select().from(spaceChannels).where(only ? inArray(spaceChannels.connectionId, only) : undefined),
    only
      ? redis.hmget(GATEWAY_LISTENER_ROUTING_KEY, ...only).then((nodes) => Object.fromEntries(only.map((id, index) => [id, nodes[index] ?? undefined])))
      : redis.hgetall(GATEWAY_LISTENER_ROUTING_KEY) as Promise<Record<string, string | undefined>>,
  ]);
  const channelsOf = new Map<string, typeof channels>();
  for (const channel of channels) channelsOf.set(channel.connectionId, [...(channelsOf.get(channel.connectionId) ?? []), channel]);
  const ids = only ?? [...new Set([...channelsOf.keys(), ...Object.keys(routing)])];
  if (ids.length === 0) return stats;
  const [connections, nodes] = await Promise.all([
    channelsOf.size > 0
      ? db.select({ id: userConnections.id, userId: userConnections.userId, connector: userConnections.connector, status: userConnections.status, signedInAt: userConnections.signedInAt })
        .from(userConnections).where(inArray(userConnections.id, [...channelsOf.keys()]))
      : [],
    activeNodes(),
  ]);
  const connectionOf = new Map(connections.map((connection) => [connection.id, connection]));
  const alive = new Set(nodes);
  stats.total = ids.length;

  for (const id of ids) {
    const connection = connectionOf.get(id);
    const routed = routing[id];
    try {
      if (connection?.status !== "active" || !isChannelConnectorId(connection.connector)) {
        await stopListener(id, routed);
        stats.skipped += 1;
        continue;
      }
      const nodeId = routed && alive.has(routed) ? routed : pickNode(id, nodes);
      const listenerChannels = (channelsOf.get(id) ?? []).map((channel) => ({
        id: channel.id,
        spaceId: channel.spaceId,
        scope: channel.scope,
        config: (channel.config as ChannelConfig | null) ?? null,
      } satisfies GatewayListenerChannel)).sort((a, b) => a.id.localeCompare(b.id));
      const serialized = JSON.stringify(listenerChannels);
      const task: GatewayListenerTask = {
        connector: connection.connector,
        rev: connection.signedInAt.getTime(),
        userId: connection.userId,
        channels: createHash("sha256").update(serialized).digest("base64url").slice(0, 16),
      };
      const pipeline = redis.multi()
        .set(gatewayListenerChannelsKey(id), serialized)
        .hset(gatewayNodeListenersKey(nodeId), id, JSON.stringify(task))
        .hset(GATEWAY_LISTENER_ROUTING_KEY, id, nodeId);
      if (routed && routed !== nodeId) {
        pipeline.hset(MIGRATIONS, `${id}:${routed}`, routed).hdel(gatewayNodeListenersKey(routed), id);
      }
      const results = await pipeline.exec();
      for (const [error] of results ?? []) if (error) throw error;
      stats.bound += 1;
    } catch (error) {
      stats.failed += 1;
      logger.warn("[Listeners] failed to sync listener", { connectionId: id, error });
    }
  }
  await drainMigrations().catch((error) => logger.warn("[Listeners] queued work migration pending", { error }));
  return stats;
}

export async function syncSpaceListeners(spaceId: string) {
  const rows = await db.selectDistinct({ connectionId: spaceChannels.connectionId }).from(spaceChannels).where(eq(spaceChannels.spaceId, spaceId));
  return syncListeners(rows.map((row) => row.connectionId));
}

/** The node listening on a connection; asks for a sync when the route is missing, e.g. after a node died. */
export async function resolveListenerNode(connectionId: string): Promise<string> {
  for (let attempt = 0; ; attempt += 1) {
    const nodeId = await redis.hget(GATEWAY_LISTENER_ROUTING_KEY, connectionId);
    if (nodeId) return nodeId;
    logger.warn("[Listeners] no route for outbound; syncing", { connectionId, attempt: attempt + 1 });
    await syncListeners([connectionId]).catch((error) => logger.warn("[Listeners] failed to sync missing route", { connectionId, error }));
    const delay = OUTBOUND_ROUTE_RETRY_DELAYS_MS[attempt];
    if (delay == null) throw new Error(`No gateway node listens on connection ${connectionId}`);
    await new Promise((resolve) => setTimeout(resolve, delay));
  }
}
