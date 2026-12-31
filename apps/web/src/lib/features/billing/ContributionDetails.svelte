<script lang="ts">
import type {
	ContributionGroup,
	ContributionHistory,
	ContributionPeriod,
} from "@neta-art/cohub";
import { onMount } from "svelte";
import { formatDateTime } from "#lib/i18n/format.ts";
import { getLocale } from "#lib/i18n/locale.svelte.ts";
import { m } from "#lib/paraglide/messages.js";
import { sdk } from "#lib/sdk.ts";
import { formatMoney } from "./format.ts";

const {
	row,
	period,
	direction,
	spaceId,
	onFund,
}: {
	row: ContributionGroup;
	period: ContributionPeriod;
	direction: "sent" | "received";
	spaceId?: string;
	onFund: () => void;
} = $props();
const locale = $derived(getLocale());
const sources = $derived({
	gift: m.gift_card_label({}, { locale }),
	transfer: m.wallet_fund_via_balance({}, { locale }),
	checkout: m.wallet_fund_via_checkout({}, { locale }),
});
let items = $state.raw<ContributionHistory["items"]>([]);
let offset = $state<number | null>(0);
let loading = $state(false);
let failed = $state(false);

async function load() {
	if (loading || offset === null) return;
	loading = true;
	failed = false;
	try {
		const options = { peerId: row.id, period, offset, limit: 10 };
		const page = spaceId
			? await sdk.space(spaceId).wallet.contributionHistory(options)
			: await sdk.user.contributionHistory({
					...options,
					direction,
					filter: row.kind,
				});
		items = [...items, ...page.items];
		offset = page.nextOffset;
	} catch {
		failed = true;
	} finally {
		loading = false;
	}
}

onMount(() => void load());
</script>

<div class="mb-2 rounded-md bg-bg-subtle px-3 py-1 text-[12px] text-text-secondary">
	{#each items as item, i (i)}
		<div class="flex flex-wrap items-baseline justify-between gap-x-2 py-2">
			<span>{formatDateTime(item.settledAt, locale)} · {sources[item.source]}</span>
			<span class="font-mono tabular-nums">{formatMoney(item.amountUsd, locale)}</span>
		</div>
	{/each}
	<div class="flex items-center justify-between gap-2">
		{#if offset !== null}
			<button type="button" class="h-9 hover:underline" disabled={loading} onclick={load}>{loading ? m.common_loading({}, { locale }) : failed ? m.common_retry({}, { locale }) : m.gift_load_more({}, { locale })}</button>
		{/if}
		{#if !spaceId && direction === "sent"}
			{#if row.kind === "space" && row.name}
				<button type="button" class="secondary-key my-1 ml-auto h-8 px-3" onclick={onFund}>{m.wallet_fund_again({}, { locale })}</button>
			{:else if row.username}
				<a class="secondary-key my-1 ml-auto h-8 px-3" href={`/gifts?to=${encodeURIComponent(row.username)}`}>{m.contributions_gift_again({}, { locale })}</a>
			{/if}
		{/if}
	</div>
</div>
