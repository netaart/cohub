import { billingOperations, spaceWalletBillingOperations } from "@cohub/billing";
import { createGenerationReserveHolds } from "@cohub/core/generation-billing";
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
