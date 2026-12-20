import {
  applyPricingMultiplier,
  BillingAccessBlockedError,
  billingOperations,
  generationUsageKind,
  isBillingUsageGateUnavailableError,
  isPricingSnapshotFree,
  parsePricingSnapshot,
  quotaUnitsRequested,
  snapshotMultiplier,
  spaceWalletBillingOperations,
  type BillingAccessDecision,
  type PricingQuote,
} from "@cohub/billing";
import {
  consumeGenerationQuota,
  createGenerationReserveHolds,
  GenerationBillingUnavailableError,
  parseGenerationReserveHold,
  refundGenerationQuota,
  type GenerationQuotaUse,
  type GenerationReserveHold,
  type GenerationReserveReleaseReason,
} from "@cohub/core/generation-billing";
import { taskRuns } from "@cohub/db";
import { loadGenerationBillingConfig, resolveGenerationBillingReserve } from "@cohub/infra/config-runtime/generation-billing";
import { createLogger } from "@cohub/infra/logging";
import type { GenerationContentBlock, GenerationPricingSnapshot } from "@cohub/protocol/generation";
import { eq } from "drizzle-orm";
import { config } from "./config.js";
import { db } from "./db/index.js";
import { referenceVideoSeconds } from "./generations/output-references.js";
import { redisBestEffortCommandClient } from "./redis.js";
import { spaceWalletBilling, trialCredit } from "./space-wallet-billing.js";
import { usagePricing } from "./usage-pricing.js";

const logger = createLogger({ serviceName: "cohub-api" });
const ALLOWED: BillingAccessDecision = { status: "allowed", balanceState: "zero", netUsd: 0 };

export { GenerationBillingUnavailableError };

export class GenerationPricingUnavailableError extends Error {
  constructor(options?: ErrorOptions) {
    super("Generation pricing is temporarily unavailable. Please try again later.", options);
    this.name = "GenerationPricingUnavailableError";
  }
}

export const generationReserveHolds = createGenerationReserveHolds({
  redis: redisBestEffortCommandClient,
  billing: billingOperations,
  walletBilling: spaceWalletBillingOperations,
  trialCredit,
  info: (message, context) => logger.info(message, context),
  warn: (message, context) => logger.warn(message, context),
});

export type GenerationAdmission = {
  decision: BillingAccessDecision;
  hold: GenerationReserveHold | null;
  pricing: GenerationPricingSnapshot;
};

export type GenerationReserve = { usd: number; renewable: boolean } | null;

export async function resolveGenerationReserve(
  input: { model: string; userId: string; content: GenerationContentBlock[] },
  parameters?: Record<string, unknown>,
): Promise<GenerationReserve> {
  const rules = await loadGenerationBillingConfig(config.platformConfigRoot, (error) => {
    logger.error("[Billing] invalid generation billing config", { error });
  });
  const renewable = !!rules.reserves.get(input.model.trim())?.usdPerSecond;
  const referenceSeconds = renewable && parameters?.duration === -1
    ? await referenceVideoSeconds(input.userId, input.content)
    : undefined;
  const usd = resolveGenerationBillingReserve(rules, input.model, parameters, referenceSeconds);
  return usd === null ? null : { usd, renewable };
}

type AdmissionInput = {
  reserve: GenerationReserve;
  taskRunId: string;
  userId: string;
  spaceId: string;
  sessionId?: string | null;
  turnId?: string | null;
  appId?: string | null;
  model: string;
  /** The declaration's adapter type, matched by `providers` conditions. */
  provider: string | null;
  usageType: string;
  parameters?: Record<string, unknown>;
};

/**
 * Prices the request, draws any quota, then admits the uncovered remainder: whitelisted models must fit
 * their reserve on top of the payer's live holds, others take the usage gate. Throws
 * GenerationPricingUnavailableError or GenerationBillingUnavailableError (503) or
 * BillingAccessBlockedError (402); a failed admission returns any quota it drew.
 */
export async function admitGeneration(input: AdmissionInput): Promise<GenerationAdmission> {
  const [admission] = await admitGenerations({ ...input, taskRunIds: [input.taskRunId] });
  if (!admission) throw new Error("Generation admission is missing.");
  return admission;
}

export async function admitGenerations(input: Omit<AdmissionInput, "taskRunId"> & { taskRunIds: string[] }): Promise<GenerationAdmission[]> {
  const context = { taskRunIds: input.taskRunIds, userId: input.userId, spaceId: input.spaceId, model: input.model };
  let quote: PricingQuote;
  try {
    quote = await usagePricing.quote({ userId: input.userId, usageType: input.usageType, model: input.model, provider: input.provider, modelDiscounts: true });
  } catch (error) {
    logger.error("[Billing] failed to price generation before enqueue", { ...context, error });
    throw new GenerationPricingUnavailableError({ cause: error });
  }
  const admissions: GenerationAdmission[] = [];
  let gate: Promise<BillingAccessDecision> | undefined;
  const evaluateGate = (admission: AdmissionInput) => (gate ??= evaluateUsageGate(admission));
  try {
    for (const taskRunId of input.taskRunIds) admissions.push(await admitPriced({ ...input, taskRunId }, quote, evaluateGate));
  } catch (error) {
    await Promise.allSettled(admissions.map((admission, index) => releaseGenerationAdmission(
      { taskRunId: input.taskRunIds[index] ?? "", userId: input.userId, admission },
      "batch_rejected",
    )));
    throw error;
  }
  return admissions;
}

export async function quoteGenerationUsd(input: { userId: string; model: string; provider: string | null; usageType: string; count: number; reserve: GenerationReserve }): Promise<number | null> {
  if (!input.reserve) return null;
  const quote = await usagePricing.quote({ userId: input.userId, usageType: input.usageType, model: input.model, provider: input.provider, modelDiscounts: true });
  const pricing: GenerationPricingSnapshot = { resolvedAt: quote.resolvedAt, personal: quote.personal, spaceWallet: quote.spaceWallet, quota: null };
  if (isPricingSnapshotFree(pricing)) return 0;
  return Number((applyPricingMultiplier(input.reserve.usd, snapshotMultiplier(pricing, "personal")) * input.count).toFixed(6));
}

async function admitPriced(input: AdmissionInput, quote: PricingQuote, evaluateGate: (input: AdmissionInput) => Promise<BillingAccessDecision>): Promise<GenerationAdmission> {
  const context = { taskRunId: input.taskRunId, userId: input.userId, spaceId: input.spaceId, model: input.model };
  let quota: GenerationQuotaUse | null = null;
  if (quote.quota && billingOperations.status.configured) {
    try {
      quota = await consumeGenerationQuota({
        billing: billingOperations,
        taskRunId: input.taskRunId,
        userId: input.userId,
        usageType: input.usageType,
        model: input.model,
        quota: quote.quota,
        requested: quotaUnitsRequested(input.parameters, quote.quota.parameter),
        warn: (message, details) => logger.error(message, details),
      });
    } catch (error) {
      logger.error("[Billing] failed to draw generation quota before enqueue", { ...context, tokenType: quote.quota.tokenType, error });
      throw new GenerationPricingUnavailableError({ cause: error });
    }
  }
  const pricing: GenerationPricingSnapshot = { resolvedAt: quote.resolvedAt, personal: quote.personal, spaceWallet: quote.spaceWallet, quota };
  if (pricing.personal.source || pricing.spaceWallet.source || quota) {
    logger.info("[Billing] generation priced", { ...context, personal: pricing.personal, spaceWallet: pricing.spaceWallet, quota });
  }

  try {
    return { ...await admitBalance(input, pricing, evaluateGate), pricing };
  } catch (error) {
    await refundQuota(input.taskRunId, input.userId, quota);
    throw error;
  }
}

async function admitBalance(input: AdmissionInput, pricing: GenerationPricingSnapshot, evaluateGate: (input: AdmissionInput) => Promise<BillingAccessDecision>): Promise<Omit<GenerationAdmission, "pricing">> {
  if (isPricingSnapshotFree(pricing)) return { decision: ALLOWED, hold: null };

  const amountUsd = applyPricingMultiplier(input.reserve?.usd ?? 0, snapshotMultiplier(pricing, "personal"));
  if (input.reserve && amountUsd > 0 && billingOperations.status.configured) {
    try {
      const result = await generationReserveHolds.hold({
        taskRunId: input.taskRunId,
        userId: input.userId,
        spaceId: input.spaceId,
        turnId: input.turnId ?? null,
        appId: input.appId ?? null,
        model: input.model,
        usageType: input.usageType,
        amountUsd,
        renewable: input.reserve.renewable,
        walletAmountUsd: applyPricingMultiplier(input.reserve.usd, snapshotMultiplier(pricing, "space_wallet")),
      });
      if (result.status === "blocked") throw result.error;
      return { decision: ALLOWED, hold: result.hold };
    } catch (error) {
      if (error instanceof BillingAccessBlockedError || error instanceof GenerationBillingUnavailableError) throw error;
      // Redis is down: the hold is only a defense, so admit through the regular gate instead.
      logger.warn("[GenerationReserve] Redis unavailable; admitting through the usage gate", {
        taskRunId: input.taskRunId,
        userId: input.userId,
        model: input.model,
        amountUsd,
        error,
      });
    }
  }

  const decision = await evaluateGate(input);
  if (decision.status === "blocked") throw new BillingAccessBlockedError(decision);
  return { decision, hold: null };
}

async function evaluateUsageGate(input: AdmissionInput): Promise<BillingAccessDecision> {
  try {
    return await spaceWalletBilling.gate.evaluate({
      userId: input.userId,
      usageKind: generationUsageKind(input.usageType),
      source: "generation_task",
      model: input.model,
      spaceId: input.spaceId,
      sessionId: input.sessionId ?? null,
      turnId: input.turnId ?? null,
      appId: input.appId ?? null,
    });
  } catch (error) {
    if (isBillingUsageGateUnavailableError(error)) throw new GenerationBillingUnavailableError(error.message, { cause: error });
    throw error;
  }
}

const refundQuota = (taskRunId: string, userId: string, quota: GenerationQuotaUse | null | undefined) =>
  refundGenerationQuota({ billing: billingOperations, taskRunId, userId, quota, error: (message, context) => logger.error(message, context) });

/** Undoes an admission whose task never reached the queue. */
export async function releaseGenerationAdmission(
  input: { taskRunId: string; userId: string; admission: Pick<GenerationAdmission, "hold" | "pricing"> },
  reason: GenerationReserveReleaseReason,
): Promise<void> {
  const { taskRunId, userId, admission } = input;
  await Promise.all([
    admission.hold ? generationReserveHolds.release(taskRunId, admission.hold.payer, reason) : null,
    refundQuota(taskRunId, userId, admission.pricing.quota),
  ]);
}

/** Releases the hold and returns the quota of a queued generation whose turn was cancelled. */
export async function releaseCancelledGeneration(taskRunId: string): Promise<void> {
  const [task] = await db.select({ payload: taskRuns.payload, userUuid: taskRuns.userUuid }).from(taskRuns).where(eq(taskRuns.id, taskRunId)).limit(1);
  const data = (task?.payload as { data?: { reserveHold?: unknown; pricing?: unknown } } | null | undefined)?.data;
  const hold = parseGenerationReserveHold(data?.reserveHold);
  const quota = data?.pricing ? parsePricingSnapshot(data.pricing).quota : null;
  await Promise.all([
    hold ? generationReserveHolds.release(taskRunId, hold.payer, "turn_cancelled") : null,
    task?.userUuid ? refundQuota(taskRunId, task.userUuid, quota) : null,
  ]);
}
