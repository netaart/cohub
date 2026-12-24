import { setTimeout as delay } from "node:timers/promises";
import { createLogger } from "@cohub/infra/logging";
import { GATEWAY_LISTENER_ROUTING_KEY, gatewayNodeListenersKey, gatewayNodeWebhooksKey, type GatewayWebhookEntry } from "@cohub/protocol/gateway";
import { createBlockingRedisClient, redisCommandClient as redis, type RedisStreamEntry } from "./redis.js";

const logger = createLogger({ serviceName: "cohub-gateway" });
const GROUP = "gateway-webhook-consumers";
const CONCURRENCY = 12;
const MAX_ATTEMPTS = 8;
const FAILED_STREAM = "stream:gateway:webhooks:failed";
const RETRY_MS = 10_000;

export type WebhookReceiver = (connectionId: string, rev: number) => ((payload: unknown) => Promise<void>) | undefined;

export function parseWebhookEntry(fields: string[]): GatewayWebhookEntry | null {
  const index = fields?.indexOf("payload");
  try {
    if (index < 0) return null;
    const entry = JSON.parse(fields[index + 1] ?? "") as GatewayWebhookEntry;
    return typeof entry?.connectionId === "string" && entry.connectionId && Number.isFinite(entry.rev) && Number.isFinite(entry.receivedAt) ? entry : null;
  } catch {
    return null;
  }
}

const ack = (stream: string, id: string) =>
  redis.eval("redis.call('XACK', KEYS[1], ARGV[1], ARGV[2]); return redis.call('XDEL', KEYS[1], ARGV[2])", 1, stream, GROUP, id);

export async function listenWebhooks(nodeId: string, receiverOf: WebhookReceiver, signal: AbortSignal) {
  const stream = gatewayNodeWebhooksKey(nodeId);
  const consumer = `gateway-${nodeId}`;
  while (!signal.aborted) {
    try {
      await consume(stream, consumer, nodeId, receiverOf, signal);
    } catch (error) {
      if (signal.aborted) return;
      logger.error("[Webhooks] restarting consumer", { error });
      await delay(2000, undefined, { signal }).catch(() => undefined);
    }
  }
}

async function consume(stream: string, consumer: string, nodeId: string, receiverOf: WebhookReceiver, signal: AbortSignal) {
  try {
    await redis.xgroup("CREATE", stream, GROUP, "0", "MKSTREAM");
  } catch (error) {
    if (!(error instanceof Error) || !error.message.includes("BUSYGROUP")) throw error;
  }
  if (signal.aborted) return;
  const client = createBlockingRedisClient();
  const stop = () => client.disconnect();
  signal.addEventListener("abort", stop, { once: true });

  const handle = async (entry: GatewayWebhookEntry) => {
    const { connectionId, rev } = entry;
    const task = await redis.hget(gatewayNodeListenersKey(nodeId), connectionId);
    if (!task) {
      // Only the API migrates entries. Leave the original pending until that atomic move completes.
      if (await redis.hexists(GATEWAY_LISTENER_ROUTING_KEY, connectionId)) throw new Error("Listener moving");
      return;
    }
    const current = JSON.parse(task).rev;
    if (rev < current) return;
    if (rev !== current) throw new Error("Listener sign-in not yet synchronized");
    const receive = receiverOf(connectionId, rev);
    if (!receive) throw new Error("Listener not ready");
    await receive(entry.payload);
  };

  const active = new Map<string, Promise<void>>();
  let cursor = "0";
  let retryAt = Number.POSITIVE_INFINITY;
  const processEntry = async (id: string, fields: string[]) => {
    const entry = parseWebhookEntry(fields);
    try {
      if (entry) await handle(entry);
      if (!signal.aborted) await ack(stream, id);
    } catch (error) {
      if (signal.aborted) return;
      // Pending scans redeliver active entries too. Count actual failures, not Redis deliveries.
      const attempts = Number(await redis.eval(`
        local n = redis.call('INCR', KEYS[1])
        redis.call('EXPIRE', KEYS[1], 3600)
        return n
      `, 1, `${stream}:failures:${id}`));
      if (attempts === 1) logger.warn("[Webhooks] delivery pending retry", { streamId: id, connectionId: entry?.connectionId });
      if (attempts >= MAX_ATTEMPTS) {
        await redis.eval(`
          if #redis.call('XRANGE', KEYS[1], ARGV[2], ARGV[2], 'COUNT', 1) == 0 then return 0 end
          redis.call('XADD', KEYS[2], 'MAXLEN', '~', 1000, '*', 'source', KEYS[1], 'id', ARGV[2], 'payload', ARGV[3])
          redis.call('XTRIM', KEYS[2], 'MINID', ARGV[4])
          redis.call('EXPIRE', KEYS[2], 86400)
          redis.call('XACK', KEYS[1], ARGV[1], ARGV[2])
          return redis.call('XDEL', KEYS[1], ARGV[2])
        `, 2, stream, FAILED_STREAM, GROUP, id, JSON.stringify(entry), `${Date.now() - 86_400_000}-0`);
        logger.error("[Webhooks] archived failed delivery", { streamId: id, connectionId: entry?.connectionId, error });
        return;
      }
      retryAt = Math.min(retryAt, Date.now() + RETRY_MS);
    }
  };

  try {
    if (client.status === "wait") await client.connect();
    while (!signal.aborted) {
      try {
        if (cursor === ">" && Date.now() >= retryAt) {
          cursor = "0";
          retryAt = Number.POSITIVE_INFINITY;
        }
        if (active.size >= CONCURRENCY) await Promise.race(active.values());
        if (signal.aborted) break;
        const count = CONCURRENCY - active.size;
        const rows = (cursor === ">"
          ? await client.xreadgroup("GROUP", GROUP, consumer, "COUNT", count, "BLOCK", 1000, "STREAMS", stream, cursor)
          : await client.xreadgroup("GROUP", GROUP, consumer, "COUNT", count, "STREAMS", stream, cursor)) as Array<[string, RedisStreamEntry[]]> | null;
        const messages = rows?.[0]?.[1] ?? [];
        if (cursor !== ">" && messages.length === 0) cursor = ">";
        else if (cursor !== ">") cursor = messages.at(-1)?.[0] ?? ">";
        for (const [id, fields] of messages) {
          if (active.has(id)) continue;
          const task = processEntry(id, fields).catch((error) => {
            retryAt = Math.min(retryAt, Date.now() + RETRY_MS);
            logger.error("[Webhooks] failed to record delivery status", { streamId: id, error });
          }).finally(() => active.delete(id));
          active.set(id, task);
        }
      } catch (error) {
        if (signal.aborted) break;
        if (error instanceof Error && error.message.includes("NOGROUP")) throw error;
        cursor = "0";
        logger.error("[Webhooks] read failed", { error });
        await delay(1000, undefined, { signal }).catch(() => undefined);
      }
    }
  } finally {
    signal.removeEventListener("abort", stop);
    client.disconnect();
    await Promise.all(active.values());
  }
}
