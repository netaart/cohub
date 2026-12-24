import assert from "node:assert/strict";
import { test } from "node:test";
import type { BillingCreditGrantStatus } from "@cohub/billing";
import { balanceTransferAllowance } from "./balance-transfer.js";

type Grant = Partial<BillingCreditGrantStatus> & Pick<BillingCreditGrantStatus, "grantKind" | "sourceType">;

const order = (input: Partial<BillingCreditGrantStatus>): Grant => ({ grantKind: "purchased", sourceType: "order", ...input });
const period = (input: Partial<BillingCreditGrantStatus>): Grant => ({ grantKind: "plan_period", sourceType: "subscription_paid_period", ...input });

function allowance(grants: Grant[], options: { transferredUsd: number }) {
  const billing = {
    async getCreditStatus() { return { netUsd: 1_000, globalAvailableUsd: 0, groups: [] }; },
    async listCreditGrants(input: { grantKind: string }) {
      return grants
        .filter((grant) => grant.grantKind === input.grantKind)
        .map((grant) => ({ status: "active", availableNow: true, remainingAmountUsd: 0, originalAmountUsd: 0, ...grant }) as BillingCreditGrantStatus);
    },
    async sumTransactions(input: { usageType?: string }) {
      return { grantUsd: 0, consumeUsd: input.usageType === "gift.send" ? options.transferredUsd : 0, reversalUsd: 0 };
    },
  };
  return balanceTransferAllowance(billing, "user-1");
}

test("paid subscription periods are transferable; free baseline and lapsed leftovers are not", async () => {
  const lapsed = period({ status: "expired", availableNow: false, originalAmountUsd: 20, remainingAmountUsd: 5, usageConsumedAmountUsd: 15 });
  const baseline: Grant = { grantKind: "plan_period", sourceType: "default_plan_period", remainingAmountUsd: 20, originalAmountUsd: 20 };
  assert.equal(await allowance([lapsed, baseline, period({ remainingAmountUsd: 20, originalAmountUsd: 20 }), order({ remainingAmountUsd: 5, originalAmountUsd: 5 })], { transferredUsd: 10 }), 25);
});
