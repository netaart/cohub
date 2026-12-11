import type { ChannelConnectorId } from "../connections.js";
import type { ChannelConfig } from "./types.js";

/** Redis state the API writes and gateway nodes follow to listen on connections. */
export const GATEWAY_NODES_KEY = "gateway:nodes";
export const GATEWAY_LISTENER_ROUTING_KEY = "gateway:listener_routing";
export const gatewayNodeListenersKey = (nodeId: string) => `gateway:node:${nodeId}:listeners`;
export const gatewayListenerChannelsKey = (connectionId: string) => `gateway:listener:${connectionId}:channels`;
export const gatewayListenerHealthKey = (connectionId: string) => `gateway:listener:${connectionId}:health`;

/** A node restarts a listener whose `rev` changed: the connection was signed in again. */
export type GatewayListenerTask = {
  connector: ChannelConnectorId;
  rev: number;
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
