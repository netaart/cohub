import assert from "node:assert/strict";
import { test } from "node:test";
import type { BillingCatalogProduct } from "@neta-art/cohub";
import { catalogView } from "../lib/features/billing/product.ts";

test("current plans remain visible outside the sellable Web plans", () => {
	const monthly = {
		key: "monthly",
		status: "active",
		visibility: "public",
		interval: "monthly",
		pricing: { amountMinor: 1000, amountUsd: 10 },
	} as BillingCatalogProduct;
	const yearly = { ...monthly, key: "yearly", interval: "yearly" as const };
	const hidden = [
		{ ...monthly, key: "archived", status: "archived" },
		{ ...yearly, key: "store", billingChannel: "store" as const },
		{ ...monthly, key: "private", visibility: "private" },
	];
	const free = {
		...monthly,
		key: "free",
		pricing: { ...monthly.pricing, amountMinor: 0, amountUsd: 0 },
	};
	const plans = [
		{ ...free, key: "old-free", status: "archived" },
		...hidden,
		free,
		monthly,
		yearly,
	];
	for (const current of hidden) {
		const view = catalogView({
			userId: "buyer",
			billing: { configured: true, provider: "talesofai" },
			payment: { available: true, reason: null },
			products: plans,
			plans,
			addons: [],
			defaultPlanProductKey: "old-free",
			hasActiveSubscription: true,
			currentSubscriptions: [
				{
					id: "sub",
					status: "active",
					productKey: current.key,
					productName: current.key,
					currentPeriodStart: null,
					currentPeriodEnd: null,
					cancelAtPeriodEnd: false,
				},
			],
		});
		assert.equal(view.currentPlan, current);
		assert.equal(view.freePlan, free);
		assert.deepEqual(view.monthlyPlans, [monthly]);
		assert.deepEqual(view.yearlyPlans, [yearly]);
	}
});
