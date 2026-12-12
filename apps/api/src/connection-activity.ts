import { spaceChannels, spaceSessionBindings, spaceSessions, spaces } from "@cohub/db";
import {
  GATEWAY_LISTENER_CHATS_MAX,
  gatewayListenerChatInfoKey,
  gatewayListenerChatsKey,
  gatewayListenerHealthLogKey,
  gatewayListenerReceivedKey,
  type ChannelHealthReasonCode,
  type ChannelRuntimeState,
  type GatewayListenerChatInfo,
} from "@cohub/protocol/gateway";
import type { ConnectionActivity, ConnectionChat, ConnectionHealthEvent, ConnectionSession } from "@cohub/protocol";
import { eq, inArray, sql } from "drizzle-orm";
import { connections } from "./connections.js";
import { db } from "./db/index.js";
import { redisCommandClient as redis } from "./redis.js";

const EVENTS_SHOWN = 30;
const SESSIONS_SHOWN = 10;

function parseInfo(raw: string | null | undefined): GatewayListenerChatInfo {
  if (!raw) return {};
  try {
    return JSON.parse(raw) as GatewayListenerChatInfo;
  } catch {
    return {};
  }
}

export async function connectionChats(userId: string, id: string): Promise<ConnectionChat[]> {
  const connection = await connections.get(userId, id);
  const [listed, seen] = await Promise.all([
    connections.listChats(userId, id).catch(() => []),
    redis.zrevrange(gatewayListenerChatsKey(id), 0, GATEWAY_LISTENER_CHATS_MAX - 1, "WITHSCORES"),
  ]);
  const seenIds = seen.filter((_, index) => index % 2 === 0);
  const infos = seenIds.length > 0 ? await redis.hmget(gatewayListenerChatInfoKey(id), ...seenIds) : [];
  const claimedBy = new Map<string, ConnectionChat["space"]>();
  for (const channel of connection.channels) {
    for (const chat of channel.scope ?? []) claimedBy.set(chat, { id: channel.spaceId, name: channel.spaceName });
  }
  const listedById = new Map(listed.map((chat) => [chat.id, chat]));
  const chats = new Map<string, ConnectionChat>();
  seenIds.forEach((chatId, index) => {
    const info = parseInfo(infos[index]);
    const listedChat = listedById.get(chatId);
    chats.set(chatId, {
      id: chatId,
      name: listedChat?.name ?? info.name ?? null,
      direct: info.direct ?? listedChat?.direct ?? false,
      lastSeenAt: new Date(Number(seen[index * 2 + 1])).toISOString(),
      space: claimedBy.get(chatId) ?? null,
    });
  });
  for (const chat of listed) {
    if (!chats.has(chat.id)) chats.set(chat.id, { ...chat, lastSeenAt: null, space: claimedBy.get(chat.id) ?? null });
  }
  return [...chats.values()];
}

function healthEventOf(fields: string[]): ConnectionHealthEvent | null {
  const value: Record<string, string> = {};
  for (let index = 0; index + 1 < fields.length; index += 2) value[fields[index] as string] = fields[index + 1] as string;
  if (!value.state || !value.at) return null;
  return {
    state: value.state as ChannelRuntimeState,
    reasonCode: (value.reasonCode || null) as ChannelHealthReasonCode | null,
    message: value.message || null,
    at: value.at,
  };
}

async function recentSessions(connectionId: string): Promise<ConnectionSession[]> {
  const channels = await db.select({ id: spaceChannels.id }).from(spaceChannels).where(eq(spaceChannels.connectionId, connectionId));
  if (channels.length === 0) return [];
  const perChannel = await Promise.all(channels.map((channel) => db
    .select({ sessionId: spaceSessionBindings.spaceSessionId, lastMessageAt: spaceSessionBindings.lastMessageAt })
    .from(spaceSessionBindings)
    .where(eq(spaceSessionBindings.spaceChannelId, channel.id))
    .orderBy(sql`${spaceSessionBindings.lastMessageAt} desc nulls last`)
    .limit(SESSIONS_SHOWN)));
  const latest = perChannel.flat()
    .sort((a, b) => (b.lastMessageAt?.getTime() ?? 0) - (a.lastMessageAt?.getTime() ?? 0))
    .slice(0, SESSIONS_SHOWN);
  if (latest.length === 0) return [];
  const rows = await db.select({ id: spaceSessions.id, spaceId: spaceSessions.spaceId, spaceName: spaces.name, title: spaceSessions.title })
    .from(spaceSessions)
    .innerJoin(spaces, eq(spaces.id, spaceSessions.spaceId))
    .where(inArray(spaceSessions.id, latest.map((binding) => binding.sessionId)));
  const byId = new Map(rows.map((row) => [row.id, row]));
  return latest.flatMap((binding) => {
    const session = byId.get(binding.sessionId);
    return session ? [{ ...session, lastMessageAt: binding.lastMessageAt?.toISOString() ?? null }] : [];
  });
}

export async function connectionActivity(userId: string, id: string): Promise<ConnectionActivity> {
  await connections.get(userId, id);
  const [entries, sessions, received] = await Promise.all([
    redis.xrevrange(gatewayListenerHealthLogKey(id), "+", "-", "COUNT", EVENTS_SHOWN),
    recentSessions(id),
    redis.hgetall(gatewayListenerReceivedKey(id)),
  ]);
  return {
    events: entries.flatMap(([, fields]) => healthEventOf(fields) ?? []),
    sessions,
    received: Object.entries(received)
      .map(([type, at]) => ({ type, at: Number(at) }))
      .filter((entry) => Number.isFinite(entry.at))
      .sort((a, b) => b.at - a.at)
      .map((entry) => ({ type: entry.type, at: new Date(entry.at).toISOString() })),
  };
}
