import type { ChannelConnectorId } from "../connections.js";
import type { ChannelConfig, ChannelHealth, ChannelHealthReasonCode, ChannelRuntimeState } from "./types.js";

/** Redis state the API writes and gateway nodes follow to listen on connections. */
export const GATEWAY_NODES_KEY = "gateway:nodes";
export const GATEWAY_LISTENER_ROUTING_KEY = "gateway:listener_routing";
export const gatewayNodeListenersKey = (nodeId: string) => `gateway:node:${nodeId}:listeners`;
export const gatewayListenerChannelsKey = (connectionId: string) => `gateway:listener:${connectionId}:channels`;
export const gatewayListenerHealthKey = (connectionId: string) => `gateway:listener:${connectionId}:health`;
export const gatewayListenerHealthLogKey = (connectionId: string) => `gateway:listener:${connectionId}:health:log`;
export const gatewayListenerChatsKey = (connectionId: string) => `gateway:listener:${connectionId}:chats`;
export const gatewayListenerChatInfoKey = (connectionId: string) => `gateway:listener:${connectionId}:chats:info`;
export const GATEWAY_LISTENER_CHATS_MAX = 50;
export const gatewayListenerReceivedKey = (connectionId: string) => `gateway:listener:${connectionId}:received`;
export const getGatewayNodeOutboundStreamKey = (nodeId: string) => `stream:gateway:node:${nodeId}:outbound`;
export const GATEWAY_WEBHOOK_PREFIX = "stream:gateway:node:";
export const GATEWAY_WEBHOOK_SUFFIX = ":webhooks";
export const gatewayNodeWebhooksKey = (nodeId: string) => `${GATEWAY_WEBHOOK_PREFIX}${nodeId}${GATEWAY_WEBHOOK_SUFFIX}`;

export type GatewayWebhookEntry = { connectionId: string; rev: number; payload: unknown; receivedAt: number };

export type GatewayListenerChatInfo = { name?: string; direct?: boolean };

/** A node restarts a listener whose `rev` changed: the connection was signed in again. */
export type GatewayListenerTask = {
  connector: ChannelConnectorId;
  rev: number;
  userId: string;
  channels?: string;
};

/** A Space channel as the listener routes to it. `scope` lists the chats it covers; null covers the rest. */
export type GatewayListenerChannel = {
  id: string;
  spaceId: string;
  scope: string[] | null;
  config: ChannelConfig | null;
};

/** The channel that owns a message: the one whose scope names its thread, chat or server, else the unscoped one. */
export function routeListenerChannel<T extends Pick<GatewayListenerChannel, "scope">>(channels: readonly T[], scope: readonly string[]): T | null {
  for (const id of scope) {
    const claimed = channels.find((channel) => channel.scope?.includes(id));
    if (claimed) return claimed;
  }
  return channels.find((channel) => channel.scope === null) ?? null;
}

export function parseListenerHealth(raw: Record<string, string> | null | undefined): ChannelHealth | null {
  if (!raw || Object.keys(raw).length === 0) return null;
  let meta: Record<string, string> | null = null;
  if (raw.meta) {
    try {
      const parsed = JSON.parse(raw.meta) as unknown;
      if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
        meta = Object.fromEntries(
          Object.entries(parsed as Record<string, unknown>)
            .filter(([, value]) => value != null && String(value).trim())
            .map(([key, value]) => [key, String(value)]),
        );
      }
    } catch {
      meta = null;
    }
  }
  return {
    state: (raw.state as ChannelRuntimeState | undefined) ?? "connecting",
    reasonCode: (raw.reasonCode as ChannelHealthReasonCode | undefined) || null,
    message: raw.message?.trim() || null,
    detail: raw.detail?.trim() || null,
    lastReadyAt: raw.lastReadyAt?.trim() || null,
    lastErrorAt: raw.lastErrorAt?.trim() || null,
    lastInboundAt: raw.lastInboundAt?.trim() || null,
    lastOutboundAt: raw.lastOutboundAt?.trim() || null,
    nodeId: raw.nodeId?.trim() || null,
    updatedAt: raw.updatedAt?.trim() || new Date(0).toISOString(),
    meta,
  };
}

type HealthPipeline = { hgetall(key: string): unknown; exec(): Promise<Array<[Error | null, unknown]> | null> };

export async function readListenerHealth(redis: { pipeline(): HealthPipeline }, connectionIds: string[]): Promise<Map<string, ChannelHealth | null>> {
  const ids = [...new Set(connectionIds.filter((id) => id.trim()))];
  const result = new Map<string, ChannelHealth | null>();
  if (ids.length === 0) return result;
  const pipeline = redis.pipeline();
  for (const id of ids) pipeline.hgetall(gatewayListenerHealthKey(id));
  const rows = await pipeline.exec();
  ids.forEach((id, index) => {
    const entry = rows?.[index];
    result.set(id, parseListenerHealth(entry && entry[0] == null ? entry[1] as Record<string, string> : null));
  });
  return result;
}
