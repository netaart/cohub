import {
  CONNECTION_MESSAGE_EVENT,
  CONNECTION_MESSAGE_TEXT_MAX_CHARS,
  type ChannelConnectorId,
  type ConnectionMessagePayload,
} from "@cohub/protocol";
import type { ChannelConfig, GatewayListenerChannel, GatewayMessageCreateEvent } from "@cohub/protocol/gateway";
import type { InboundFacts } from "./providers/base.js";

type MentionPolicy = { inbound?: { requireMentionInGuild?: boolean; requireMentionInGroup?: boolean } };

/** Outside direct chats a channel answers only when addressed, unless its config says otherwise. */
export function answers(config: ChannelConfig | null, facts: InboundFacts): boolean {
  if (facts.direct || facts.mentioned) return true;
  const inbound = (config as MentionPolicy | null)?.inbound;
  return (inbound?.requireMentionInGuild ?? inbound?.requireMentionInGroup) === false;
}

export function outboundChannel<T extends Pick<GatewayListenerChannel, "id" | "scope">>(channels: readonly T[], cmd: { channelId: string; externalChatId: string }): T | null {
  const channel = channels.find((candidate) => candidate.id === cmd.channelId) ?? null;
  const claimed = channels.find((candidate) => candidate.scope?.includes(cmd.externalChatId));
  return claimed && claimed !== channel ? null : channel;
}

/** A message as the Space's hooks see it. The id is the service's, so a message it delivers twice fires once. */
export function connectionMessageEvent(connection: { id: string; connector: ChannelConnectorId }, spaceId: string, event: GatewayMessageCreateEvent) {
  const text = event.content.flatMap((block) => block.type === "text" ? [block.text] : []).join("\n");
  return {
    id: `${connection.id}:${event.externalMessageId || event.eventId}`,
    type: CONNECTION_MESSAGE_EVENT,
    timestamp: event.timestamp,
    spaceId,
    payload: {
      connectionId: connection.id,
      connector: connection.connector,
      chatId: event.externalChatId,
      messageId: event.externalMessageId,
      sender: { id: event.sender.id, name: event.sender.name ?? null },
      text: text.slice(0, CONNECTION_MESSAGE_TEXT_MAX_CHARS),
    } satisfies ConnectionMessagePayload,
  };
}
