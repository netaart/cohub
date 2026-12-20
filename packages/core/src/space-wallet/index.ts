import { COHUB_BILLING_POLICY, createBillingUsageGate, COHUB_BILLING_TOKEN_TYPES, type BillingCreditStatus, type BillingOperations, type BillingUsageGate, type BillingUsageGateInput, type BillingUsageRecordInput, type BillingUsageRecordResult, type SpaceWalletBillingOperations } from "@cohub/billing";
import type { UsageAttribution } from "@cohub/protocol/model-usage";
import type { GenerationReservePayer } from "../generation-billing/index.js";
import { tagUsageReason } from "../model-usage/reason.js";
import { spaceWalletCustomerId } from "./customer.js";
import { walletCreditsUsable } from "./policy.js";
import { trialCreditBlocked, type TrialCreditGuard } from "./trial-guard.js";

export { spaceWalletCustomerId } from "./customer.js";
export { pinMessageBillingPayer, readMessageBillingPayers, resolveWalletMessageEligibility } from "./message-payer.js";
export { walletCreditsUsable } from "./policy.js";
export * from "./transfer.js";
export * from "./trial-guard.js";

export type SpaceUsagePayer = "personal" | "space_wallet";

/**
 * `payer` pins the charge to a payer chosen earlier; retries then cannot switch payers.
 * `spaceWalletCharge` is the price when the wallet pays, since personal benefits never discount it.
 */
export type WalletUsageInput = BillingUsageRecordInput & {
  spaceId?: string | null;
  retryOnly?: boolean;
  payer?: SpaceUsagePayer | null;
  pinPayer?: (payer: SpaceUsagePayer) => Promise<SpaceUsagePayer>;
  spaceWalletCharge?: { amountUsd: number; reason?: string };
  attribution?: UsageAttribution | null;
};

export type WalletUsageResult = BillingUsageRecordResult & { payer: SpaceUsagePayer; depleted: boolean };

const WALLET_MINIMUM_USD = COHUB_BILLING_POLICY.spaceWalletMinimumBalanceUsd;

export function createSpaceWalletBilling(input: {
  billing: BillingOperations;
  walletBilling: SpaceWalletBillingOperations;
  readHeldUsd: (payer: GenerationReservePayer) => Promise<number>;
  trialCredit: Pick<TrialCreditGuard, "allows">;
  warn?: (message: string, context: Record<string, unknown>) => void;
  /** Usage the caller would not be charged for skips the balance gate. */
  isFreeUsage?: (request: BillingUsageGateInput) => Promise<boolean>;
}) {
  const { billing, walletBilling } = input;
  const emptyWallets = new Map<string, number>();
  const pending = new Map<string, Promise<unknown>>();

  async function available(credit: BillingCreditStatus, payer: GenerationReservePayer) {
    if (!(credit.netUsd > 0)) return credit;
    const held = await input.readHeldUsd(payer).catch((error) => {
      input.warn?.("Generation holds unavailable, using ledger balance", { payer, error });
      return 0;
    });
    return held > 0 ? { ...credit, netUsd: Math.max(0, Number((credit.netUsd - held).toFixed(8))) } : credit;
  }

  const personalCredit: BillingOperations["getCreditStatus"] = async (args) =>
    available(await billing.getCreditStatus(args), { type: "personal", id: args.userId });
  const personalGate = createBillingUsageGate({
    operations: {
      get status() { return billing.status; },
      getCreditStatus: personalCredit,
    },
    onEvaluationError: (error, request) => input.warn?.("Personal billing preflight failed", { spaceId: request.spaceId, error }),
  });

  async function creditFor(spaceId: string) {
    if ((emptyWallets.get(spaceId) ?? 0) > Date.now()) return null;
    const id = spaceWalletCustomerId(spaceId);
    const credit = await walletBilling.getCreditStatus({ userId: id, createCustomer: false });
    if (credit.netUsd <= 0) {
      const oldest = emptyWallets.keys().next().value;
      if (emptyWallets.size >= 512 && oldest) emptyWallets.delete(oldest);
      emptyWallets.set(spaceId, Date.now() + 5_000);
    }
    return available(credit, { type: "space_wallet", id });
  }

  async function walletAllows(request: BillingUsageGateInput & { spaceId: string }) {
    if (!walletBilling.status.configured) return null;
    try {
      const credit = await creditFor(request.spaceId);
      if (!credit || !walletCreditsUsable(credit) || credit.netUsd < WALLET_MINIMUM_USD) return null;
      const walletGate = createBillingUsageGate({ operations: { getCreditStatus: async () => credit } });
      const walletDecision = await walletGate.evaluate(request);
      return walletDecision.status === "allowed" ? walletDecision : null;
    } catch (error) {
      input.warn?.("Space wallet preflight failed", { spaceId: request.spaceId, error });
      return null;
    }
  }

  const gate: BillingUsageGate = {
    async evaluate(request) {
      if (await input.isFreeUsage?.(request).catch(() => false)) return { status: "allowed", balanceState: "zero", netUsd: 0 };
      const decision = await personalGate.evaluate(request);
      const { spaceId } = request;
      if (!spaceId || !billing.status.configured) return decision;
      if (decision.status !== "allowed") return await walletAllows({ ...request, spaceId }) ?? decision;
      if (await input.trialCredit.allows(request)) return decision;
      return await walletAllows({ ...request, spaceId }) ?? trialCreditBlocked(request.source, decision.netUsd);
    },
  };

  // Wallet if it covers the whole charge, else a positive personal balance, else the wallet overdraws.
  async function choosePayer(spaceId: string, usage: BillingUsageRecordInput, walletAmountUsd: number): Promise<{ payer: SpaceUsagePayer; depleted: boolean }> {
    const tokenType = usage.tokenType ?? COHUB_BILLING_TOKEN_TYPES.usdMicroCent;
    const credit = await creditFor(spaceId);
    if (!credit || !walletCreditsUsable(credit) || credit.netUsd <= 0) return { payer: "personal", depleted: false };
    if (credit.netUsd >= walletAmountUsd) {
      const preview = await walletBilling.preflightUsage({ userId: spaceWalletCustomerId(spaceId), tokenType, usageType: usage.usageType, estimatedAmountUsd: walletAmountUsd });
      if (preview.allowed && preview.shortfall === 0) return { payer: "space_wallet", depleted: credit.netUsd - walletAmountUsd < WALLET_MINIMUM_USD };
    }
    const { netUsd } = await personalCredit({ userId: usage.userId, tokenType, grants: "none" });
    if (!Number.isFinite(netUsd)) throw new Error("Billing returned a non-finite personal balance");
    if (netUsd > 0) return { payer: "personal", depleted: netUsd <= usage.amountUsd };
    return { payer: "space_wallet", depleted: true };
  }

  async function settle(request: WalletUsageInput): Promise<WalletUsageResult> {
    const { spaceId, retryOnly, payer, pinPayer, spaceWalletCharge, attribution, ...usage } = request;
    const walletAmountUsd = spaceWalletCharge?.amountUsd ?? usage.amountUsd;
    const charge = async (to: SpaceUsagePayer): Promise<WalletUsageResult> => {
      if (to === "personal") {
        const result = await billing.recordUsage(attribution ? { ...usage, reason: tagUsageReason({ attribution }, usage.reason) } : usage);
        return { ...result, payer: to, depleted: result.status === "overage" };
      }
      if (!spaceId) throw new Error("A Space wallet charge requires a spaceId");
      const result = await walletBilling.recordUsage({
        ...usage,
        ...(spaceWalletCharge ?? {}),
        userId: spaceWalletCustomerId(spaceId),
        reason: tagUsageReason({ actorUserId: usage.userId, attribution }, spaceWalletCharge?.reason ?? usage.reason),
      });
      if (result.status === "overage") input.warn?.("Space wallet usage created overage", { spaceId, operationId: usage.operationId, amountUsd: walletAmountUsd });
      return { ...result, payer: to, depleted: result.status === "overage" };
    };
    // A pinned payer is idempotent under the same operation id, so its errors propagate for the caller to retry.
    if (payer) return charge(payer);
    // Free for the user means free: a personal benefit that zeroes the price never routes the charge to a wallet.
    if (!spaceId || !billing.status.configured || !walletBilling.status.configured || usage.amountUsd <= 0) return charge("personal");
    const tokenType = usage.tokenType ?? COHUB_BILLING_TOKEN_TYPES.usdMicroCent;
    const skipped = { tokenType, amountUsd: usage.amountUsd, status: "skipped" as const, response: null, payer: "personal" as const, depleted: false };
    if (retryOnly) {
      input.warn?.("Space usage retry requires manual billing verification", { spaceId, operationId: usage.operationId });
      return skipped;
    }
    const choice = await choosePayer(spaceId, usage, walletAmountUsd).catch((error: unknown) => {
      if (pinPayer) throw error;
      input.warn?.("Space payer check failed; using original payer", { spaceId, operationId: usage.operationId, error });
      return { payer: "personal" as const, depleted: false };
    });
    if (pinPayer) {
      const pinned = await pinPayer(choice.payer);
      const result = await charge(pinned);
      return pinned === choice.payer && choice.depleted ? { ...result, depleted: true } : result;
    }
    try {
      const result = await charge(choice.payer);
      return choice.depleted ? { ...result, depleted: true } : result;
    } catch (error) {
      // The debit may already have succeeded. Do not fall back or enqueue a rerouted charge.
      const walletPays = choice.payer === "space_wallet";
      input.warn?.("Space usage debit failed; manual billing verification required", { spaceId, operationId: usage.operationId, sourceId: usage.sourceId, payerId: walletPays ? spaceWalletCustomerId(spaceId) : usage.userId, businessKey: walletPays ? walletBilling.businessKey : "personal", amountUsd: walletPays ? walletAmountUsd : usage.amountUsd, error });
      return skipped;
    }
  }

  return {
    gate,
    invalidate(spaceId: string) { emptyWallets.delete(spaceId); },
    recordUsage(request: WalletUsageInput): Promise<WalletUsageResult> {
      if (!request.spaceId || !walletBilling.status.configured) return settle(request);
      const key = request.spaceId;
      const result = (pending.get(key) ?? Promise.resolve()).catch(() => undefined).then(() => settle(request));
      pending.set(key, result);
      void result.finally(() => { if (pending.get(key) === result) pending.delete(key); }).catch(() => undefined);
      return result;
    },
  };
}
