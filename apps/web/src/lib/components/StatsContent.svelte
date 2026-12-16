<script lang="ts" module>
import type { HarnessKind } from "@cohub/protocol/runtime";

export type StatsIdentity = {
	name: string;
	title: string;
	harness: { kind: HarnessKind; label: string } | null;
	details: string[];
};
</script>

<script lang="ts">
import type { TurnHooksMeta } from "@cohub/protocol";
import type {
	ExecutionStats,
	GenerationReceipt,
	RequestMetric,
} from "@cohub/protocol/model";
import HarnessIcon from "#lib/components/composer/HarnessIcon.svelte";
import { generationCategoryLabel } from "#lib/components/generation/generation-labels.ts";
import StatsTimeline from "#lib/components/StatsTimeline.svelte";
import { getLocale } from "#lib/i18n/locale.svelte.ts";
import { m } from "#lib/paraglide/messages.js";
import { getCachedGenerationModels } from "#lib/stores/generation-models-cache.ts";
import {
	buildStatsHooks,
	buildStatsViewModel,
	type StatsBreakdown,
	type StatsContext,
	type StatsHookRow,
	type StatsLabelKey,
	type StatsScope,
	type StatsTimelineModel,
	statsToneClass as toneClass,
} from "#lib/stats-view-model.ts";

let {
	stats,
	scope = "turn",
	requests = [],
	generations = [],
	timeline = null,
	identity = null,
	context = null,
	hooks = null,
	hooksHref = null,
	modelName = (_provider: string, model: string) => model,
	estimatedCost = false,
}: {
	stats: ExecutionStats;
	scope?: StatsScope;
	requests?: readonly RequestMetric[];
	generations?: readonly GenerationReceipt[];
	timeline?: StatsTimelineModel | null;
	identity?: StatsIdentity | null;
	context?: StatsContext | null;
	hooks?: TurnHooksMeta | null;
	hooksHref?: string | null;
	modelName?: (provider: string, model: string) => string;
	estimatedCost?: boolean;
} = $props();

const locale = $derived(getLocale());
const view = $derived(
	buildStatsViewModel(stats, {
		scope,
		locale,
		requests,
		generations,
		context,
		estimatedCost,
	}),
);
const generationTitles = $derived(
	view.generations.length
		? new Map(getCachedGenerationModels().map((model) => [model.model, model.title]))
		: null,
);
const generationCostColumn = $derived(view.generations.some((row) => row.cost));

function generationKind(category: string | null) {
	if (category === "image" || category === "video" || category === "audio" || category === "3d")
		return generationCategoryLabel(category, locale);
	return "";
}
const timelineCount = $derived.by(() => {
	const count = timeline?.rows.length ?? 0;
	if (scope === "turn") return `${m.stats_calls({}, { locale })} ${count}`;
	return count < stats.turns
		? m.stats_recent_turns({ count }, { locale })
		: `${m.stats_turns({}, { locale })} ${count}`;
});
const modelCostColumn = $derived(view.models.some((row) => row.cost));
const hookRows = $derived(scope === "turn" ? buildStatsHooks(hooks, locale) : []);

function hookResult(result: StatsHookRow["results"][number]) {
	const options = { locale };
	if (result === "content") return m.stats_hook_content({}, options);
	if (result === "model") return m.stats_hook_model({}, options);
	if (result === "thinkingLevel") return m.stats_hook_thinking({}, options);
	if (result === "accessMode") return m.stats_hook_access({}, options);
	if (result === "env") return m.stats_hook_env({}, options);
	if (result === "generationPolicy") return m.stats_hook_generation({}, options);
	if (result === "systemMessage") return m.stats_hook_message({}, options);
	if (result === "replyActions") return m.stats_hook_replies({}, options);
	if (result === "asked") return m.stats_hook_asked({}, options);
	if (result === "blocked") return m.stats_hook_blocked({}, options);
	if (result === "failed") return m.stats_hook_failed({}, options);
	return m.stats_hook_passed({}, options);
}

function label(key: StatsLabelKey) {
	const options = { locale };
	switch (key) {
		case "turns":
			return m.stats_turns({}, options);
		case "elapsed":
			return m.stats_elapsed({}, options);
		case "tokens":
			return m.stats_tokens({}, options);
		case "modelCost":
			return m.stats_model_cost({}, options);
		case "generationCost":
			return m.stats_generation_cost({}, options);
		case "hookTime":
			return m.stats_hook_time({}, options);
		case "queue":
			return m.stats_queue({}, options);
		case "modelTime":
			return m.stats_model_time({}, options);
		case "toolTime":
			return m.stats_tool_time({}, options);
		case "unsplitTime":
			return m.stats_unsplit_time({}, options);
		case "otherTime":
			return m.stats_other_time({}, options);
		case "calls":
			return m.stats_calls({}, options);
		case "tools":
			return m.stats_tools({}, options);
		case "ttft":
			return m.stats_ttft({}, options);
		case "tps":
			return m.stats_tps({}, options);
		case "retries":
			return m.stats_retries({}, options);
		case "cached":
			return m.stats_cached({}, options);
		case "input":
			return m.stats_input({}, options);
		case "output":
			return m.stats_output({}, options);
		case "cache":
			return m.stats_cache({}, options);
		case "context":
			return m.stats_context_usage({}, options);
		case "generations":
			return m.stats_generations({}, options);
		case "generationFailures":
			return m.stats_generation_failures({}, options);
		case "generationTime":
			return m.stats_generation_time({}, options);
		case "compaction":
			return m.stats_compaction({}, options);
		case "imageToText":
			return m.stats_image_to_text({}, options);
		case "failedCalls":
			return m.stats_failed_calls({}, options);
		case "toolErrors":
			return m.stats_tool_errors({}, options);
		case "hooks":
			return m.stats_hooks({}, options);
		case "hookFailures":
			return m.stats_hook_failures({}, options);
		case "hookBlocks":
			return m.stats_hook_blocks({}, options);
	}
}

</script>

{#snippet breakdownSection(title: string, section: StatsBreakdown)}
	<section aria-label={title}>
		<h4 class="mb-1.5 text-[11px] font-medium text-text-secondary">{title}</h4>
		{#if section.segments.length}
			<div class="flex h-1.5 gap-px overflow-hidden rounded-full" role="img" aria-label={section.segments.map((segment) => `${label(segment.key)} ${segment.value}`).join(", ")}>
				{#each section.segments as segment (segment.key)}
					<div class={`${toneClass(segment.tone)} min-w-0.5`} style={`width: ${segment.share}%;`}></div>
				{/each}
			</div>
			<div class="mt-1.5 flex flex-wrap gap-x-3 gap-y-1 text-[11px]">
				{#each section.segments as segment (segment.key)}
					<span class="inline-flex items-center gap-1.5 text-text-tertiary">
						<i aria-hidden="true" class={`h-1.5 w-1.5 rounded-full ${toneClass(segment.tone)}`}></i>{label(segment.key)}
						<span class="tabular-nums text-text-primary">{segment.value}</span>
					</span>
				{/each}
			</div>
		{/if}
		{#if section.facts.length}
			<dl class="mt-1.5 flex flex-wrap gap-x-3 gap-y-1 text-[11px]">
				{#each section.facts as fact (fact.key)}
					<div class="flex gap-1"><dt class="text-text-placeholder">{label(fact.key)}</dt><dd class="tabular-nums text-text-secondary">{fact.value}</dd></div>
				{/each}
			</dl>
		{/if}
	</section>
{/snippet}

<div class="space-y-4">
	{#if identity}
		<header class="min-w-0">
			<div class="flex min-w-0 items-center justify-between gap-3">
				<span class="min-w-0 truncate text-[13px] font-medium text-text-primary" title={identity.title}>{identity.name}</span>
				{#if identity.harness}
					<span class="tag"><HarnessIcon harness={identity.harness.kind} size={10} />{identity.harness.label}</span>
				{/if}
			</div>
			{#if identity.details.length}
				<p class="mt-0.5 truncate text-[11px] text-text-tertiary">{identity.details.join(" · ")}</p>
			{/if}
		</header>
	{/if}

	{#if view.totals.length}
		<dl class="grid gap-3" style={`grid-template-columns: repeat(${view.totals.length}, minmax(0, 1fr));`}>
			{#each view.totals as total (total.key)}
				<div class="flex min-w-0 flex-col-reverse gap-1">
					<dt class="truncate text-[10px] text-text-placeholder">{label(total.key)}</dt>
					<dd title={estimatedCost && total.key === "modelCost" ? `${total.value} · ${m.stats_cost_local_estimate({}, { locale })}` : total.value} class="truncate font-mono text-[16px] leading-none tabular-nums text-text-primary">{total.value}</dd>
				</div>
			{/each}
		</dl>
	{/if}

	{#if view.time}{@render breakdownSection(m.stats_time({}, { locale }), view.time)}{/if}
	{#if view.tokens}{@render breakdownSection(m.stats_token_usage({}, { locale }), view.tokens)}{/if}

	{#if view.models.length}
		<table class="w-full table-fixed text-[11px]">
			<thead class="text-[10px] text-text-placeholder">
				<tr>
					<th class="pb-1 text-left font-normal">{m.stats_models({}, { locale })}</th>
					<th class="w-14 pb-1 text-right font-normal">{m.stats_requests({}, { locale })}</th>
					<th class="w-14 pb-1 text-right font-normal">{m.stats_token_usage({}, { locale })}</th>
					{#if modelCostColumn}<th class="w-16 pb-1 text-right font-normal">{m.stats_cost({}, { locale })}</th>{/if}
				</tr>
			</thead>
			<tbody class="tabular-nums">
				{#each view.models as row (row.key)}
					<tr>
						<td class="truncate py-0.5 text-text-secondary" title={row.key}>{modelName(row.provider, row.model)}</td>
						<td class="py-0.5 text-right text-text-tertiary">{row.calls}</td>
						<td class="py-0.5 text-right text-text-primary">{row.tokens}</td>
						{#if modelCostColumn}<td class="py-0.5 text-right text-text-primary">{row.cost}</td>{/if}
					</tr>
				{/each}
			</tbody>
		</table>
	{/if}

	{#if view.generations.length}
		<table class="w-full table-fixed text-[11px]">
			<thead class="text-[10px] text-text-placeholder">
				<tr>
					<th class="pb-1 text-left font-normal">{m.stats_generations({}, { locale })}</th>
					<th class="w-14 pb-1 text-right font-normal">{m.stats_requests({}, { locale })}</th>
					{#if generationCostColumn}<th class="w-16 pb-1 text-right font-normal">{m.stats_cost({}, { locale })}</th>{/if}
				</tr>
			</thead>
			<tbody class="tabular-nums">
				{#each view.generations as row (row.key)}
					<tr>
						<td class="py-0.5" title={row.model}>
							<div class="flex min-w-0 items-baseline gap-1">
								<span class="truncate text-text-secondary">{generationTitles?.get(row.model) || row.model}</span>
								{#if generationKind(row.category)}<span class="shrink-0 text-text-placeholder">{`· ${generationKind(row.category)}`}</span>{/if}
							</div>
						</td>
						<td class="py-0.5 text-right text-text-tertiary">{row.count}</td>
						{#if generationCostColumn}<td class="py-0.5 text-right text-text-primary">{row.cost}</td>{/if}
					</tr>
				{/each}
			</tbody>
		</table>
	{/if}

	{#if hookRows.length}
		<table class="w-full table-fixed text-[11px]">
			<thead class="text-[10px] text-text-placeholder">
				<tr>
					<th class="pb-1 text-left font-normal">{m.stats_hooks({}, { locale })}</th>
					<th class="w-24 pb-1 text-right font-normal">{m.stats_hook_result({}, { locale })}</th>
					<th class="w-14 pb-1 text-right font-normal">{m.stats_time({}, { locale })}</th>
				</tr>
			</thead>
			<tbody class="tabular-nums">
				{#each hookRows as row (row.key)}
					<tr title={row.error ? `${row.path}\n${row.error}` : row.path}>
						<td class="truncate py-0.5 text-text-secondary">{row.name}</td>
						<td class={`py-0.5 text-right ${row.failed ? "text-warning-soft/85" : "text-text-tertiary"}`}>{row.results.map(hookResult).join(" · ")}</td>
						<td class="py-0.5 text-right text-text-primary">{row.duration}</td>
					</tr>
				{/each}
			</tbody>
		</table>
		{#if hooksHref}
			<a href={hooksHref} class="-mt-2 block text-right text-[10px] text-text-placeholder transition-colors hover:text-text-secondary">{m.stats_hook_logs({}, { locale })} ↗</a>
		{/if}
	{/if}

	{#if timeline}<StatsTimeline {timeline} count={timelineCount} {label} {modelName} />{/if}

	{#if view.extra.length}
		<dl class="space-y-1.5 border-t border-border-subtle pt-3">
			{#each view.extra as extra (extra.key)}
				<div class="flex min-w-0 items-baseline justify-between gap-3">
					<dt class="min-w-0 truncate text-text-tertiary">{label(extra.key)}</dt>
					<dd class="shrink-0 tabular-nums text-text-primary">{extra.value}</dd>
				</div>
			{/each}
		</dl>
	{/if}

</div>
