import type { BillingBalanceActivity } from "@neta-art/cohub";

export type LedgerRun = {
	id: string;
	first: BillingBalanceActivity;
	items: BillingBalanceActivity[];
	amountUsd: number;
	status: BillingBalanceActivity["status"];
};

export type LedgerDay = { key: string; date: Date; runs: LedgerRun[] };

export function transferActivityKind(item: {
	kind: string;
	usageType: string | null;
}): "out" | "returned" | null {
	if (item.usageType !== "space_wallet.transfer") return null;
	if (item.kind === "usage") return "out";
	if (item.kind === "reversal") return "returned";
	return null;
}

export function giftActivityKind(item: {
	kind: string;
	usageType: string | null;
	sourceType: string | null;
	sourceId: string | null;
}): "sent" | "received" | "refunded" | null {
	if (item.kind === "usage" && item.usageType === "gift.send") return "sent";
	if (item.kind === "grant" && item.sourceType === "gift") return "received";
	if (item.kind === "reversal" && item.usageType === "gift.send")
		return "refunded";
	return null;
}

/** Pricing shared by every item of a run; the list total only when each item carries one. */
export function runPricing(items: readonly BillingBalanceActivity[]) {
	const priced = items.map((item) => item.pricing ?? null);
	if (priced.some((pricing) => !pricing)) return null;
	const first = priced[0];
	if (!first) return null;
	return {
		listUsd: priced.some((pricing) => pricing?.listUsd === null)
			? null
			: -Number(
					priced
						.reduce((sum, pricing) => sum + (pricing?.listUsd ?? 0), 0)
						.toFixed(8),
				),
		multiplier: priced.every(
			(pricing) => pricing?.multiplier === first.multiplier,
		)
			? first.multiplier
			: null,
		quota: priced.length === 1 ? first.quota : null,
	};
}

function dayKey(date: Date) {
	return `${date.getFullYear()}-${date.getMonth()}-${date.getDate()}`;
}

function runKey(item: BillingBalanceActivity) {
	if (
		item.kind !== "usage" ||
		transferActivityKind(item) ||
		giftActivityKind(item)
	)
		return null;
	return `${item.usageType}|${item.model ? `${item.model.provider ?? ""}/${item.model.id}` : item.description}|${item.status === "covered" ? "" : "overage"}|${item.quota ? "quota" : ""}|${item.attribution ? `${item.attribution.kind}:${item.attribution.id}` : ""}`;
}

function mergedStatus(
	left: BillingBalanceActivity["status"],
	right: BillingBalanceActivity["status"],
) {
	if (left === right) return left;
	return left === "covered" || right === "covered" ? "partial" : left;
}

export function ledgerDays(items: BillingBalanceActivity[]): LedgerDay[] {
	const days: LedgerDay[] = [];
	let lastKey: string | null = null;
	for (const item of items) {
		const date = new Date(item.createdAt);
		const key = dayKey(date);
		let day = days.at(-1);
		if (!day || day.key !== key) {
			day = { key, date, runs: [] };
			days.push(day);
			lastKey = null;
		}
		const itemKey = runKey(item);
		const run = day.runs.at(-1);
		if (run && itemKey !== null && itemKey === lastKey) {
			run.items.push(item);
			run.amountUsd = Number((run.amountUsd + item.amountUsd).toFixed(8));
			run.status = mergedStatus(run.status, item.status);
		} else {
			day.runs.push({
				id: item.id,
				first: item,
				items: [item],
				amountUsd: item.amountUsd,
				status: item.status,
			});
		}
		lastKey = itemKey;
	}
	return days;
}
