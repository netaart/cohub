import assert from "node:assert/strict";
import { test } from "node:test";
import type { BillingBalanceActivity } from "@neta-art/cohub";
import { runPricing } from "../lib/features/billing/ledger.ts";
import {
	liveOffer,
	multiplierLabel,
	offerDeadline,
} from "../lib/model-pricing.ts";

const usage = (overrides: Partial<BillingBalanceActivity>) => ({
	id: crypto.randomUUID(),
	kind: "usage" as const,
	tokenType: "usd_micro_cent",
	title: "",
	description: null,
	usageType: "generation.video",
	sourceType: null,
	sourceId: null,
	operationId: null,
	amountUsd: -1,
	status: "covered" as const,
	createdAt: "2026-11-21T00:00:00.000Z",
	...overrides,
});

test("a run shares a discount, totals its list price and shows a quota only on its own", () => {
	const quota = { covered: 6, requested: 10 };
	const item = usage({ pricing: { listUsd: 5, multiplier: 0.5, quota } });
	const plain = usage({ pricing: null });
	const covered = { listUsd: null, multiplier: null, quota };
	assert.deepEqual(
		runPricing([
			item,
			usage({ pricing: { listUsd: 1, multiplier: 0.5, quota: null } }),
		]),
		{ listUsd: -6, multiplier: 0.5, quota: null },
	);
	assert.equal(runPricing([item, plain]), null);
	assert.deepEqual(runPricing([usage({ pricing: covered })]), covered);
});

test("offers expire on the client and count down in their final day", () => {
	const now = Date.parse("2026-11-22T11:00:00Z");
	const offer = {
		multiplier: 0.5,
		ruleKey: "launch",
		endsAt: "2026-11-22T16:00:00Z",
		announce: true,
	};
	assert.equal(liveOffer(offer, now), offer);
	assert.equal(liveOffer(offer, Date.parse("2026-11-22T16:00:00Z")), null);
	assert.equal(liveOffer({ ...offer, multiplier: 1 }, now), null);
	assert.equal(offerDeadline(offer, "en", now), "5h left");
	assert.equal(
		offerDeadline(offer, "zh-CN", Date.parse("2026-11-22T15:30:00Z")),
		"剩 30 分钟",
	);
	assert.equal(multiplierLabel(0.5, "en"), "-50%");
	assert.equal(multiplierLabel(0, "zh-CN"), "免费");
});
