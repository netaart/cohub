import type { BillingCreditGrantStatus, BillingCreditStatus } from "@cohub/billing";
import { SPACE_WALLET_TRANSFER_BENEFIT_PREFIX } from "./transfer-policy.js";

export const isPurchasedOrderGrant = (grant: Pick<BillingCreditGrantStatus, "grantKind" | "sourceType">) =>
  grant.grantKind === "purchased" && grant.sourceType === "order";

export const isPaidCreditGrant = (grant: Pick<BillingCreditGrantStatus, "grantKind" | "sourceType">) =>
  isPurchasedOrderGrant(grant) || (grant.grantKind === "plan_period" && grant.sourceType === "subscription_paid_period");

export function walletCreditsUsable(credit: BillingCreditStatus): boolean {
  return Number.isFinite(credit.netUsd) && credit.globalAvailableUsd === 0 && credit.groups.every((group) => group.grants.every((grant) =>
    grant.remainingAmount <= 0 || grant.availableNow === false || grant.status !== "active" ||
    isPurchasedOrderGrant(grant) ||
    (grant.grantKind === "manual" && grant.sourceType === "manual" && !!grant.benefitKey?.startsWith(SPACE_WALLET_TRANSFER_BENEFIT_PREFIX)),
  ));
}
