import { billingOperations } from "@cohub/billing";
import { createGifts, giftNotices, type GiftEvent, type GiftRecord } from "@cohub/core/gifts";
import { COHUB_SYSTEM_QUEUE, createBullmqQueue, defaultJobRetention } from "@cohub/infra/bullmq";
import { createLogger } from "@cohub/infra/logging";
import { injectTrace } from "@cohub/infra/tracing/propagator";
import {
  GIFT_RECOVER_ATTEMPTS,
  GIFT_RECOVER_JOB,
  giftClaimPath,
  NOTIFICATION_SEND_JOB,
  type Gift,
  type GiftRecoverJobData,
  type GiftUser,
  type NotificationSendJobData,
} from "@cohub/protocol";
import { config } from "./config.js";
import { decryptSecret, encryptSecret } from "./crypto.js";
import { redisCommandClient } from "./redis.js";
import { requestContributionSync, trialCredit } from "./space-wallet-billing.js";
import { fallbackPublicUserProfile, getProfilesByUuids } from "./user-profiles.js";

const logger = createLogger({ serviceName: "cohub-api" });

const systemQueue = createBullmqQueue<GiftRecoverJobData | NotificationSendJobData>(COHUB_SYSTEM_QUEUE, {
  redisUrl: config.bullmqRedisUrl,
  telemetryServiceName: "cohub-api-gifts",
});

async function onGiftEvent(event: GiftEvent) {
  if (event.type === "redeemed") {
    requestContributionSync("gifts");
    await trialCredit.forget(event.recipientId);
  }
  const items = giftNotices(event);
  if (items.length) {
    await systemQueue.add(NOTIFICATION_SEND_JOB, { items }, { attempts: 3, backoff: { type: "exponential", delay: 5_000 }, ...defaultJobRetention });
  }
}

export const gifts = createGifts({
  billing: billingOperations,
  redis: redisCommandClient,
  seal: encryptSecret,
  unseal: decryptSecret,
  scheduleRecovery: (job) => systemQueue.add(GIFT_RECOVER_JOB, { ...job, trace: injectTrace() }, {
    delay: 60_000,
    attempts: GIFT_RECOVER_ATTEMPTS,
    backoff: { type: "exponential", delay: 30_000 },
    ...defaultJobRetention,
  }),
  onEvent: onGiftEvent,
  warn: (message, context) => logger.warn(message, context),
});

const giftUrl = (record: GiftRecord) =>
  record.code && config.webOrigin ? new URL(giftClaimPath(record.id, record.code), config.webOrigin).toString() : null;

/** The claim link is a bearer secret: only the sender sees it, and only from a direct user session. */
export async function presentGifts(records: GiftRecord[], viewerId: string | null, options: { links?: boolean } = {}): Promise<Gift[]> {
  const ids = new Set<string>();
  for (const record of records) {
    ids.add(record.issuerId);
    const recipient = record.recipientId ?? record.claimantId;
    if (recipient) ids.add(recipient);
  }
  const profiles = await getProfilesByUuids([...ids]);
  const user = (id: string | null): GiftUser | null => {
    if (!id) return null;
    const profile = profiles.get(id) ?? fallbackPublicUserProfile(id);
    return { userId: id, username: profile.username, displayName: profile.displayName, avatarUrl: profile.avatarUrl };
  };
  return records.map((record) => {
    const recipientId = record.recipientId ?? (record.state === "claimed" ? record.claimantId : null);
    const viewer = viewerId === record.issuerId ? "sender" : viewerId && viewerId === recipientId ? "recipient" : null;
    return {
      id: record.id,
      amountUsd: record.amountUsd,
      message: record.message,
      state: record.state,
      kind: record.recipientId ? "direct" : "link",
      sender: user(record.issuerId),
      recipient: viewer ? user(recipientId) : null,
      createdAt: record.createdAt,
      claimedAt: record.claimedAt,
      url: options.links && viewer === "sender" && record.state === "available" ? giftUrl(record) : null,
      viewer,
    };
  });
}
