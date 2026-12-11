import { randomUUID } from "node:crypto";
import { userConnections } from "@cohub/db";
import { createLogger } from "@cohub/infra/logging";
import { getRealtimeSpaceRoom } from "@cohub/protocol/realtime";
import { inArray } from "drizzle-orm";
import { dispatchRealtimeEvent } from "./channels.js";
import { publishConnectionsChanged } from "./connections.js";
import { db } from "./db/index.js";

const logger = createLogger({ serviceName: "cohub-api" });

export function announceChannels(spaceIds: string[], connectionIds: string[]) {
  void (async () => {
    await Promise.all([...new Set(spaceIds)].map((spaceId) => dispatchRealtimeEvent({
      id: randomUUID(),
      timestamp: Date.now(),
      domain: "space",
      type: "space.channels.changed",
      spaceId,
      rooms: [getRealtimeSpaceRoom(spaceId)],
      payload: {},
    })));
    const ids = [...new Set(connectionIds)];
    if (ids.length === 0) return;
    const owners = await db.selectDistinct({ userId: userConnections.userId }).from(userConnections).where(inArray(userConnections.id, ids));
    await Promise.all(owners.map((owner) => publishConnectionsChanged(owner.userId)));
  })().catch((error) => logger.warn("[SpaceChannels] failed to announce a change", { spaceIds, connectionIds, error }));
}
