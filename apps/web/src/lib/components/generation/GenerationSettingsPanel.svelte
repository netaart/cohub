<script lang="ts">
import type { PublicGenerationDeclaration } from "@cohub/protocol/generation";
import { ChevronRight } from "lucide-svelte";
import { minuteClock } from "#lib/clock.svelte.ts";
import OfferBadge from "#lib/components/pricing/OfferBadge.svelte";
import type { GenerationEstimate } from "#lib/generation/generation-estimate.svelte.ts";
import {
	advancedGenerationParameters,
	featuredGenerationParameters,
	parseGenerationParameterChoice,
} from "#lib/generation/generation-parameters.ts";
import { generationCategoryKey } from "#lib/generation-model-catalog.ts";
import { getLocale } from "#lib/i18n/locale.svelte.ts";
import {
	formatGenerationEstimate,
	formatQuotaAmount,
	liveOffer,
} from "#lib/model-pricing.ts";
import { m } from "#lib/paraglide/messages.js";
import { billingQuotasStore } from "#lib/stores/billing-quotas.svelte.ts";
import AspectRatioIcon from "./AspectRatioIcon.svelte";
import GenerationCategoryIcon from "./GenerationCategoryIcon.svelte";
import GenerationParameterFields from "./GenerationParameterFields.svelte";
import {
	generationInputSummary,
	generationParameterLabel,
	generationRatioValue,
} from "./generation-labels.ts";

const {
	model,
	parameters,
	count,
	customized,
	estimate,
	onchange,
	oncount,
	onreset,
	onchangemodel,
}: {
	model: PublicGenerationDeclaration;
	parameters: Readonly<Record<string, unknown>>;
	count: number;
	customized?: boolean;
	estimate?: GenerationEstimate;
	onchange: (name: string, value: unknown) => void;
	oncount: (count: number) => void;
	onreset: () => void;
	onchangemodel: () => void;
} = $props();

const COUNT_CHOICES = [1, 2, 4, 6, 8];

const locale = $derived(getLocale());
const featured = $derived(featuredGenerationParameters(model, parameters));
const advanced = $derived(advancedGenerationParameters(model, parameters));
const offer = $derived(liveOffer(model.offer, minuteClock.now));
const quota = $derived.by(() => {
	if (!model.quota) return "";
	const balance = billingQuotasStore.balance(model.quota.tokenType);
	return balance === null
		? ""
		: m.pricing_quota_left(
				{ amount: formatQuotaAmount(balance, model.quota.parameter, locale) },
				{ locale },
			);
});
const price = $derived(formatGenerationEstimate(estimate, locale));
const resettable = $derived(
	count > 1 ||
		(customized ??
			Object.values(parameters).some((value) => value !== undefined)),
);
const countLabel = $derived(m.generation_settings_count({}, { locale }));
</script>

<div class="settings">
	<button type="button" class="model-card group" onclick={onchangemodel}>
		<span class="flex h-9 w-9 shrink-0 items-center justify-center rounded-[10px] bg-bg-subtle text-text-secondary">
			<GenerationCategoryIcon category={generationCategoryKey(model)} class="h-4 w-4" />
		</span>
		<span class="min-w-0 flex-1 text-left">
			<span class="flex min-w-0 items-center gap-1.5">
				<span class="truncate text-[13px] font-medium text-text-primary">{model.title?.trim() || model.model}</span>
				{#if offer}<OfferBadge {offer} />{/if}
			</span>
			<span class="block truncate text-[11px] tabular-nums text-text-tertiary">
				{[generationInputSummary(model, locale), quota].filter(Boolean).join(" · ")}
				{#if price}
					<span class="transition-opacity" class:opacity-50={estimate?.refreshing}>
						<span class="opacity-40">·</span>
						<span class="text-text-secondary" aria-label={m.generation_estimate_label({ amount: price.amount }, { locale })}>{price.amount}</span>
						{#if price.list}<s class="text-text-placeholder">{price.list}</s>{/if}
					</span>
				{/if}
			</span>
		</span>
		<span class="flex shrink-0 items-center gap-0.5 text-[12px] text-text-tertiary transition-colors group-hover:text-text-primary">
			{m.generation_settings_change_model({}, { locale })}
			<ChevronRight class="h-3.5 w-3.5" />
		</span>
	</button>

	{#each featured as parameter (parameter.name)}
		{@const options = [
			...(parameter.spec.default === undefined ? [{ value: "", label: m.board_auto({}, { locale }) }] : []),
			...parameter.choices,
		]}
		{@const label = generationParameterLabel(parameter.name, locale)}
		{@const shaped = options.some((option) => generationRatioValue(parameter.name, option.value) !== null)}
		<section>
			<div class="mb-1.5 text-[12px] text-text-tertiary" title={parameter.spec.description}>{label}</div>
			<div class="choices" class:choices--shaped={shaped} role="radiogroup" aria-label={label}>
				{#each options as option (option.value)}
					{@const ratio = generationRatioValue(parameter.name, option.value)}
					<button
						type="button"
						class="choice"
						role="radio"
						aria-checked={option.value === parameter.value}
						onclick={() => onchange(parameter.name, parseGenerationParameterChoice(parameter.spec, option.value))}
					>
						{#if shaped}
							{#if ratio !== null}
								<AspectRatioIcon {ratio} size={16} />
							{:else}
								<span class="h-4 w-4 rounded-[3px] border-[1.5px] border-dashed border-current opacity-70" aria-hidden="true"></span>
							{/if}
						{/if}
						<span class="truncate">{option.label}</span>
					</button>
				{/each}
			</div>
		</section>
	{/each}

	<section>
		<div class="mb-1.5 text-[12px] text-text-tertiary">{countLabel}</div>
		<div class="choices" role="radiogroup" aria-label={countLabel}>
			{#each COUNT_CHOICES as choice (choice)}
				<button type="button" class="choice" role="radio" aria-checked={choice === count} onclick={() => oncount(choice)}>
					{choice}
				</button>
			{/each}
		</div>
	</section>

	{#if advanced.length > 0}
		<div class="border-t border-border-subtle/70 pt-2">
			<GenerationParameterFields entries={advanced} {parameters} {onchange} />
		</div>
	{/if}

	{#if resettable}
		<button type="button" class="self-end text-[12px] text-text-tertiary transition-colors hover:text-text-primary" onclick={onreset}>
			{m.generation_settings_reset({}, { locale })}
		</button>
	{/if}
</div>

<style>
	.settings {
		display: flex;
		flex-direction: column;
		gap: 14px;
	}
	.model-card {
		display: flex;
		align-items: center;
		gap: 10px;
		border-radius: 14px;
		background: var(--bg-surface);
		padding: 9px 12px 9px 9px;
		transition: background-color 150ms;
	}
	.model-card:hover {
		background: var(--bg-surface-hover);
	}
	.choices {
		display: flex;
		flex-wrap: wrap;
		gap: 4px;
	}
	.choice {
		display: flex;
		min-width: 44px;
		height: 32px;
		flex: 1 0 auto;
		max-width: 100%;
		align-items: center;
		justify-content: center;
		gap: 6px;
		border-radius: 9px;
		background: var(--bg-surface);
		padding: 0 10px;
		font-size: 12px;
		font-variant-numeric: tabular-nums;
		color: var(--text-tertiary);
		box-shadow: inset 0 0 0 1px transparent;
		transition:
			color 150ms,
			background-color 150ms,
			box-shadow 150ms;
	}
	.choice:hover {
		color: var(--text-primary);
	}
	.choice[aria-checked="true"] {
		background: var(--bg-surface-hover);
		color: var(--text-primary);
		box-shadow: inset 0 0 0 1.5px var(--text-secondary);
	}
	.choice:focus-visible {
		outline: none;
		box-shadow: inset 0 0 0 1.5px var(--brand);
	}
	.choices--shaped .choice {
		height: 54px;
		min-width: 50px;
		flex: 0 0 auto;
		flex-direction: column;
		gap: 4px;
		font-size: 11.5px;
	}
	@media (pointer: coarse) {
		.choice {
			height: 38px;
			font-size: 13px;
		}
	}
</style>
