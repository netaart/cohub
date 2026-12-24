<script lang="ts">
import type { HostBridgeResult } from "@neta-art/cohub/host-bridge";
import { onMount } from "svelte";
import { callHost } from "#lib/host-bridge.ts";
import type { Locale } from "#lib/i18n/locale.ts";
import { m } from "#lib/paraglide/messages.js";
import type { PurchaseFocus } from "./product.ts";

const { locale, focus }: { locale: Locale; focus: PurchaseFocus } = $props();
let products = $state.raw<HostBridgeResult<"billing.products">>([]);
let busy = $state(false);
let message = $state("");
const families = $derived<PurchaseFocus[]>(
	focus === "packs" ? ["packs", "plans"] : ["plans", "packs"],
);

async function load() {
	busy = true;
	message = "";
	try {
		products = await callHost("billing.products", undefined, {
			timeoutMs: 45_000,
		});
	} catch {
		products = [];
	} finally {
		busy = false;
	}
}

async function pay(sku?: string) {
	if (busy) return;
	busy = true;
	message = "";
	const options = { timeoutMs: 10 * 60_000 };
	try {
		const result = sku
			? await callHost("billing.purchase", { sku }, options)
			: await callHost("billing.restore", undefined, options);
		const notices = {
			purchased: m.apple_purchase_success({}, { locale }),
			restored: m.apple_restore_success({}, { locale }),
			empty: m.apple_restore_empty({}, { locale }),
			pending: m.apple_purchase_pending({}, { locale }),
			conflict: m.apple_purchase_conflict({}, { locale }),
			manage: m.apple_purchase_manage({}, { locale }),
			rejected: m.apple_purchase_rejected({}, { locale }),
			canceled: "",
		};
		message = notices[result];
	} catch {
		message = m.apple_purchase_unavailable({}, { locale });
	} finally {
		busy = false;
	}
}

onMount(() => {
	void load();
});
</script>

<div class="flex flex-col gap-4 py-4 text-left text-[13px] text-text-primary" aria-busy={busy}>
	{#each families as family (family)}
		{@const items = products.filter((product) => (product.months === null) === (family === "packs"))}
		{#if items.length}
			<section>
				<h3 class="font-medium">{family === "plans" ? m.purchase_family_plans({}, { locale }) : m.purchase_family_packs({}, { locale })}</h3>
				<ul class="divide-y divide-border-subtle">
					{#each items as item (item.sku)}
						<li class="flex items-center gap-3 py-2">
							<div class="min-w-0 flex-1">
								<div>{item.name}</div>
								<p class="text-[12px] text-text-secondary">{item.description}</p>
								{#if item.months}
									<p class="text-[12px] text-text-secondary">{item.months === 12 ? m.purchase_renews_yearly({ amount: item.price }, { locale }) : m.purchase_renews_monthly({ amount: item.price }, { locale })}</p>
								{/if}
							</div>
							<button type="button" class="secondary-key min-h-11 shrink-0 px-3 tabular-nums" disabled={busy || !item.purchasable} aria-label={`${item.name} ${item.price}`} onclick={() => pay(item.sku)}>{item.price}</button>
						</li>
					{/each}
				</ul>
			</section>
		{/if}
	{/each}
	{#if !products.length && !busy}
		<div class="flex items-center justify-between gap-2">
			<span>{m.apple_purchase_unavailable({}, { locale })}</span>
			<button type="button" class="secondary-key min-h-10 shrink-0 px-3" onclick={load}>{m.common_retry({}, { locale })}</button>
		</div>
	{/if}
	<p role="status" class="empty:hidden">{busy ? m.common_loading({}, { locale }) : message}</p>
	<div class="flex flex-wrap items-center gap-x-4 text-[12px] text-text-secondary underline-offset-2">
		<button type="button" class="min-h-10 underline" disabled={busy} onclick={() => pay()}>{m.apple_restore({}, { locale })}</button>
		<a class="inline-flex min-h-10 items-center underline" href="https://apps.apple.com/account/subscriptions" target="_blank" rel="noopener noreferrer">{m.apple_manage({}, { locale })}</a>
		<a class="inline-flex min-h-10 items-center underline" href={locale === "zh-CN" ? "/zh/legal/privacy-policy" : "/legal/privacy-policy"}>{m.landing_footer_privacy({}, { locale })}</a>
		<a class="inline-flex min-h-10 items-center underline" href="https://www.apple.com/legal/internet-services/itunes/dev/stdeula/" target="_blank" rel="noopener noreferrer">{m.landing_footer_terms({}, { locale })}</a>
	</div>
</div>
