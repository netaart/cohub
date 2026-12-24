import { randomUUID } from "node:crypto";
import { getRealtimeUserRoom, type ConnectionsChangedEvent } from "@cohub/protocol/realtime";
import type { Connections } from "./service.js";

export async function connectionsChangedEvent(connections: Connections, userId: string): Promise<ConnectionsChangedEvent> {
  return {
    id: randomUUID(),
    timestamp: Date.now(),
    domain: "connections",
    type: "connections.changed",
    rooms: [getRealtimeUserRoom(userId)],
    payload: { connections: await connections.list(userId) },
  };
}
