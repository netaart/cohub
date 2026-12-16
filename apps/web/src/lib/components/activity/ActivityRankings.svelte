<script lang="ts">
import { harnessLabel, resolveHarness } from "@cohub/protocol/runtime";
import type {
	SpaceActivityAppRanking,
	UsageAttributionRanking,
	UserActivityRankings,
} from "@neta-art/cohub";
import { formatCompact, formatCost } from "#lib/activity.ts";
import HarnessIcon from "#lib/components/composer/HarnessIcon.svelte";
import { markEstimatedCost } from "#lib/format-usage.ts";
import { getLocale } from "#lib/i18n/locale.svelte.ts";
import { m } from "#lib/paraglide/messages.js";
import {
	attributionKindLabel,
	attributionName,
} from "#lib/resource-kit/model-usage.ts";
import { buildSpaceAppRoute } from "#lib/space-routes.ts";

type AppRanking = SpaceActivityAppRanking & {
	spaceId?: string;
	spaceName?: string;
};

type Props = {
	spaceId?: string;
	rankings: Pick<UserActivityRankings, "llmModels" | "generationModels"> & {
		apps: AppRanking[];
		attributions?: UsageAttributionRanking[];
	};
	showCost: boolean;
};

const { spaceId, rankings, showCost }: Props = $props();

const locale = $derived(getLocale());
const withCost = (value: number, cost: number, estimated = false) =>
	showCost
		? `${formatCompact(value, locale)} · ${markEstimatedCost(formatCost(cost, locale), estimated)}`
		: formatCompact(value, locale);

const llmSource = ({
	provider,
	host,
}: UserActivityRankings["llmModels"][number]) =>
	host && host !== provider ? `${provider} · ${host}` : provider;

const attributions = $derived(rankings.attributions ?? []);
const showCharged = $derived(
	attributions.some((row) => row.chargedUsd !== null),
);

function attributionHref({ attribution }: UsageAttributionRanking) {
	if (!attribution?.name || !attribution.spaceId) return null;
	const linkable =
		attribution.kind === "app_action" ||
		(attribution.kind === "app" && attribution.spaceId === spaceId);
	return linkable
		? buildSpaceAppRoute(attribution.spaceId, attribution.id)
		: null;
}

function charged({ chargedUsd, chargedComplete }: UsageAttributionRanking) {
	if (chargedUsd === null) return null;
	if (chargedComplete) return { text: formatCost(chargedUsd, locale) };
	const amount = formatCost(chargedUsd < 0.01 ? 0 : chargedUsd, locale);
	return {
		text: `≥${amount}`,
		title: m.activity_charged_lower_bound({ amount }, { locale }),
	};
}
</script>

<div class="grid gap-8 py-7 md:grid-cols-2 md:gap-x-10 lg:grid-cols-3">
	<section>
		<div class="mb-4 flex items-center justify-between">
			<h2 class="text-[13px] font-medium text-text-primary">{m.activity_llm_models({}, { locale })}</h2>
			<span class="text-[10px] text-text-placeholder">{showCost ? m.activity_tokens_cost({}, { locale }) : m.activity_tokens({}, { locale })}</span>
		</div>
		{#if rankings.llmModels.length}
			<ol class="space-y-3">
				{#each rankings.llmModels as row, index (`${row.harness}:${row.credential}:${row.provider}:${row.host}:${row.model}`)}
					{@const harness = resolveHarness(row)}
					{@const source = llmSource(row)}
					{@const estimated = harness !== "cohub"}
					<li class="grid grid-cols-[18px_minmax(0,1fr)_auto] items-center gap-2 text-[12px]">
						<span class="font-mono text-[10px] text-text-placeholder">{index + 1}</span>
						<div class="min-w-0" title={`${source}/${row.model}`}>
							<div class="truncate text-text-secondary">{row.model}</div>
							<div class="flex min-w-0 items-center gap-1 text-[10px] text-text-placeholder">
								{#if harness !== "cohub"}
									<HarnessIcon {harness} size={10} />
									<span class="shrink-0">{harnessLabel(harness)} ·</span>
								{:else if row.credential === "user"}
									<span class="shrink-0 rounded-[3px] border border-border-subtle px-1 leading-[14px]">{m.activity_own_key({}, { locale })}</span>
								{/if}
								<span class="truncate">{source}</span>
							</div>
						</div>
						<div class="whitespace-nowrap text-right font-mono text-text-secondary" title={showCost && estimated ? m.activity_cost_estimate({}, { locale }) : undefined}>{withCost(row.totalTokens, row.costTotal, estimated)}</div>
					</li>
				{/each}
			</ol>
		{:else}
			<p class="text-[12px] text-text-placeholder">{m.activity_no_llm_usage({}, { locale })}</p>
		{/if}
	</section>

	<section class="border-t border-border-subtle pt-7 md:border-0 md:pt-0">
		<div class="mb-4 flex items-center justify-between">
			<h2 class="text-[13px] font-medium text-text-primary">{m.activity_generation_models({}, { locale })}</h2>
			<span class="text-[10px] text-text-placeholder">{showCost ? m.activity_calls_cost({}, { locale }) : m.activity_calls({}, { locale })}</span>
		</div>
		{#if rankings.generationModels.length}
			<ol class="space-y-3">
				{#each rankings.generationModels as row, index (`${row.provider}:${row.model}`)}
					<li class="grid grid-cols-[18px_minmax(0,1fr)_auto] items-center gap-2 text-[12px]">
						<span class="font-mono text-[10px] text-text-placeholder">{index + 1}</span>
						<div class="min-w-0 truncate text-text-secondary" title={`${row.provider}/${row.model}`}>{row.model}</div>
						<div class="whitespace-nowrap text-right font-mono text-text-secondary">{withCost(row.requestCount, row.costTotal)}</div>
					</li>
				{/each}
			</ol>
		{:else}
			<p class="text-[12px] text-text-placeholder">{m.activity_no_generation_usage({}, { locale })}</p>
		{/if}
	</section>

	<section class="border-t border-border-subtle pt-7 md:col-span-2 lg:col-span-1 lg:border-0 lg:pt-0">
		<div class="mb-4 flex items-center justify-between">
			<h2 class="text-[13px] font-medium text-text-primary">{m.activity_apps({}, { locale })}</h2>
			<span class="text-[10px] text-text-placeholder">{m.activity_views({}, { locale })}</span>
		</div>
		{#if rankings.apps.length}
			<ol class="space-y-3">
				{#each rankings.apps as row, index (row.appId)}
					<li class="grid grid-cols-[18px_minmax(0,1fr)_auto] items-center gap-2 text-[12px]">
						<span class="font-mono text-[10px] text-text-placeholder">{index + 1}</span>
						<div class="min-w-0">
							<a class="block truncate text-text-secondary transition-colors hover:text-brand" href={buildSpaceAppRoute(row.spaceId ?? spaceId ?? "", row.appId)} title={row.title}>{row.title}</a>
							{#if row.spaceName}
								<div class="truncate text-[10px] text-text-placeholder">{row.spaceName}</div>
							{/if}
						</div>
						<span class="font-mono text-text-secondary">{formatCompact(row.viewCount, locale)}</span>
					</li>
				{/each}
			</ol>
		{:else}
			<p class="text-[12px] text-text-placeholder">{m.activity_no_app_views({}, { locale })}</p>
		{/if}
	</section>

	{#if attributions.length}
		<section class="border-t border-border-subtle pt-7 md:col-span-2 lg:col-span-3">
			<div class="mb-4 flex items-center justify-between">
				<h2 class="text-[13px] font-medium text-text-primary">{m.activity_spent_on({}, { locale })}</h2>
				<span class="text-[10px] text-text-placeholder">{showCharged ? m.activity_calls_charged({}, { locale }) : m.activity_calls({}, { locale })}</span>
			</div>
			<ol class="grid gap-x-10 gap-y-3 md:grid-cols-2 lg:grid-cols-3">
				{#each attributions as row, index (row.attribution ? `${row.attribution.kind}:${row.attribution.id}` : "direct")}
					{@const name = attributionName(row.attribution, locale)}
					{@const href = attributionHref(row)}
					{@const cost = charged(row)}
					<li class="grid grid-cols-[18px_minmax(0,1fr)_auto] items-center gap-2 text-[12px]">
						<span class="font-mono text-[10px] text-text-placeholder">{index + 1}</span>
						<div class="min-w-0">
							{#if href}
								<a class="block truncate text-text-secondary transition-colors hover:text-brand" {href} title={name}>{name}</a>
							{:else}
								<div class="truncate text-text-secondary" title={name}>{name}</div>
							{/if}
							{#if row.attribution?.name}
								<div class="truncate text-[10px] text-text-placeholder">{attributionKindLabel(row.attribution.kind, locale)}</div>
							{/if}
						</div>
						<div class="whitespace-nowrap text-right font-mono text-text-secondary" title={cost?.title}>{formatCompact(row.requestCount, locale)}{#if cost} · {cost.text}{/if}</div>
					</li>
				{/each}
			</ol>
		</section>
	{/if}
</div>
