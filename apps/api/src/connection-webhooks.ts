import { CONNECTORS, exclusiveKeyOf } from "@cohub/core/connections";
import { spaceChannels, userConnections } from "@cohub/db";
import { isConnectorId, type ConnectorId } from "@cohub/protocol";
import { GATEWAY_LISTENER_ROUTING_KEY, GATEWAY_WEBHOOK_PREFIX, GATEWAY_WEBHOOK_SUFFIX, type GatewayWebhookEntry } from "@cohub/protocol/gateway";
import { and, eq } from "drizzle-orm";
import { config } from "./config.js";
import { db } from "./db/index.js";
import { redisCommandClient as redis } from "./redis.js";

const SEEN_TTL_SEC = 60 * 60;
const SECRETS: Partial<Record<ConnectorId, string | undefined>> = {
  slack_bot: config.slackSigningSecret,
  github: config.githubWebhookSecret,
};

export type WebhookAnswer = { status: 200 | 400 | 401 | 404 | 503; body: unknown };

// Acknowledging a retry must never hide an interrupted enqueue. Route, append and record receipt together.
const enqueue = `
  if redis.call('EXISTS', KEYS[2]) == 1 then return 0 end
  local owner = redis.call('HGET', KEYS[1], ARGV[1])
  if not owner then return -1 end
  redis.call('XADD', ARGV[2] .. owner .. ARGV[3], '*', 'payload', ARGV[4])
  redis.call('SET', KEYS[2], '1', 'EX', ARGV[5])
  return 1
`;

export async function receiveConnectionWebhook(connectorId: string, request: { body: Uint8Array; headers: Headers }): Promise<WebhookAnswer> {
  const connector = isConnectorId(connectorId) ? CONNECTORS[connectorId] : undefined;
  const secret = connector && SECRETS[connector.id];
  if (!connector?.webhook) return { status: 404, body: { message: `No webhooks for ${connectorId}` } };
  if (!secret) return { status: 503, body: { message: `${connector.name} is not configured on this server` } };
  const webhook = { body: request.body, headers: request.headers, now: Date.now() };
  if (!connector.webhook.verify(webhook, secret)) return { status: 401, body: { message: "Signature does not match" } };
  const delivery = connector.webhook.receive(webhook);
  if (!delivery) return { status: 400, body: { message: "Unreadable delivery" } };
  if (delivery.reply !== undefined) return { status: 200, body: delivery.reply };
  if (delivery.payload === null || delivery.accounts.length === 0) return { status: 200, body: null };

  if (!delivery.id) return { status: 400, body: { message: "Missing delivery id" } };
  for (const account of new Set(delivery.accounts)) {
    const [row] = await db.select({ id: userConnections.id, signedInAt: userConnections.signedInAt }).from(userConnections)
      .innerJoin(spaceChannels, eq(spaceChannels.connectionId, userConnections.id))
      .where(and(eq(userConnections.exclusiveKey, exclusiveKeyOf(connector.id, account)), eq(userConnections.status, "active"))).limit(1);
    if (!row) continue;
    const entry: GatewayWebhookEntry = { connectionId: row.id, rev: row.signedInAt.getTime(), payload: delivery.payload, receivedAt: webhook.now };
    const seen = `connections:webhook:seen:${row.id}:${delivery.id}`;
    const queued = await redis.eval(enqueue, 2, GATEWAY_LISTENER_ROUTING_KEY, seen, row.id, GATEWAY_WEBHOOK_PREFIX, GATEWAY_WEBHOOK_SUFFIX, JSON.stringify(entry), SEEN_TTL_SEC);
    if (queued === -1) return { status: 503, body: { message: "Listener route temporarily unavailable" } };
  }
  return { status: 200, body: null };
}
