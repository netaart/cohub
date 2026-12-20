import {
  billingOperations,
  COHUB_BILLING_TOKEN_TYPES,
  type CohubBillingUsageType,
} from "@cohub/billing";
import type { Job } from "bullmq";
import { GENERATION_BILLING_RETRY_TASK_TYPE, type GenerationUsageBilling } from "@cohub/protocol/generation";
import type { TaskPayload } from "@cohub/protocol/task";
import { parseGenerationBillingRetryData } from "./generation-billing-retry-data.js";
import { registerTask } from "./registry.js";
import { recordGenerationTaskBilling, updateGenerationTurnBilling } from "./generation-session.js";
import { spaceWalletBilling } from "../space-wallet-billing.js";
import { chargedBy } from "@cohub/core/model-usage";
import { spaceWalletCustomerId } from "@cohub/core/space-wallet";
import { taskRuns } from "@cohub/db";
import { eq } from "drizzle-orm";
import { db } from "../db.js";
import { generationReserveHolds } from "../generation-billing.js";
import { recordGenerationCharge } from "../generation-usage-stats.js";
import { markTurnPaidBySpaceWallet } from "../space-wallet-turn.js";

/**
 * Personal billing retries retain the original idempotency key. With Space
 * wallets enabled, the shared router skips retries rather than choosing a new payer,
 * unless a reserve hold pinned the payer.
 */
registerTask(GENERATION_BILLING_RETRY_TASK_TYPE, async (job: Job) => {
  const payload = job.data as TaskPayload;
  const data = parseGenerationBillingRetryData(payload.data);
  const amountUsd = data.amountUsd;
  if (amountUsd <= 0) {
    return { status: "skipped", reason: "zero_amount", taskRunId: data.taskRunId };
  }
  if (!billingOperations.status.configured) {
    return { status: "skipped", reason: "billing_not_configured", taskRunId: data.taskRunId };
  }
  if (data.payer) {
    // A held generation that failed after its first charge attempt must not be charged; its hold is already released.
    const [task] = await db.select({ status: taskRuns.status }).from(taskRuns).where(eq(taskRuns.id, data.taskRunId)).limit(1);
    if (task?.status === "failed") {
      console.info("[GenerationReserve] skipped the billing retry of a failed task", { taskRunId: data.taskRunId, payerType: data.payer });
      return { status: "skipped", reason: "task_failed", taskRunId: data.taskRunId };
    }
    if (task?.status !== "completed") throw new Error("Generation result is not persisted yet");
  }

  const result = await spaceWalletBilling.recordUsage({
    attribution: data.modelUsage?.attribution ?? null,
    spaceId: payload.spaceId,
    retryOnly: true,
    payer: data.payer,
    userId: data.userId,
    amountUsd,
    tokenType: COHUB_BILLING_TOKEN_TYPES.usdMicroCent,
    usageType: data.usageType as CohubBillingUsageType,
    sourceId: data.taskRunId,
    operationId: `generation:${data.taskRunId}`,
    reason: data.reason ?? `Generation ${data.model}`,
  });

  if (result.status === "overage") {
    console.warn("[Billing] generation usage retry recorded as overage", {
      userId: data.userId,
      taskRunId: data.taskRunId,
      officialCostUsd: data.officialCostUsd,
      amountUsd,
      discountMultiplier: data.modelDiscount.multiplier,
      model: data.model,
      usageType: data.usageType,
      adapterType: data.adapterType ?? null,
    });
  }

  const billing = {
    status: result.status === "overage"
      ? "overage"
      : result.status === "disabled" || result.status === "skipped"
        ? "skipped"
        : "recorded",
    officialCostUsd: data.officialCostUsd,
    amountUsd,
    discountMultiplier: data.modelDiscount.multiplier,
    usageType: data.usageType,
    ...(data.quota ? { quota: data.quota } : {}),
    ...(result.status === "disabled"
      ? { reason: "billing_disabled" }
      : result.status === "skipped"
        ? { reason: "record_failed" }
        : {}),
  } satisfies GenerationUsageBilling;
  await (data.payer ? recordGenerationTaskBilling : updateGenerationTurnBilling)(data.taskRunId, billing);
  const paid = chargedBy(result);
  if (payload.spaceId && paid) {
    await recordGenerationCharge(data.taskRunId, {
      userId: data.userId,
      spaceId: payload.spaceId,
      sessionId: payload.sessionId,
      operation: data.modelUsage?.operation ?? "generation",
      modelCategory: data.modelUsage?.modelCategory ?? "uncategorized",
      provider: data.adapterType ?? null,
      model: data.model,
      attribution: data.modelUsage?.attribution ?? null,
      charged: paid,
    });
  }
  if (result.payer === "space_wallet" && payload.spaceId && payload.turnId && billing.status !== "skipped") {
    await markTurnPaidBySpaceWallet(payload.spaceId, payload.turnId).catch((error) => console.warn("[Billing] failed to flag a Space wallet Turn", { taskRunId: data.taskRunId, error }));
  }
  const holdPayerId = data.payer === "space_wallet" ? payload.spaceId && spaceWalletCustomerId(payload.spaceId) : data.userId;
  if (data.payer && holdPayerId && billing.status !== "skipped") {
    await generationReserveHolds.release(data.taskRunId, { type: data.payer, id: holdPayerId }, "retry_charged");
  }
  return { ...billing, taskRunId: data.taskRunId };
});
