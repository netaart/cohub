import {
  gatewayListenerChannelsKey,
  routeListenerChannel,
  type ChannelConfig,
  type GatewayListenerChannel,
  type PlannedGatewayOutboundCommand,
} from "@cohub/protocol/gateway";
import { createLogger } from "@cohub/infra/logging";
import { reportListenerRefused } from "./api-client.js";
import { publishInboundEvent } from "./bus.js";
import type { Admission, InboundFacts, ListenerContext } from "./providers/base.js";
import { redisCommandClient } from "./redis.js";

const logger = createLogger({ serviceName: "cohub-gateway" });
const CHANNELS_TTL_MS = 3000;
const channelsCache = new Map<string, { expiresAt: number; channels: GatewayListenerChannel[] }>();

type MentionPolicy = { inbound?: { requireMentionInGuild?: boolean; requireMentionInGroup?: boolean } };

/** Outside direct chats a channel answers only when addressed, unless its config says otherwise. */
export function answers(config: ChannelConfig | null, facts: InboundFacts): boolean {
  if (facts.direct || facts.mentioned) return true;
  const inbound = (config as MentionPolicy | null)?.inbound;
  return (inbound?.requireMentionInGuild ?? inbound?.requireMentionInGroup) === false;
}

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
  channel ? { channelId: channel.id, config: channel.config } : null;

export async function admissionForOutbound(cmd: PlannedGatewayOutboundCommand): Promise<Admission | null> {
  return admissionOf((await channelsOf(cmd.connectionId)).find((channel) => channel.id === cmd.channelId));
}

export function forgetListener(connectionId: string) {
  channelsCache.delete(connectionId);
}

export function createListenerContext(id: string, credentials: Record<string, unknown>): ListenerContext {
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
    emit: publishInboundEvent,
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
