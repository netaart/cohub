<script lang="ts">
import type { Icon as LucideIcon } from "lucide-svelte";
import { minuteClock } from "#lib/clock.svelte.ts";
import AspectRatioIcon from "#lib/components/generation/AspectRatioIcon.svelte";
import { generationRatioValue } from "#lib/components/generation/generation-labels.ts";
import OfferBadge from "#lib/components/pricing/OfferBadge.svelte";
import type { GenerationEstimate } from "#lib/generation/generation-estimate.svelte.ts";
import { featuredGenerationParameters } from "#lib/generation/generation-parameters.ts";
import { getLocale } from "#lib/i18n/locale.svelte.ts";
import { useNarrowShell } from "#lib/layout/compact-shell.svelte.ts";
import { formatGenerationEstimate, liveOffer } from "#lib/model-pricing.ts";
import { m } from "#lib/paraglide/messages.js";
import ComposerModelTrigger from "./ComposerModelTrigger.svelte";
import type { ComposerGeneration } from "./composer-generation.ts";

let {
	generation,
	estimate,
	icon,
	disabled = false,
	expanded = false,
	element = $bindable(null),
	onclick,
}: {
	generation: ComposerGeneration;
	estimate?: GenerationEstimate;
	icon?: typeof LucideIcon;
	disabled?: boolean;
	expanded?: boolean;
	element?: HTMLButtonElement | null;
	onclick: () => void;
} = $props();

const locale = $derived(getLocale());
const narrow = $derived(useNarrowShell());
const price = $derived(formatGenerationEstimate(estimate, locale));
const summaryValues = $derived(narrow && price ? 1 : 2);
const model = $derived(generation.model);
const title = $derived(
	model ? model.title?.trim() || model.model : m.composer_model({}, { locale }),
);
const summary = $derived.by(() => {
	if (!model) return [];
	return featuredGenerationParameters(model, generation.parameters)
		.filter((parameter) => parameter.name !== "operation" && parameter.value)
		.filter(
			(parameter, index) =>
				index === 0 || generation.parameters[parameter.name] !== undefined,
		)
		.slice(0, summaryValues)
		.map((parameter) => ({
			name: parameter.name,
			label:
				parameter.choices.find((choice) => choice.value === parameter.value)
					?.label ?? parameter.value,
			ratio: generationRatioValue(parameter.name, parameter.value),
		}));
});
const offer = $derived(model ? liveOffer(model.offer, minuteClock.now) : null);
const count = $derived(
	generation.count > 1
		? m.generation_count_short({ count: generation.count }, { locale })
		: "",
);
</script>

<ComposerModelTrigger
	bind:element
	{icon}
	label={title}
	ariaLabel={[
		m.generation_settings({}, { locale }),
		title,
		...summary.map((item) => item.label),
		count,
		price ? m.generation_estimate_label({ amount: price.amount }, { locale }) : "",
	].filter(Boolean).join(" · ")}
	loading={generation.loading && !model}
	{disabled}
	{expanded}
	{onclick}
>
	{#snippet trailing()}
		{#if offer && !narrow}<OfferBadge {offer} />{/if}
		{#each summary as item (item.name)}
			<span class="flex shrink-0 items-center gap-0.5 text-[10px] leading-none tabular-nums text-text-placeholder/80 transition-colors group-hover:text-text-placeholder" aria-hidden="true">
				<span class="opacity-40">·</span>
				{#if item.ratio !== null}<AspectRatioIcon ratio={item.ratio} size={10} />{/if}
				<span>{item.label}</span>
			</span>
		{/each}
		{#if count}
			<span class="flex shrink-0 items-center gap-0.5 text-[10px] leading-none tabular-nums text-text-placeholder/80 transition-colors group-hover:text-text-placeholder" aria-hidden="true">
				<span class="opacity-40">·</span>
				<span>{count}</span>
			</span>
		{/if}
		{#if price}
			<span class="flex shrink-0 items-center gap-0.5 text-[10px] leading-none tabular-nums text-text-placeholder/80 transition-[color,opacity] group-hover:text-text-placeholder" class:opacity-50={estimate?.refreshing} aria-hidden="true">
				<span class="opacity-40">·</span>
				<span>{price.amount}</span>
			</span>
		{/if}
	{/snippet}
</ComposerModelTrigger>
