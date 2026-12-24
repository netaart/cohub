<script lang="ts">
import { formatCurrency } from "#lib/i18n/format.ts";
import type { Locale } from "#lib/i18n/locale.ts";
import { m } from "#lib/paraglide/messages.js";

const {
	amountUsd,
	from,
	message,
	locale,
	muted = false,
}: {
	amountUsd: number | null;
	from: string | null;
	message: string | null;
	locale: Locale;
	muted?: boolean;
} = $props();

const amount = $derived(
	amountUsd === null
		? "—"
		: formatCurrency(amountUsd, "USD", {
				locale,
				minimumFractionDigits: 0,
				maximumFractionDigits: Number.isInteger(amountUsd) ? 0 : 2,
			}),
);
</script>

<figure class="face" class:muted>
	<div class="flex items-start justify-between gap-4">
		<span class="text-[13px] font-semibold tracking-tight">Cohub</span>
		<span class="text-[12px] opacity-80">{m.gift_card_label({}, { locale })}</span>
	</div>
	{#if message}
		<blockquote class="mt-auto line-clamp-3 text-[15px] leading-[1.4] break-words">{message}</blockquote>
	{/if}
	<figcaption class="flex items-end justify-between gap-4" class:mt-auto={!message} class:mt-4={!!message}>
		<span class="amount">{amount}</span>
		{#if from}<span class="min-w-0 truncate pb-1.5 text-right text-[13px] opacity-85">{m.gift_card_from({ name: from }, { locale })}</span>{/if}
	</figcaption>
</figure>

<style>
	.face {
		display: flex;
		flex-direction: column;
		aspect-ratio: 1.6;
		width: 100%;
		min-height: 200px;
		padding: clamp(18px, 4%, 28px);
		border-radius: 12px;
		background: var(--brand);
		color: var(--brand-contrast-fg);
		transition:
			opacity 200ms ease,
			filter 200ms ease;
	}
	.face.muted {
		opacity: 0.55;
		filter: saturate(0.3);
	}
	.amount {
		font-size: clamp(44px, 9vw, 72px);
		font-weight: 600;
		line-height: 0.95;
		letter-spacing: -0.04em;
		font-variant-numeric: tabular-nums;
	}
	@media (prefers-reduced-motion: reduce) {
		.face {
			transition: none;
		}
	}
</style>
