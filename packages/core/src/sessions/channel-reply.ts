import { providerMessageRefs, spaceChannels, spaceSessionBindings } from "@cohub/db";
import { GATEWAY_LISTENER_ROUTING_KEY, getGatewayNodeOutboundStreamKey, type ChannelProvider, type GatewayOutboundCommand } from "@cohub/protocol/gateway";
import type { MessageRecord } from "@cohub/protocol/model";
import { and, desc, eq, sql } from "drizzle-orm";
import type { PostgresJsDatabase } from "drizzle-orm/postgres-js";

type Database = Pick<PostgresJsDatabase<Record<string, unknown>>, "select">;
type OutboundRedis = {
  hget(key: string, field: string): Promise<string | null>;
  xadd(key: string, id: string, field: string, value: string): Promise<unknown>;
};

export async function dispatchIntermediateReply(db: Database, redis: OutboundRedis, spaceId: string, message: MessageRecord) {
  if (message.role !== "assistant" || message.meta?.messageKind !== "assistant_intermediate") return;
  const text = message.content.flatMap(block => block.type === "text" ? [block.text] : []).join("\n").trim();
  if (!text) return;

  const anchor = typeof message.meta.anchorUserMessageId === "string" ? message.meta.anchorUserMessageId : message.id;
  const inbound = db.select({ externalId: providerMessageRefs.externalMessageId }).from(providerMessageRefs)
    .where(and(eq(providerMessageRefs.spaceChannelId, spaceSessionBindings.spaceChannelId),
      eq(providerMessageRefs.sessionMessageId, anchor), eq(providerMessageRefs.direction, "inbound")))
    .orderBy(desc(providerMessageRefs.createdAt)).limit(1).as("inbound");
  const bindings = await db.select({
    id: spaceSessionBindings.id, channelId: spaceChannels.id, connectionId: spaceChannels.connectionId,
    provider: spaceSessionBindings.provider, externalChatId: spaceSessionBindings.externalChatId,
    bindingKey: spaceSessionBindings.bindingKey, replyTo: inbound.externalId,
  }).from(spaceSessionBindings)
    .innerJoin(spaceChannels, eq(spaceChannels.id, spaceSessionBindings.spaceChannelId))
    .leftJoinLateral(inbound, sql`true`)
    .where(and(
      eq(spaceSessionBindings.spaceSessionId, message.sessionId),
      eq(spaceChannels.spaceId, spaceId),
      eq(spaceSessionBindings.status, "active"),
      sql`${spaceChannels.config} #>> '{inbound,chat}' is distinct from 'false'`,
    ));

  if (!bindings.length) return;
  const results = await Promise.allSettled(bindings.map(async binding => {
    if (!binding.externalChatId) return;
    const nodeId = await redis.hget(GATEWAY_LISTENER_ROUTING_KEY, binding.connectionId);
    if (!nodeId) throw new Error(`No gateway route for intermediate reply on channel ${binding.channelId}`);
    const command: GatewayOutboundCommand = {
      commandId: `intermediate:${binding.id}:${message.id}`, timestamp: Date.now(),
      connectionId: binding.connectionId, channelId: binding.channelId, provider: binding.provider as ChannelProvider,
      externalChatId: binding.externalChatId, replyToExternalMessageId: binding.replyTo ?? undefined,
      spaceId, spaceSessionId: message.sessionId, sessionMessageId: message.id,
      content: [{ type: "text", text }],
      meta: { messageKind: "assistant_intermediate", bindingKey: binding.bindingKey, targetNodeId: nodeId },
    };
    await redis.xadd(getGatewayNodeOutboundStreamKey(nodeId), "*", "payload", JSON.stringify(command));
  }));
  for (const result of results) if (result.status === "rejected") throw result.reason;
}
