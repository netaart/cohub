import { CONNECTION_EVENT_DATA_MAX_CHARS, type ChannelSenderRole } from "@cohub/protocol";
import { GatewayIntentBits, Partials, PermissionFlagsBits, type PermissionsBitField } from "discord.js";
import type { ListenerEvent } from "../base.js";

/**
 * What the client asks Discord for. A privileged intent the app has not enabled in the Developer Portal fails the
 * login (close 4014), so Server Members is asked for only when the connection's sign-in found it enabled.
 */
export function clientOptionsOf(credentials: Record<string, unknown>) {
  const members = credentials.guildMembers === "enabled" || credentials.guildMembers === "limited";
  return {
    intents: [
      GatewayIntentBits.Guilds,
      GatewayIntentBits.GuildMessages,
      GatewayIntentBits.MessageContent,
      GatewayIntentBits.DirectMessages,
      GatewayIntentBits.GuildMessageReactions,
      GatewayIntentBits.DirectMessageReactions,
      ...(members ? [GatewayIntentBits.GuildMembers] : []),
    ],
    partials: [Partials.Channel, Partials.Message, Partials.Reaction, Partials.User, ...(members ? [Partials.GuildMember] : [])],
  };
}

// discord.js mutates mentions in place, linking each member back to its user.
export function rawInboundEvent(packet: { t?: string | null; d?: unknown }): { id: string; event: unknown } | null {
  if (packet.t !== "MESSAGE_CREATE" && packet.t !== "INTERACTION_CREATE") return null;
  const id = (packet.d as { id?: unknown } | null | undefined)?.id;
  if (typeof id !== "string") return null;
  const event = structuredClone(packet);
  if (packet.t === "INTERACTION_CREATE" && event.d && typeof event.d === "object" && "token" in event.d) {
    Reflect.deleteProperty(event.d, "token");
  }
  return { id, event };
}

const MANAGES_CHAT = [PermissionFlagsBits.Administrator, PermissionFlagsBits.ManageGuild, PermissionFlagsBits.ManageChannels];

export function senderRole(userId: string, guildOwnerId: string | undefined, permissions: Readonly<PermissionsBitField> | null | undefined): ChannelSenderRole {
  if (userId === guildOwnerId) return "owner";
  return permissions?.any(MANAGES_CHAT) ? "admin" : "member";
}

export const scopeOf = (channelId: string, parentId: string | null | undefined, guildId: string | null | undefined) =>
  [channelId, parentId, guildId].filter((id): id is string => Boolean(id));

export function reactionEvent(
  type: "reaction.added" | "reaction.removed",
  facts: { scope: string[]; messageId: string; emoji: { name: string | null; id: string | null }; user: { id: string; username?: string | null } },
  at = Date.now(),
): ListenerEvent {
  return {
    id: `${type}:${facts.messageId}:${facts.user.id}:${facts.emoji.id ?? facts.emoji.name}:${at}`,
    type,
    scope: facts.scope,
    messageId: facts.messageId,
    actor: { id: facts.user.id, name: facts.user.username ?? null },
    data: { emoji: { name: facts.emoji.name, id: facts.emoji.id } },
  };
}

type MessageTarget = {
  id: string;
  channelId: string;
  url: string;
  content: string;
  author: { id: string; username: string; bot: boolean };
  embeds: readonly { title: string | null; description: string | null }[];
};

export function messageCommandData(base: { name: string; locale: string; guildId: string | null; token: string }, message: MessageTarget) {
  const { id, channelId, url, content, author } = message;
  const targetMessage = {
    id, channelId, url, content,
    author: { id: author.id, username: author.username, bot: author.bot },
    embeds: message.embeds.map(({ title, description }) => ({ title, description })),
    truncated: undefined as true | undefined,
  };
  const data = { ...base, type: "message", targetMessage };
  const fits = () => JSON.stringify(data).length <= CONNECTION_EVENT_DATA_MAX_CHARS;
  if (fits()) return data;
  targetMessage.truncated = true;
  while (targetMessage.embeds.length) {
    targetMessage.embeds.pop();
    if (fits()) return data;
  }
  const chars = Array.from(content);
  let low = 0, high = chars.length;
  while (low < high) {
    const mid = Math.ceil((low + high) / 2);
    targetMessage.content = chars.slice(0, mid).join("");
    if (fits()) low = mid;
    else high = mid - 1;
  }
  targetMessage.content = chars.slice(0, low).join("");
  return data;
}

type CommandOption = {
  name: string;
  value?: string | number | boolean;
  user?: { id: string; username: string } | null;
  role?: { id: string; name: string } | null;
  channel?: { id: string; name?: string | null } | null;
  attachment?: { id: string; name: string; contentType: string | null; size: number; url: string } | null;
};

export function commandOptionsOf(options: readonly CommandOption[]): Record<string, unknown> {
  return Object.fromEntries(options.map((option) => {
    const { attachment, user, role, channel } = option;
    if (attachment) return [option.name, { id: attachment.id, name: attachment.name, contentType: attachment.contentType, size: attachment.size, url: attachment.url }];
    if (user) return [option.name, { id: user.id, name: user.username }];
    if (role) return [option.name, { id: role.id, name: role.name }];
    if (channel) return [option.name, { id: channel.id, name: channel.name ?? null }];
    return [option.name, option.value ?? null];
  }));
}
