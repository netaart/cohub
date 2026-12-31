<script lang="ts">
import { CONTRIBUTIONS_UPDATED_EVENT } from "@cohub/protocol";
import {
	type ContributionGroup,
	type ContributionPage,
	type ContributionPeer,
	type ContributionPeriod,
	HttpError,
} from "@neta-art/cohub";
import { ChevronDown, ChevronRight } from "lucide-svelte";
import { type Snippet, untrack } from "svelte";
import { getCacheUserKey } from "#lib/cache/keys.ts";
import Segmented from "#lib/components/Segmented.svelte";
import SpaceAvatar from "#lib/components/SpaceAvatar.svelte";
import UserAvatar from "#lib/components/UserAvatar.svelte";
import { AccountResource } from "#lib/features/settings/account-resource.svelte.ts";
import { settingsPageActive } from "#lib/features/settings/page-context.svelte.ts";
import { formatDate, formatNumber } from "#lib/i18n/format.ts";
import { getLocale } from "#lib/i18n/locale.svelte.ts";
import { m } from "#lib/paraglide/messages.js";
import { sdk } from "#lib/sdk.ts";
import ContributionDetails from "./ContributionDetails.svelte";
import { formatMoney } from "./format.ts";
import SpaceFundDialog from "./SpaceFundDialog.svelte";

const { spaceId, children }: { spaceId?: string; children?: Snippet } =
	$props();
const locale = $derived(getLocale());
const active = settingsPageActive();
let period = $state<ContributionPeriod>("30d");
let direction = $state<"sent" | "received">("sent");
let filter = $state<ContributionPeer | undefined>();
const sent = $derived(!spaceId && direction === "sent");
const directions = $derived([
	{ value: "sent" as const, label: m.contributions_sent({}, { locale }) },
	{
		value: "received" as const,
		label: m.contributions_received({}, { locale }),
	},
]);
const filters = $derived([
	{ value: undefined, label: m.billing_filter_all({}, { locale }) },
	{ value: "user" as const, label: m.app_stats_users({}, { locale }) },
	{ value: "space" as const, label: m.nav_spaces({}, { locale }) },
]);

const source = $derived.by(() => {
	const owner = getCacheUserKey();
	const wallet = spaceId ? sdk.space(spaceId).wallet : null;
	const scope = wallet ? {} : { direction, filter: sent ? filter : undefined };
	const range = period;
	const key = `contributions:${spaceId ?? direction}:${scope.filter ?? "all"}:${range}`;
	const fetch = (offset: number) => {
		const page = { period: range, limit: offset ? 20 : 5, offset };
		return wallet
			? wallet.contributions(page)
			: sdk.user.contributions({ ...scope, ...page });
	};
	return {
		owner,
		fetch,
		first: new AccountResource<ContributionPage>(key, () => fetch(0)),
	};
});
const data = $derived.by(() => {
	const error = source.first.error;
	if (error instanceof HttpError && [401, 403, 404].includes(error.status))
		return null;
	return source.first.data;
});
const rowKey = (row: ContributionGroup) => `${row.kind}:${row.id}`;
let fundSpace = $state<string | null>(null);
let expanded = $state<string | null>(null);
let more = $state.raw<{
	owner: string;
	first: ContributionPage;
	page: ContributionPage;
} | null>(null);
let loadingMore = $state(false);
let moreFailed = $state(false);
const page = $derived(
	more &&
		more.owner === source.owner &&
		data &&
		more.first.count === data.count &&
		more.first.amountUsd === data.amountUsd &&
		more.first.users === data.users &&
		more.first.spaces === data.spaces
		? more.page
		: data,
);

export function refresh() {
	if (active()) void source.first.load({ force: true });
}

$effect(() => {
	const current = source;
	expanded = null;
	more = null;
	moreFailed = false;
	loadingMore = false;
	if (active()) untrack(() => void current.first.load());
});

$effect(() => {
	if (spaceId || !active()) return;
	const stop = sdk.onUserEvent((event) => {
		if (event.type === CONTRIBUTIONS_UPDATED_EVENT) refresh();
	});
	const revalidate = () => {
		if (document.visibilityState === "visible") void source.first.load();
	};
	const interval = setInterval(revalidate, 60_000);
	window.addEventListener("focus", revalidate);
	return () => {
		stop();
		clearInterval(interval);
		window.removeEventListener("focus", revalidate);
	};
});

async function loadMore() {
	if (!data || page?.nextOffset == null || loadingMore) return;
	const first = data;
	const previous = page;
	const current = source;
	loadingMore = true;
	moreFailed = false;
	try {
		const next = await current.fetch(page.nextOffset);
		if (data !== first) return;
		const seen = new Set(previous.items.map(rowKey));
		more = {
			owner: current.owner,
			first,
			page: {
				...next,
				items: [
					...previous.items,
					...next.items.filter((item) => !seen.has(rowKey(item))),
				],
			},
		};
	} catch {
		if (first === data) moreFailed = true;
	} finally {
		if (current === source) loadingMore = false;
	}
}
</script>

<section class:py-5={!spaceId} aria-label={spaceId ? m.contributions_rank({}, { locale }) : m.billing_tab_gifts({}, { locale })}>
	<div class="flex flex-wrap items-center justify-between gap-2">
		{#if spaceId}
			<h2 class="text-sm font-medium text-text-primary">{m.contributions_rank({}, { locale })}</h2>
		{:else}
			<Segmented options={directions} value={direction} label={m.billing_tab_gifts({}, { locale })} onchange={(value) => (direction = value)} />
		{/if}
		<label class="relative inline-flex items-center text-text-secondary">
			<select class="h-9 cursor-pointer appearance-none rounded-md bg-bg-primary pr-6 pl-2 text-[12px] hover:bg-bg-hover focus-visible:outline-brand" bind:value={period} aria-label={m.contributions_period({}, { locale })}>
				<option value="7d">{m.activity_last_days({ days: 7 }, { locale })}</option>
				<option value="30d">{m.activity_last_days({ days: 30 }, { locale })}</option>
				<option value="all">{m.contributions_lifetime({}, { locale })}</option>
			</select>
			<ChevronDown class="pointer-events-none absolute right-1.5 h-3.5 w-3.5" aria-hidden="true" />
		</label>
	</div>
	<div class="mt-3 flex min-h-9 flex-wrap items-center justify-between gap-x-3 gap-y-1">
		<div class="flex flex-wrap items-baseline gap-x-2.5 gap-y-1 text-[12px] text-text-secondary" aria-live="polite">
			{#if data}
				<span class="font-mono text-[17px] font-medium tabular-nums text-text-primary">{formatMoney(data.amountUsd, locale)}</span>
				<span>{m.contributions_count({ count: data.count }, { locale })}</span>
				{#if data.users || data.spaces}
					<span class="inline-flex flex-wrap gap-x-2.5">
						{#if data.users}<span>{spaceId ? m.contributions_supporters({ count: formatNumber(data.users, locale) }, { locale }) : m.contributions_users({ count: formatNumber(data.users, locale) }, { locale })}</span>{/if}
						{#if data.spaces}<span>{m.contributions_spaces({ count: formatNumber(data.spaces, locale) }, { locale })}</span>{/if}
					</span>
				{/if}
			{:else if source.first.loading}
				<span class="h-5 w-44 rounded bg-bg-hover-strong" aria-busy="true"></span>
			{/if}
		</div>
		{#if sent}
			<div class="flex gap-0.5">
				{#each filters as item (item.value)}
					<button type="button" class="tab-key h-8" aria-pressed={item.value === filter} onclick={() => (filter = item.value)}>{item.label}</button>
				{/each}
			</div>
		{/if}
	</div>
	{#if source.first.error}
		<button type="button" class="mt-2 text-[12px] text-error-soft hover:underline" onclick={refresh}>{m.contributions_failed({}, { locale })} {m.common_retry({}, { locale })}</button>
	{/if}
	{#if page?.items.length}
		<ol class="mt-2 divide-y divide-border-subtle">
			{#each page.items as row, i (rowKey(row))}
				{@const open = expanded === rowKey(row)}
				{@const name = row.name ?? m.contributions_unavailable({}, { locale })}
				<li>
					<button type="button" aria-expanded={open} class="-mx-2 flex w-[calc(100%+1rem)] items-center gap-2.5 rounded-md px-2 py-2.5 text-left hover:bg-bg-hover" onclick={() => (expanded = open ? null : rowKey(row))}>
						{#if spaceId}<span class="w-5 shrink-0 text-center font-mono text-[12px] tabular-nums text-text-secondary">{i + 1}</span>{/if}
						{#if row.kind === "space"}
							<SpaceAvatar {name} seed={row.id} avatarUrl={row.avatarUrl} size="sm" class="shrink-0" />
						{:else}
							<UserAvatar {name} seed={row.id} avatarUrl={row.avatarUrl} size="sm" class="shrink-0" />
						{/if}
						<span class="min-w-0 flex-1">
							<span class="block truncate text-[13px] font-medium text-text-primary">{name}{#if row.username}<span class="ml-1.5 font-normal text-text-tertiary">@{row.username}</span>{/if}</span>
							<span class="block truncate text-[11px] text-text-secondary">{row.kind === "space" ? `${m.resource_app_space({}, { locale })} · ` : ""}×{formatNumber(row.count, locale)} · {formatDate(row.lastAt, locale)}</span>
						</span>
						<span class="shrink-0 font-mono text-[13px] tabular-nums text-text-primary">{formatMoney(row.amountUsd, locale)}</span>
						<ChevronRight class="h-3.5 w-3.5 shrink-0 text-text-tertiary {open ? 'rotate-90' : ''}" aria-hidden="true" />
					</button>
					{#if open}
						{#key `${row.lastAt}:${row.count}:${row.amountUsd}`}
							<ContributionDetails {row} {period} {direction} {spaceId} onFund={() => (fundSpace = row.id)} />
						{/key}
					{/if}
				</li>
			{/each}
		</ol>
		{#if page.nextOffset !== null}
			<button type="button" class="h-9 text-[12px] text-text-secondary hover:text-text-primary hover:underline" disabled={loadingMore} onclick={loadMore}>
				{moreFailed ? m.common_retry({}, { locale }) : loadingMore ? m.common_loading({}, { locale }) : m.gift_load_more({}, { locale })}
			</button>
		{/if}
	{:else if data}
		<p class="mt-2 text-[12px] leading-5 text-text-secondary">{spaceId ? m.contributions_empty_wallet({}, { locale }) : sent ? m.contributions_empty_sent({}, { locale }) : m.contributions_empty_received({}, { locale })}</p>
	{/if}
</section>
{#if sent}{@render children?.()}{/if}
{#if fundSpace}<SpaceFundDialog open spaceId={fundSpace} onClose={() => (fundSpace = null)} />{/if}
