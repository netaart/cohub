import { recordModelUsage, type ModelUsageRecord } from "@cohub/core/model-usage";
import { createLogger } from "@cohub/infra/logging";
import { db } from "./db/index.js";

const logger = createLogger({ serviceName: "cohub-api" });

export function recordRequestModelUsage(records: ModelUsageRecord[]): void {
  void recordModelUsage(db, records).catch((error: unknown) => {
    logger.warn("[UsageStats] failed to record model usage", { operation: records[0]?.operation, error });
  });
}
