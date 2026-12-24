import type {
	BillingBalanceActivity,
	BillingBalanceActivityFilter,
	Gift,
} from "@neta-art/cohub";
import { ActivityFeed } from "#lib/features/billing/activity-feed.svelte.ts";
import { AccountResource } from "#lib/features/settings/account-resource.svelte.ts";
import { sdk } from "#lib/sdk.ts";

export const billingCredits = new AccountResource("billing-credits", () =>
	sdk.billing.getCredits(),
);

export type BillingActivityFilter = BillingBalanceActivityFilter | "all";

const billingActivityFeeds = new Map<
	BillingActivityFilter,
	ActivityFeed<BillingBalanceActivity>
>();

export function billingActivity(filter: BillingActivityFilter) {
	let feed = billingActivityFeeds.get(filter);
	if (!feed) {
		const name =
			filter === "all"
				? "billing-activity-v2"
				: `billing-activity-v2:${filter}`;
		feed = new ActivityFeed(name, (cursor) =>
			sdk.billing
				.getBalanceActivities({
					cursor,
					filter: filter === "all" ? undefined : filter,
				})
				.then(({ activities }) => activities),
		);
		billingActivityFeeds.set(filter, feed);
	}
	return feed;
}

export const sentGifts = new ActivityFeed<Gift>("gifts-sent", (cursor) =>
	sdk.gifts.list(cursor),
);

export const referrals = new AccountResource("referrals-v4", () =>
	sdk.referrals.getMine(),
);

export const rules = new AccountResource("home-rules", () =>
	sdk.user.getRules(),
);

export const byok = new AccountResource("byok-providers", () =>
	sdk.byok.list(),
);

export const machines = new AccountResource("machines-v1", () =>
	sdk.machines.list(),
);

export const connections = new AccountResource("connections-v4", () =>
	sdk.connections.list(),
);
