import type { ChannelConnectorId } from "@cohub/protocol";
import {
  gatewayListenerChannelsKey,
  routeListenerChannel,
  type GatewayListenerChannel,
  type PlannedGatewayOutboundCommand,
} from "@cohub/protocol/gateway";
import { createLogger } from "@cohub/infra/logging";
import { reportListenerRefused } from "./api-client.js";
import { publishInboundEvent } from "./bus.js";
import { answers, connectionMessageEvent } from "./listener-rules.js";
import type { Admission, ListenerContext } from "./providers/base.js";
import { redisCommandClient } from "./redis.js";
import { enqueueSpaceHookFromEvent } from "./space-hooks.js";

const logger = createLogger({ serviceName: "cohub-gateway" });
const CHANNELS_TTL_MS = 3000;
const channelsCache = new Map<string, { expiresAt: number; channels: GatewayListenerChannel[] }>();

/** The Space channels on a connection, as the API last wrote them. Read on every message, so held briefly. */
async function channelsOf(connectionId: string): Promise<GatewayListenerChannel[]> {
  const now = Date.now();
  const cached = channelsCache.get(connectionId);
  if (cached && cached.expiresAt > now) return cached.channels;
  let channels: GatewayListenerChannel[] = [];
  try {
    const raw = await redisCommandClient.get(gatewayListenerChannelsKey(connectionId));
    if (raw) channels = JSON.parse(raw) as GatewayListenerChannel[];
  } catch (error) {
    logger.error(`[Listeners] Failed to read the channels of connection ${connectionId}:`, error);
    return cached?.channels ?? [];
  }
  channelsCache.set(connectionId, { expiresAt: now + CHANNELS_TTL_MS, channels });
  return channels;
}

const admissionOf = (channel: GatewayListenerChannel | null | undefined): Admission | null =>
  channel ? { channelId: channel.id, config: channel.config, chat: channel.config?.inbound?.chat !== false } : null;

export async function admissionForOutbound(cmd: PlannedGatewayOutboundCommand): Promise<Admission | null> {
  return admissionOf((await channelsOf(cmd.connectionId)).find((channel) => channel.id === cmd.channelId));
}

export function forgetListener(connectionId: string) {
  channelsCache.delete(connectionId);
}

export function createListenerContext(id: string, connector: ChannelConnectorId, credentials: Record<string, unknown>): ListenerContext {
  const route = async (scope: string[]) => admissionOf(routeListenerChannel(await channelsOf(id), scope));
  let refused = false;
  return {
    id,
    credentials,
    route,
    async admit(facts) {
      const admission = await route(facts.scope);
      return admission && answers(admission.config, facts) ? admission : null;
    },
    async emit(event) {
      const channel = (await channelsOf(id)).find((candidate) => candidate.id === event.channelId);
      if (channel && event.eventType === "message_create") void enqueueSpaceHookFromEvent(connectionMessageEvent({ id, connector }, channel.spaceId, event));
      if (admissionOf(channel)?.chat === false) return;
      await publishInboundEvent(event);
    },
    refused(reason) {
      if (refused) return;
      refused = true;
      void reportListenerRefused(id, reason).catch((error) => {
        refused = false;
        logger.warn(`[Listeners] Failed to report the refused sign-in of connection ${id}:`, error);
      });
    },
  };
}
