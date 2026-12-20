import { billingOperations, spaceWalletBillingOperations } from "@cohub/billing";
import { readGenerationHeldUsd } from "@cohub/core/generation-billing";
import { createSpaceWalletBilling, createTrialCreditGuard } from "@cohub/core/space-wallet";
import { isFreeLlmUsage } from "@cohub/core/usage-pricing";
import { createLogger } from "@cohub/infra/logging";
import { db } from "./db.js";
import { redisBestEffortCommandClient, redisCommandClient } from "./redis.js";
import { usagePricing } from "./usage-pricing.js";

const logger = createLogger({ serviceName: "cohub-worker" });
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
  readHeldUsd: (payer) => readGenerationHeldUsd(redisBestEffortCommandClient, payer),
  trialCredit,
  warn,
  isFreeUsage: isFreeLlmUsage(usagePricing),
});
