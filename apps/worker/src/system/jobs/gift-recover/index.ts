import { billingOperations } from "@cohub/billing";
import { createGifts, giftNotices } from "@cohub/core/gifts";
import { createLogger } from "@cohub/infra/logging";
import { GIFT_COMPLETE_ATTEMPTS, GIFT_RECOVER_JOB, type GiftRecoverJobData } from "@cohub/protocol";
import type { Job } from "bullmq";
import { decryptSecret } from "../../../crypto.js";
import { redisCommandClient } from "../../../redis.js";
import { trialCredit } from "../../../space-wallet-billing.js";
import { registerSystemJob } from "../../registry.js";
import { notifier } from "../notifications/index.js";

const logger = createLogger({ serviceName: "cohub-worker" });

const gifts = createGifts({
  billing: billingOperations,
  redis: redisCommandClient,
  seal: () => {
    throw new Error("Gift recovery never creates codes");
  },
  unseal: decryptSecret,
  scheduleRecovery: async () => undefined,
  onEvent: async (event) => {
    if (event.type === "redeemed") await trialCredit.forget(event.recipientId);
    await notifier.notify(giftNotices(event));
  },
  warn: (message, context) => logger.warn(message, context),
});

registerSystemJob(GIFT_RECOVER_JOB, async (job: Job<GiftRecoverJobData>) => {
  const { trace: _trace, ...gift } = job.data;
  try {
    const result = await gifts.recover(gift, job.attemptsMade < GIFT_COMPLETE_ATTEMPTS ? "complete" : "refund");
    if (!result || result.state === "pending") throw new Error("Gift still pending");
    return { giftId: gift.codeId, state: result.state };
  } catch (error) {
    if (job.attemptsMade + 1 >= (job.opts.attempts ?? 1)) {
      logger.error("Gift unrecovered; manual billing action required", { ...gift, error });
    }
    throw error;
  }
});
