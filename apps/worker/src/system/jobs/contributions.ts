import { randomUUID } from "node:crypto";
import { billingOperations, spaceWalletBillingOperations } from "@cohub/billing";
import { saveContributions, syncGifts, syncWallet, type Contribution } from "@cohub/core/contributions";
import { CONTRIBUTION_SYNC_JOB, CONTRIBUTIONS_UPDATED_EVENT, SPACE_WALLET_UPDATED_EVENT } from "@cohub/protocol";
import { getRealtimeUserRoom, REALTIME_OUTBOUND_CHANNEL } from "@cohub/protocol/realtime";
import type { Job } from "bullmq";
import { db } from "../../db.js";
import { redisCommandClient as redis } from "../../redis.js";
import { registerSystemJob } from "../registry.js";

registerSystemJob(CONTRIBUTION_SYNC_JOB, async (job: Job<{ stream: "gifts" | "wallet" }>) => {
  const { stream } = job.data;
  const wallet = stream === "wallet";
  if (!(wallet ? spaceWalletBillingOperations : billingOperations).status.configured) return;
  const key = "contributions:v1:through";
  const now = Date.now();
  const checkpoint = await redis.zscore(key, stream);
  const through = Number(checkpoint) || now - 3_600_000;
  if (!checkpoint) await redis.zadd(key, "NX", through, stream);
  const window = { from: new Date(through - 10_000).toISOString(), to: new Date(now).toISOString() };
  const users = new Set<string>();
  const spaces = new Set<string>();
  const write = async (rows: Contribution[]) => {
    for (const { sender, user, space } of await saveContributions(db, rows)) {
      users.add(sender);
      if (user) users.add(user);
      if (space) spaces.add(space);
    }
  };
  const publish = (event: object) => redis.publish(REALTIME_OUTBOUND_CHANNEL, JSON.stringify({
    id: randomUUID(), timestamp: Date.now(), sessionId: null, ...event,
  }));
  try {
    const skipped = wallet
      ? await syncWallet(spaceWalletBillingOperations, window, write)
      : await syncGifts(billingOperations, window, write);
    await redis.zadd(key, "GT", now, stream);
    return { users: users.size, spaces: spaces.size, skipped };
  } finally {
    await Promise.allSettled([
      ...Array.from(users, (id) => publish({ domain: "ui", type: CONTRIBUTIONS_UPDATED_EVENT, rooms: [getRealtimeUserRoom(id)], payload: { stream } })),
      ...Array.from(spaces, (spaceId) => publish({ domain: "space", type: SPACE_WALLET_UPDATED_EVENT, spaceId, payload: { spaceId } })),
    ]);
  }
});
