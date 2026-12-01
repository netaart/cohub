import { randomUUID } from "node:crypto";
import { getRealtimeUserRoom, type ByokProvidersChangedEvent } from "@cohub/protocol/realtime";
import { listByokProviders, type ByokDb } from "./store.js";

/** Send each user their current provider lists. */
export async function publishByokProvidersChanged(
  db: ByokDb,
  userIds: Iterable<string>,
  publish: (event: ByokProvidersChangedEvent) => Promise<unknown>,
): Promise<void> {
  await Promise.all([...new Set(userIds)].map(async (userId) => publish({
    id: randomUUID(),
    timestamp: Date.now(),
    domain: "byok",
    type: "byok.providers.changed",
    rooms: [getRealtimeUserRoom(userId)],
    payload: await listByokProviders(db, userId),
  })));
}
