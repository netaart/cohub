import type { SlackMessageEvent } from "./api.js";

const SPOKEN = new Set([undefined, "file_share", "thread_broadcast"]);

export const isSpoken = (message: SlackMessageEvent) => SPOKEN.has(message.subtype);

export function chatOf(message: Pick<SlackMessageEvent, "channel" | "channel_type" | "ts" | "thread_ts">) {
  const direct = message.channel_type === "im";
  const root = message.thread_ts ?? (direct ? null : message.ts);
  return { id: root ? `${message.channel}:${root}` : message.channel, channel: message.channel, threadTs: root, direct };
}

export function targetOf(chatId: string): { channel: string; threadTs: string | null } {
  const [channel = chatId, threadTs] = chatId.split(":");
  return { channel, threadTs: threadTs ?? null };
}

export const mentions = (text: string, userId: string) => text.includes(`<@${userId}>`) || text.includes(`<@${userId}|`);

export function plainText(text: string, botUserId: string): string {
  return text
    .replace(new RegExp(`<@${botUserId}(\\|[^>]*)?>`, "g"), "")
    .replace(/<@([A-Z0-9]+)(?:\|([^>]+))?>/g, (_, id: string, name?: string) => `@${name ?? id}`)
    .replace(/<#([A-Z0-9]+)(?:\|([^>]*))?>/g, (_, id: string, name?: string) => `#${name || id}`)
    .replace(/<!(here|channel|everyone)(?:\|[^>]*)?>/g, "@$1")
    .replace(/<!subteam\^[A-Z0-9]+(?:\|([^>]+))?>/g, (_, name?: string) => name ?? "@group")
    .replace(/<((?:https?|mailto):[^|>]+)\|([^>]+)>/g, "[$2]($1)")
    .replace(/<((?:https?|mailto):[^>]+)>/g, "$1")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&amp;/g, "&")
    .replace(/[ \t]{2,}/g, " ")
    .trim();
}
