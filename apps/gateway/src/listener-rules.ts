import {
  CONNECTION_EVENT,
  CONNECTION_EVENT_DATA_MAX_CHARS,
  CONNECTION_MESSAGE_EVENT,
  CONNECTION_MESSAGE_TEXT_MAX_CHARS,
  type ChannelConnectorId,
  type ConnectionEventPayload,
  type ConnectionMessagePayload,
} from "@cohub/protocol";
import { channelMessageContextOf, routeListenerChannel, type ChannelConfig, type ChannelProvider, type GatewayListenerChannel, type GatewayMessageCreateEvent } from "@cohub/protocol/gateway";
import type { InboundFacts, ListenerEvent } from "./providers/base.js";

type MentionPolicy = { inbound?: { requireMentionInGuild?: boolean; requireMentionInGroup?: boolean } };

/** Outside direct chats a channel answers only when addressed, unless its config says otherwise. */
export function answers(config: ChannelConfig | null, facts: InboundFacts): boolean {
  if (facts.direct || facts.mentioned) return true;
  const inbound = (config as MentionPolicy | null)?.inbound;
  return (inbound?.requireMentionInGuild ?? inbound?.requireMentionInGroup) === false;
}

export function outboundChannel<T extends Pick<GatewayListenerChannel, "id" | "scope">>(channels: readonly T[], cmd: { channelId: string; externalChatId: string; provider: ChannelProvider }): T | null {
  if (cmd.provider === "slack" || cmd.provider === "telegram" || cmd.provider === "dingtalk") {
    const scope = [cmd.externalChatId];
    if (cmd.provider === "slack" && cmd.externalChatId.includes(":")) scope.push(cmd.externalChatId.split(":")[0] ?? "");
    const current = routeListenerChannel(channels, scope);
    return current?.id === cmd.channelId ? current : null;
  }
  const channel = channels.find((candidate) => candidate.id === cmd.channelId) ?? null;
  const claimed = channels.find((candidate) => candidate.scope?.includes(cmd.externalChatId));
  return claimed && claimed !== channel ? null : channel;
}

export function connectionMessageEvent(connection: { id: string; connector: ChannelConnectorId }, spaceId: string, event: GatewayMessageCreateEvent) {
  const text = event.content.flatMap((block) => block.type === "text" ? [block.text] : []).join("\n");
  return {
    id: event.externalMessageId ? `${connection.id}:${event.externalChatId}:${event.externalMessageId}` : `${connection.id}:${event.eventId}`,
    type: CONNECTION_MESSAGE_EVENT,
    timestamp: event.timestamp,
    spaceId,
    payload: {
      ...channelMessageContextOf(connection, event),
      text: text.slice(0, CONNECTION_MESSAGE_TEXT_MAX_CHARS),
    } satisfies ConnectionMessagePayload,
  };
}

export function boundedEventData(data: Record<string, unknown>): Record<string, unknown> {
  if (JSON.stringify(data).length <= CONNECTION_EVENT_DATA_MAX_CHARS) return data;
  const kept: Record<string, unknown> = { truncated: true };
  for (const [key, value] of Object.entries(data)) {
    if (value === null || typeof value === "number" || typeof value === "boolean") kept[key] = value;
    else if (typeof value === "string") kept[key] = value.slice(0, 1000);
  }
  return kept;
}

export function connectionEvent(connection: { id: string; connector: ChannelConnectorId }, spaceId: string, event: ListenerEvent, timestamp = Date.now()) {
  return {
    id: `${connection.id}:${event.id}`,
    type: CONNECTION_EVENT,
    timestamp,
    spaceId,
    payload: {
      connectionId: connection.id,
      connector: connection.connector,
      type: event.type,
      chatId: event.scope[0] ?? null,
      messageId: event.messageId ?? null,
      actor: event.actor ? { id: event.actor.id, name: event.actor.name ?? null, role: event.actor.role ?? null } : null,
      data: boundedEventData(event.data),
    } satisfies ConnectionEventPayload,
  };
}
