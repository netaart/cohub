import {
  gatewayListenerChatInfoKey,
  gatewayListenerReceivedKey,
  gatewayListenerChatsKey,
  gatewayListenerHealthKey as healthKey,
  gatewayListenerHealthLogKey,
  readListenerHealth,
  type ChannelHealth,
} from "@cohub/protocol/gateway";
import { redisCommandClient } from "./redis.js";

/** When a channel is bound but has never reported health, surface connecting. */
export function fallbackBoundChannelHealth(): ChannelHealth {
  return {
    state: "connecting",
    reasonCode: null,
    message: null,
    detail: null,
    lastReadyAt: null,
    lastErrorAt: null,
    lastInboundAt: null,
    lastOutboundAt: null,
    nodeId: null,
    updatedAt: new Date(0).toISOString(),
    meta: null,
  };
}

/** Health of the listeners on these connections, as their gateway nodes report it. */
export const getChannelHealthMap = (connectionIds: string[]) => readListenerHealth(redisCommandClient, connectionIds);

export async function clearChannelHealth(connectionId: string) {
  if (!connectionId.trim()) return;
  await redisCommandClient.del(healthKey(connectionId)).catch(() => undefined);
}

export async function forgetConnectionListening(connectionId: string) {
  await redisCommandClient.del(healthKey(connectionId), gatewayListenerHealthLogKey(connectionId), gatewayListenerChatsKey(connectionId), gatewayListenerChatInfoKey(connectionId), gatewayListenerReceivedKey(connectionId))
    .catch(() => undefined);
}
