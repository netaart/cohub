import { billingOperations, COHUB_BILLING_TOKEN_TYPES, COHUB_BILLING_USAGE_TYPES, normalizePositiveUsd } from "@cohub/billing";
import { pinMessageBillingPayer, readMessageBillingPayers, type SpaceUsagePayer } from "@cohub/core/space-wallet";
import { llmMessageUsageRecords, readImageToTextCalls, resolveUsageActorUserId, type MessageUsageCharge } from "@cohub/core/sessions";
import { recordModelUsage } from "@cohub/core/model-usage";
import { sessionMessages, sessionTurns, spaceSessions } from "@cohub/db";
import { normalizeUsageAttribution, type UsageAttribution } from "@cohub/protocol/model-usage";
import {
  isLlmUsageMessage,
  SESSION_MESSAGE_POSTPROCESS_JOB,
  type SessionMessagePostprocessJobData,
  type Usage,
} from "@cohub/protocol";
import { readUsageCredential } from "@cohub/protocol/runtime";
import type { Job } from "bullmq";
import { and, eq, isNull, sql } from "drizzle-orm";
import { createLogger } from "@cohub/infra/logging";
import { db } from "../../../db.js";
import { registerSystemJob } from "../../registry.js";
import { spaceWalletBilling } from "../../../space-wallet-billing.js";
import { usagePricing } from "../../../usage-pricing.js";
import { priceUsage, type FrozenPricing } from "@cohub/core/usage-pricing";
import { redisCommandClient } from "../../../redis.js";
import { stopTurnsOnBillingBlock } from "./billing-stop.js";
import { markTurnPaidBySpaceWallet } from "../../../space-wallet-turn.js";

const logger = createLogger({ serviceName: "cohub-worker" });

const normalizeUsage = (value: unknown): Usage | null =>
  value && typeof value === "object" ? (value as Usage) : null;

type LlmCharge = { officialUsd: number; operationId: string; provider: string; model: string };

/** The LLM calls of a message that cost money: the message itself and its succeeded image-to-text calls. */
const billableLlmCharges = (message: typeof sessionMessages.$inferSelect, usage: Usage | null): LlmCharge[] => {
  const charges: LlmCharge[] = [];
  if (readUsageCredential(message.meta) === "platform" && !message.errorMessage && message.stopReason !== "error" && message.stopReason !== "aborted") {
    charges.push({ officialUsd: normalizePositiveUsd(usage?.cost?.total), operationId: `llm:${message.id}`, provider: message.provider ?? "unknown", model: message.model ?? "unknown" });
  }
  for (const call of readImageToTextCalls(message.meta)) {
    if (call.status !== "succeeded" || call.credential !== "platform") continue;
    charges.push({ officialUsd: normalizePositiveUsd(call.usage?.cost?.total), operationId: `llm:image-to-text:${message.id}:${call.sourceKey}`, provider: call.provider, model: call.model });
  }
  return charges.filter((charge) => charge.officialUsd > 0);
};

const llmSubject = (charge: LlmCharge, at: Date) => ({
  usageType: COHUB_BILLING_USAGE_TYPES.generationLlm,
  model: charge.model,
  provider: charge.provider,
  // Time windows are checked at the message's own time, so late processing keeps a campaign it ran in.
  at,
});

const recordBilling = async (input: {
  spaceId: string | undefined;
  userId: string;
  sourceId: string;
  at: Date;
  charges: LlmCharge[];
  price: FrozenPricing;
  payers: Record<string, SpaceUsagePayer>;
  attribution: UsageAttribution | null;
}) => {
  const results = await Promise.all(input.charges.map(async (charge) => {
    const result = await spaceWalletBilling.recordUsage({
      attribution: input.attribution,
      spaceId: input.spaceId,
      userId: input.userId,
      payer: input.payers[charge.operationId] ?? null,
      pinPayer: (payer) => pinMessageBillingPayer(db, input.sourceId, charge.operationId, payer),
      ...priceUsage(await input.price(llmSubject(charge, input.at)), charge.officialUsd, `LLM usage ${charge.provider}/${charge.model}`),
      tokenType: COHUB_BILLING_TOKEN_TYPES.usdMicroCent,
      usageType: COHUB_BILLING_USAGE_TYPES.generationLlm,
      sourceId: input.sourceId,
      operationId: charge.operationId,
    });
    return { operationId: charge.operationId, result };
  }));
  const charged = new Map<string, MessageUsageCharge>();
  for (const { operationId, result } of results) {
    if (result.status === "recorded" || result.status === "overage") charged.set(operationId, { payer: result.payer, amountUsd: result.amountUsd });
  }
  return {
    charged,
    depleted: results.some(({ result }) => result.depleted),
    walletPaid: results.some(({ result }) => result.payer === "space_wallet" && (result.status === "recorded" || result.status === "overage")),
  };
};

const aggregateUsage = async (message: typeof sessionMessages.$inferSelect, context: Parameters<typeof llmMessageUsageRecords>[1]) => {
  if (message.usageAggregatedAt) return;
  const records = llmMessageUsageRecords(message, context);
  await db.transaction(async (tx) => {
    const [claimed] = await tx
      .update(sessionMessages)
      .set({ usageAggregatedAt: new Date() })
      .where(and(eq(sessionMessages.id, message.id), isNull(sessionMessages.usageAggregatedAt)))
      .returning({ id: sessionMessages.id });
    if (!claimed) return;
    await recordModelUsage(tx, records);
  });
};

registerSystemJob(SESSION_MESSAGE_POSTPROCESS_JOB, async (job: Job) => {
  const { sessionId, messageId } = job.data as SessionMessagePostprocessJobData;
  const [context] = await db
    .select({ message: sessionMessages, spaceId: spaceSessions.spaceId, attribution: sql<unknown>`${sessionTurns.meta}->'attribution'` })
    .from(sessionMessages)
    .innerJoin(spaceSessions, eq(spaceSessions.id, sessionMessages.sessionId))
    .leftJoin(sessionTurns, eq(sessionTurns.id, sessionMessages.turnId))
    .where(and(eq(sessionMessages.id, messageId), eq(sessionMessages.sessionId, sessionId)))
    .limit(1);
  if (!context) throw new Error(`Session message not found: ${messageId}`);
  const { message, spaceId } = context;
  const attribution = normalizeUsageAttribution(context.attribution);
  if (!isLlmUsageMessage(message)) return { ok: true, skipped: "non_llm_usage" };

  const usage = normalizeUsage(message.usage);
  const userId = await resolveUsageActorUserId(db, message);

  // Idempotent external effects first; non-idempotent hourly aggregation must remain last.
  const meta = (message.meta ?? {}) as Record<string, unknown>;
  // Legacy claims have an unknown debit outcome, so they are never billed again.
  const legacyClaim = Object.hasOwn(meta, "walletBillingAttempted");
  const walletEligible = meta.walletBillingEligible === true;
  const mayBill = !message.usageAggregatedAt && !legacyClaim && billingOperations.status.configured;
  const charges = mayBill && userId ? billableLlmCharges(message, usage) : [];
  const at = message.createdAt ?? new Date();
  const price = userId && charges.length > 0
    ? await usagePricing.freeze(userId, charges.map((charge) => llmSubject(charge, at)))
    : null;
  const billed = price !== null && userId !== null ? await recordBilling({
    spaceId: walletEligible ? spaceId : undefined,
    userId,
    sourceId: message.id,
    at,
    charges,
    price,
    payers: readMessageBillingPayers(meta),
    attribution,
  }) : null;
  if (billed?.depleted && userId && message.turnId) {
    await stopTurnsOnBillingBlock({ db, redis: redisCommandClient, gate: spaceWalletBilling.gate }, {
      spaceId,
      sessionId,
      turnId: message.turnId,
      userId,
      provider: message.provider,
      model: message.model,
    }).then((turnIds) => {
      if (turnIds.length) logger.info("[Billing] stopping Agent Turns on insufficient balance", { spaceId, sessionId, turnIds });
    }).catch((error: unknown) => logger.warn("[Billing] failed to stop Agent Turns on insufficient balance", { spaceId, sessionId, turnId: message.turnId, error }));
  }
  if (billed?.walletPaid && message.turnId) {
    await markTurnPaidBySpaceWallet(spaceId, message.turnId)
      .catch((error: unknown) => logger.warn("[Billing] failed to flag a Space wallet Turn", { spaceId, sessionId, turnId: message.turnId, error }));
  }
  await aggregateUsage(message, { spaceId, userId, attribution, charges: billed?.charged });

  return { ok: true };
});
