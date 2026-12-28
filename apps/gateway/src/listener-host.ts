import {
  GATEWAY_LISTENER_CHATS_MAX,
  gatewayListenerChannelsKey,
  gatewayListenerChatInfoKey,
  gatewayListenerChatsKey,
  gatewayListenerReceivedKey,
  type GatewayListenerChatInfo,
  routeListenerChannel,
  type GatewayListenerChannel,
  type GatewayListenerTask,
  type PlannedGatewayOutboundCommand,
} from "@cohub/protocol/gateway";
import { createLogger } from "@cohub/infra/logging";
import { reportListenerRefused } from "./api-client.js";
import { publishInboundEvent } from "./bus.js";
import { touchChannelInbound } from "./channel-health.js";
import { answers, connectionEvent, connectionMessageEvent, outboundChannel } from "./listener-rules.js";
import type { Admission, InboundFacts, ListenerContext } from "./providers/base.js";
import { redisCommandClient } from "./redis.js";
import { enqueueSpaceHookFromEvent } from "./space-hooks.js";

const logger = createLogger({ serviceName: "cohub-gateway" });
const CHANNELS_TTL_MS = 3000;
const channelsCache = new Map<string, { expiresAt: number; channels: GatewayListenerChannel[] }>();

/** The Space channels on a connection, as the API last wrote them. Read on every message, so held briefly. */
async function channelsOf(connectionId: string, fresh = false): Promise<GatewayListenerChannel[]> {
  const now = Date.now();
  const cached = channelsCache.get(connectionId);
  if (!fresh && cached && cached.expiresAt > now) return cached.channels;
  let channels: GatewayListenerChannel[] = [];
  try {
    const raw = await redisCommandClient.get(gatewayListenerChannelsKey(connectionId));
    if (raw) channels = JSON.parse(raw) as GatewayListenerChannel[];
  } catch (error) {
    if (fresh || !cached) throw error;
    return cached.channels;
  }
  channelsCache.set(connectionId, { expiresAt: now + CHANNELS_TTL_MS, channels });
  return channels;
}

const CHAT_SEEN_RESOLUTION_MS = 60_000;
const CHATS_TTL_SECONDS = 60 * 60 * 24 * 30;
const chatSeenAt = new Map<string, number>();

function rememberChats(connectionId: string, facts: InboundFacts) {
  const now = Date.now();
  const fresh = facts.scope.filter((chat) => {
    const key = `${connectionId}\0${chat}`;
    if ((chatSeenAt.get(key) ?? 0) > now - CHAT_SEEN_RESOLUTION_MS) return false;
    chatSeenAt.set(key, now);
    return true;
  });
  if (fresh.length === 0) return;
  if (chatSeenAt.size > 10_000) chatSeenAt.clear();
  const chats = gatewayListenerChatsKey(connectionId);
  const info = gatewayListenerChatInfoKey(connectionId);
  const multi = redisCommandClient.multi();
  for (const chat of fresh) {
    multi.zadd(chats, now, chat);
    const name = facts.names?.[chat];
    const direct = facts.direct && chat === facts.scope[0];
    if (name || direct) multi.hset(info, chat, JSON.stringify({ ...(name ? { name } : {}), ...(direct ? { direct } : {}) } satisfies GatewayListenerChatInfo));
  }
  multi.expire(chats, CHATS_TTL_SECONDS).expire(info, CHATS_TTL_SECONDS).zcard(chats);
  void (async () => {
    const results = await multi.exec();
    if (Number(results?.at(-1)?.[1] ?? 0) <= GATEWAY_LISTENER_CHATS_MAX) return;
    const stale = await redisCommandClient.zrange(chats, "0", String(-GATEWAY_LISTENER_CHATS_MAX - 1));
    if (stale.length > 0) await redisCommandClient.multi().zrem(chats, ...stale).hdel(info, ...stale).exec();
  })().catch((error) => logger.warn(`[Listeners] Failed to remember the chats of connection ${connectionId}:`, error));
}

const RECEIVED_RESOLUTION_MS = 60_000;
const RECEIVED_TTL_SECONDS = 60 * 60 * 24 * 30;
const receivedAt = new Map<string, number>();

export function rememberReceived(connectionId: string, type: string) {
  const now = Date.now();
  const key = `${connectionId}\0${type}`;
  if ((receivedAt.get(key) ?? 0) > now - RECEIVED_RESOLUTION_MS) return;
  if (receivedAt.size > 10_000) receivedAt.clear();
  receivedAt.set(key, now);
  const hash = gatewayListenerReceivedKey(connectionId);
  void redisCommandClient.multi().hset(hash, type, String(now)).expire(hash, RECEIVED_TTL_SECONDS).exec()
    .catch((error) => logger.warn(`[Listeners] Failed to note a ${type} event on connection ${connectionId}:`, error));
}

const admissionOf = (channel: GatewayListenerChannel | null | undefined): Admission | null =>
  channel ? { channelId: channel.id, config: channel.config, chat: channel.config?.inbound?.chat !== false } : null;

export async function admissionForOutbound(cmd: PlannedGatewayOutboundCommand): Promise<Admission | null> {
  const fresh = cmd.provider === "slack" || cmd.provider === "telegram" || cmd.provider === "dingtalk";
  const admission = admissionOf(outboundChannel(await channelsOf(cmd.connectionId, fresh), cmd));
  return fresh && !admission?.chat ? null : admission;
}

export function forgetListener(connectionId: string) {
  channelsCache.delete(connectionId);
}

export function createListenerContext(id: string, task: GatewayListenerTask, credentials: Record<string, unknown>): ListenerContext {
  const { connector, rev } = task;
  const reliable = connector === "slack_bot" || connector === "github" || connector === "telegram_bot" || connector === "dingtalk_bot";
  const channels = () => reliable ? channelsOf(id, true) : channelsOf(id).catch((error) => {
    logger.error(`[Listeners] Failed to read the channels of connection ${id}:`, error);
    return [] as GatewayListenerChannel[];
  });
  const route = async (scope: string[]) => admissionOf(routeListenerChannel(await channels(), scope));
  let refused = false;
  return {
    id,
    credentials,
    channels: () => channelsOf(id, true),
    route,
    async admit(facts) {
      rememberChats(id, facts);
      const admission = await route(facts.scope);
      return admission && answers(admission.config, facts) ? admission : null;
    },
    async emit(event) {
      if (event.eventType === "message_create") {
        void touchChannelInbound(id).catch(() => undefined);
        rememberReceived(id, "message");
      }
      const current = await channels();
      const channel = reliable ? outboundChannel(current, event) : current.find((candidate) => candidate.id === event.channelId);
      if (!channel) return;
      if (event.eventType === "message_create") await enqueueSpaceHookFromEvent(connectionMessageEvent({ id, connector }, channel.spaceId, event), reliable);
      if (admissionOf(channel)?.chat === false) return;
      await publishInboundEvent(event);
    },
    async event(event) {
      if (connector === "github") void touchChannelInbound(id).catch(() => undefined);
      rememberReceived(id, event.type);
      const channel = routeListenerChannel(await channels(), event.scope);
      if (!channel || (event.admittedChannelId && event.admittedChannelId !== channel.id)) return;
      await enqueueSpaceHookFromEvent(connectionEvent({ id, connector }, channel.spaceId, event), reliable);
    },
    refused(reason) {
      if (refused) return;
      refused = true;
      void reportListenerRefused(id, rev, reason).catch((error) => {
        refused = false;
        logger.warn(`[Listeners] Failed to report the refused sign-in of connection ${id}:`, error);
      });
    },
  };
}
