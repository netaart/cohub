import { billingOperations, spaceWalletBillingOperations } from "@cohub/billing";
import { createSpaceWalletBilling, createSpaceWalletTransfers, createTrialCreditGuard, spaceWalletCustomerId, walletCreditsUsable } from "@cohub/core/space-wallet";
import { isFreeLlmUsage } from "@cohub/core/usage-pricing";
import { COHUB_SYSTEM_QUEUE, createBullmqQueue, defaultJobRetention } from "@cohub/infra/bullmq";
import { createLogger } from "@cohub/infra/logging";
import { injectTrace } from "@cohub/infra/tracing/propagator";
import { CONTRIBUTION_SYNC_JOB, SPACE_WALLET_TRANSFER_RECOVER_ATTEMPTS, SPACE_WALLET_TRANSFER_RECOVER_JOB, SPACE_WALLET_UPDATED_EVENT, type SpaceWalletTransferRecoverJobData } from "@cohub/protocol";
import { randomUUID } from "node:crypto";
import { config } from "./config.js";
import { db } from "./db/index.js";
import { redisCommandClient } from "./redis.js";
import { dispatchSpaceDomainEvent } from "./space-events.js";
import { usagePricing } from "./usage-pricing.js";

const logger = createLogger({ serviceName: "cohub-api" });
const warn = (message: string, context: Record<string, unknown>) => logger.warn(message, context);

export const trialCredit = createTrialCreditGuard({
  db,
  billing: billingOperations,
  cache: redisCommandClient,
  info: (message, context) => logger.info(message, context),
  warn,
});

export const spaceWalletBilling = createSpaceWalletBilling({
  billing: billingOperations,
  walletBilling: spaceWalletBillingOperations,
  trialCredit,
  warn,
  isFreeUsage: isFreeLlmUsage(usagePricing),
});

const recoveryQueue = createBullmqQueue<SpaceWalletTransferRecoverJobData | { stream: "wallet" | "gifts" }>(COHUB_SYSTEM_QUEUE, {
  redisUrl: config.bullmqRedisUrl,
  telemetryServiceName: "cohub-api-space-wallet",
});

export function requestContributionSync(stream: "wallet" | "gifts") {
  void recoveryQueue.add(CONTRIBUTION_SYNC_JOB, { stream }, {
    delay: 500, deduplication: { id: `contributions-${stream}`, ttl: 2_000 }, ...defaultJobRetention,
  }).catch((error) => logger.warn("Contribution sync deferred", { stream, error }));
}

export async function dispatchSpaceWalletUpdated(spaceId: string) {
  requestContributionSync("wallet");
  spaceWalletBilling.invalidate(spaceId);
  await dispatchSpaceDomainEvent({
    id: randomUUID(),
    timestamp: Date.now(),
    domain: "space",
    type: SPACE_WALLET_UPDATED_EVENT,
    spaceId,
    sessionId: null,
    payload: { spaceId },
  }, { skipHooks: true }).catch((error) => logger.warn("Space wallet event failed", { spaceId, error }));
}

export const spaceWalletTransfers = createSpaceWalletTransfers({
  billing: billingOperations,
  walletBilling: spaceWalletBillingOperations,
  redis: redisCommandClient,
  walletUsable: async (spaceId) => walletCreditsUsable(await spaceWalletBillingOperations.getCreditStatus({ userId: spaceWalletCustomerId(spaceId), createCustomer: false })),
  onSettled: dispatchSpaceWalletUpdated,
  scheduleRecovery: (transfer) => recoveryQueue.add(SPACE_WALLET_TRANSFER_RECOVER_JOB, { ...transfer, trace: injectTrace() }, {
    delay: 60_000,
    attempts: SPACE_WALLET_TRANSFER_RECOVER_ATTEMPTS,
    backoff: { type: "exponential", delay: 30_000 },
    ...defaultJobRetention,
  }),
  warn,
});
