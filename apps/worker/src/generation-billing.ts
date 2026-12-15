import { billingOperations, parsePricingSnapshot, spaceWalletBillingOperations } from "@cohub/billing";
import { createGenerationReserveHolds, parseGenerationReserveHold, refundGenerationQuota } from "@cohub/core/generation-billing";
import type { TaskPayload } from "@cohub/protocol/task";
import { createLogger } from "@cohub/infra/logging";
import { redisBestEffortCommandClient } from "./redis.js";
import { trialCredit } from "./space-wallet-billing.js";

const logger = createLogger({ serviceName: "cohub-worker" });

export const generationReserveHolds = createGenerationReserveHolds({
  redis: redisBestEffortCommandClient,
  billing: billingOperations,
  walletBilling: spaceWalletBillingOperations,
  trialCredit,
  info: (message, context) => logger.info(message, context),
  warn: (message, context) => logger.warn(message, context),
});

export async function releaseSuspendedGeneration(taskRunId: string, payload: TaskPayload) {
  const hold = parseGenerationReserveHold(payload.data?.reserveHold);
  const quota = payload.data?.pricing ? parsePricingSnapshot(payload.data.pricing).quota : null;
  await Promise.all([
    hold && generationReserveHolds.release(taskRunId, hold.payer, "turn_cancelled"),
    payload.userId && refundGenerationQuota({ billing: billingOperations, taskRunId, userId: payload.userId, quota,
      error: (message, details) => logger.error(message, details) }),
  ]);
}
