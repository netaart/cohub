import type { ListenerEvent } from "../base.js";
import type { TelegramMemberUpdate, TelegramMessage, TelegramUpdate, TelegramUser } from "./api.js";

const PRESENT = new Set(["creator", "administrator", "member", "restricted"]);

export const fullName = (user: Pick<TelegramUser, "first_name" | "last_name">) => [user.first_name, user.last_name].filter(Boolean).join(" ");
export const actorOf = (user: TelegramUser | undefined) => user ? { id: String(user.id), name: fullName(user) || user.username || null } : null;
export const chatTitle = (chat: TelegramMessage["chat"]) => chat.title ?? ([chat.first_name, chat.last_name].filter(Boolean).join(" ") || null);

export function chatKeyOf(update: TelegramUpdate): string {
  const chat = update.message?.chat ?? update.callback_query?.message?.chat ?? update.message_reaction?.chat ?? update.my_chat_member?.chat ?? update.chat_member?.chat;
  return chat ? String(chat.id) : "";
}

export function addressedTo(bot: Pick<TelegramUser, "id" | "username">, message: TelegramMessage): boolean {
  if (message.reply_to_message?.from?.id === bot.id) return true;
  const text = message.text ?? message.caption ?? "";
  const handle = bot.username ? `@${bot.username.toLowerCase()}` : null;
  return (message.entities ?? message.caption_entities ?? []).some((entity) => {
    const part = text.slice(entity.offset, entity.offset + entity.length).toLowerCase();
    if (entity.type === "text_mention") return entity.user?.id === bot.id;
    if (entity.type === "mention") return part === handle;
    if (entity.type === "bot_command") return entity.offset === 0 && (!part.includes("@") || (handle !== null && part.endsWith(handle)));
    return false;
  });
}

export function reactionEvents(update: TelegramUpdate): ListenerEvent[] {
  const reaction = update.message_reaction;
  if (!reaction) return [];
  const emoji = (list: typeof reaction.new_reaction) =>
    list.flatMap((item) => item.type === "emoji" ? [item.emoji] : item.type === "custom_emoji" ? [item.custom_emoji_id] : []);
  const before = emoji(reaction.old_reaction);
  const after = emoji(reaction.new_reaction);
  const actor = reaction.user ? actorOf(reaction.user) : reaction.actor_chat ? { id: String(reaction.actor_chat.id), name: reaction.actor_chat.title ?? null } : null;
  const base = { scope: [String(reaction.chat.id)], messageId: String(reaction.message_id), actor };
  return [
    ...after.filter((item) => !before.includes(item)).map((item) => ({ ...base, id: `u${update.update_id}:+${item}`, type: "reaction.added" as const, data: { emoji: item } })),
    ...before.filter((item) => !after.includes(item)).map((item) => ({ ...base, id: `u${update.update_id}:-${item}`, type: "reaction.removed" as const, data: { emoji: item } })),
  ];
}

export function membershipEvent(updateId: number, change: TelegramMemberUpdate, who: "bot" | "member"): ListenerEvent | null {
  const was = PRESENT.has(change.old_chat_member.status);
  const is = PRESENT.has(change.new_chat_member.status);
  if (was === is) return null;
  const user = change.new_chat_member.user;
  return {
    id: `u${updateId}`,
    type: who === "bot" ? (is ? "bot.added" : "bot.removed") : (is ? "member.joined" : "member.left"),
    scope: [String(change.chat.id)],
    actor: actorOf(change.from),
    data: {
      chatType: change.chat.type,
      chatTitle: change.chat.title ?? null,
      status: change.new_chat_member.status,
      ...(who === "member" ? { user: { id: String(user.id), name: fullName(user), username: user.username ?? null, bot: user.is_bot } } : {}),
    },
  };
}
