import { GatewayIntentBits, Partials } from "discord.js";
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
