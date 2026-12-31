<script lang="ts">
import { CONTRIBUTIONS_UPDATED_EVENT } from "@cohub/protocol";
import type { Gift } from "@neta-art/cohub";
import { Check, ChevronRight, Copy, Loader2 } from "lucide-svelte";
import { untrack } from "svelte";
import { announceBillingChange } from "#lib/features/billing/refresh.ts";
import { sentGifts } from "#lib/features/settings/account-data.ts";
import { formatCurrency, formatDate } from "#lib/i18n/format.ts";
import type { Locale } from "#lib/i18n/locale.ts";
import { m } from "#lib/paraglide/messages.js";
import { sdk } from "#lib/sdk.ts";

const {
	locale,
	initialOpen = false,
}: { locale: Locale; initialOpen?: boolean } = $props();
let open = $state(untrack(() => initialOpen));

let copiedId = $state<string | null>(null);
let reclaiming = $state<string | null>(null);
let failedId = $state<string | null>(null);
let overrides = $state.raw<Record<string, Gift>>({});

const items = $derived(
	sentGifts.items.map((gift) => overrides[gift.id] ?? gift),
);

function money(value: number) {
	return formatCurrency(value, "USD", {
		locale,
		minimumFractionDigits: 0,
		maximumFractionDigits: Number.isInteger(value) ? 0 : 2,
	});
}

const person = (gift: Gift) =>
	gift.recipient
		? gift.recipient.username
			? `@${gift.recipient.username}`
			: gift.recipient.displayName
		: null;

function status(gift: Gift) {
	switch (gift.state) {
		case "available":
			return m.gift_status_available({}, { locale });
		case "claimed":
			return person(gift)
				? m.gift_status_claimed_by({ name: person(gift) ?? "" }, { locale })
				: m.gift_status_claimed({}, { locale });
		case "reclaimed":
			return m.gift_status_reclaimed({}, { locale });
		case "refunded":
			return m.gift_status_refunded({}, { locale });
		case "pending":
			return m.gift_status_pending({}, { locale });
	}
}

async function copy(gift: Gift) {
	if (!gift.url) return;
	await navigator.clipboard.writeText(gift.url).catch(() => undefined);
	copiedId = gift.id;
	setTimeout(() => {
		if (copiedId === gift.id) copiedId = null;
	}, 1_600);
}

async function reclaim(gift: Gift) {
	if (reclaiming) return;
	reclaiming = gift.id;
	failedId = null;
	try {
		overrides = { ...overrides, [gift.id]: await sdk.gifts.reclaim(gift.id) };
		announceBillingChange();
	} catch {
		failedId = gift.id;
	} finally {
		reclaiming = null;
	}
}

$effect(() => {
	if (!open) return;
	untrack(() => void sentGifts.load());
	return sdk.onUserEvent((event) => {
		if (
			event.type === CONTRIBUTIONS_UPDATED_EVENT &&
			event.payload.stream === "gifts"
		)
			void sentGifts.refresh();
	});
});
</script>

<section id="cards" class="py-5" aria-labelledby="sent-gifts-heading">
	<div class="flex flex-wrap items-center justify-between gap-3">
		<h2 id="sent-gifts-heading" class="text-[13px] font-medium text-text-primary">
			<button type="button" class="flex min-h-9 items-center gap-1.5" aria-expanded={open} onclick={() => (open = !open)}>
				<ChevronRight class="h-3.5 w-3.5 text-text-secondary {open ? 'rotate-90' : ''}" aria-hidden="true" />
				{m.gift_sent_heading({}, { locale })}
			</button>
		</h2>
		<a href="/gifts" class="primary-key h-8 px-3 text-[12px]">{m.gift_send_action({}, { locale })}</a>
	</div>

	{#if open}{@render list()}{/if}
</section>

{#snippet list()}
	{#if sentGifts.loading && items.length === 0}
		<div class="mt-4 flex flex-col gap-2" aria-busy="true">
			{#each [0, 1, 2] as index (index)}<div class="h-12 rounded-[6px] bg-bg-hover-strong"></div>{/each}
		</div>
	{:else if sentGifts.error && items.length === 0}
		<p class="mt-4 text-[12px] text-error-soft">{m.billing_load_failed({}, { locale })}</p>
	{:else if items.length === 0}
		<p class="mt-4 text-[13px] leading-5 text-text-tertiary">{m.gift_sent_empty({}, { locale })}</p>
	{:else}
		<ul class="mt-3 flex flex-col">
			{#each items as gift (gift.id)}
				<li class="flex flex-wrap items-center gap-x-4 gap-y-2 border-b border-border-subtle py-3 last:border-b-0">
					<span class="w-16 shrink-0 text-[14px] font-semibold tabular-nums {gift.state === 'reclaimed' || gift.state === 'refunded' ? 'text-text-tertiary' : 'text-text-primary'}">{money(gift.amountUsd)}</span>
					<span class="min-w-36 flex-1">
						<span class="block truncate text-[12px] text-text-primary">{gift.kind === "direct" ? m.gift_to({ name: person(gift) ?? "" }, { locale }) : m.gift_as_link({}, { locale })}{#if gift.message}<span class="text-text-tertiary"> · {gift.message}</span>{/if}</span>
						<span class="mt-0.5 block text-[11px] text-text-tertiary">{status(gift)} · {formatDate(gift.createdAt, locale)}</span>
					</span>
					{#if gift.state === "available"}
						<span class="ml-auto flex shrink-0 items-center gap-1.5">
							{#if gift.url}
								<button type="button" class="secondary-key h-7 gap-1 px-2.5 text-[11px]" onclick={() => copy(gift)}>
									{#if copiedId === gift.id}<Check class="h-3 w-3" aria-hidden="true" />{m.gift_copied({}, { locale })}{:else}<Copy class="h-3 w-3" aria-hidden="true" />{m.gift_copy({}, { locale })}{/if}
								</button>
							{/if}
							<button type="button" class="h-7 rounded-[5px] px-2.5 text-[11px] text-text-tertiary transition-colors hover:bg-bg-hover hover:text-text-secondary disabled:opacity-55" disabled={reclaiming !== null} onclick={() => reclaim(gift)}>
								{#if reclaiming === gift.id}<Loader2 class="inline h-3 w-3 animate-spin motion-reduce:animate-none" aria-hidden="true" />{/if}
								{m.gift_reclaim({}, { locale })}
							</button>
						</span>
					{/if}
					{#if failedId === gift.id}<span class="w-full text-[11px] text-error-soft" role="alert">{m.gift_error_failed({}, { locale })}</span>{/if}
				</li>
			{/each}
		</ul>
		{#if sentGifts.hasMore}
			<button type="button" class="mt-3 text-[12px] text-text-tertiary hover:text-text-secondary" disabled={sentGifts.loadingMore} onclick={() => sentGifts.loadMore()}>{m.gift_load_more({}, { locale })}</button>
		{/if}
	{/if}
{/snippet}
