<script lang="ts">
import type { BillingCatalogProduct } from "@neta-art/cohub";
import { AlertCircle, ChevronUp } from "lucide-svelte";
import Dialog from "#lib/components/Dialog.svelte";
import Segmented from "#lib/components/Segmented.svelte";
import { storefront } from "#lib/features/billing/storefront.svelte.ts";
import { formatDateTime } from "#lib/i18n/format.ts";
import type { Locale } from "#lib/i18n/locale.ts";
import { m } from "#lib/paraglide/messages.js";
import ApplePurchases from "./ApplePurchases.svelte";
import CheckoutSummary from "./CheckoutSummary.svelte";
import { formatMoney } from "./format.ts";
import ProductCard from "./ProductCard.svelte";
import {
	bestYearlySavingsPercent,
	isRecommended,
	type PurchaseFocus,
	recommendedPack,
} from "./product.ts";
import type { PurchaseFlow } from "./purchase.svelte.ts";
import { onBillingChange } from "./refresh.ts";

const {
	flow,
	locale,
	signedIn,
	focus,
	density = "page",
	ctaLabel,
	onbuy,
}: {
	flow: PurchaseFlow;
	locale: Locale;
	signedIn: boolean;
	/** Which family leads. The other is one tap away, never hidden. */
	focus: PurchaseFocus;
	/** `page` for full routes, `sheet` inside a dialog. */
	density?: "page" | "sheet";
	ctaLabel?: string;
	onbuy: () => void;
} = $props();

// Local so the user can browse the other family; follows the prop when the
// surface changes what it wants to lead with.
let family = $state<PurchaseFocus>("plans");
let summaryOpen = $state(false);

$effect(() => {
	family = focus;
});

const view = $derived(flow.view);
const plans = $derived(flow.plans);
const packs = $derived(flow.packs);
const hasPlans = $derived(
	(view?.monthlyPlans.length ?? 0) + (view?.yearlyPlans.length ?? 0) > 0,
);
const hasPacks = $derived(packs.length > 0);
/** Catalog not in yet: keep the loaded geometry so the page does not move when it lands. */
const pending = $derived(!view && !flow.loadError);
const showTabs = $derived(hasPlans && hasPacks);
const products = $derived<BillingCatalogProduct[]>(
	family === "packs" ? packs : plans,
);
const yearlySavings = $derived(
	view ? bestYearlySavingsPercent(view.yearlyPlans, view.monthlyPlans) : null,
);
const recommendedPackKey = $derived(recommendedPack(packs)?.key ?? null);
const compact = $derived(density === "sheet");
const recovery = $derived(flow.recoverySubscription?.renewalRecovery);
let endingConfirmation = $state<string | null>(null);
let needsRecheck = $state(false);
let recoveryNow = $state(Date.now());
const recoveryExpired = $derived(
	Boolean(
		recovery?.effectiveEndsAt &&
			Date.parse(recovery.effectiveEndsAt) <= recoveryNow,
	),
);
$effect(() => {
	const deadline = recovery?.effectiveEndsAt
		? Date.parse(recovery.effectiveEndsAt)
		: null;
	recoveryNow = Date.now();
	if (deadline === null || deadline <= Date.now()) return;
	const timer = setTimeout(
		() => {
			recoveryNow = Date.now();
		},
		Math.min(2_147_483_647, deadline - Date.now()),
	);
	return () => clearTimeout(timer);
});

const processing = $derived(
	recovery?.state === "closing" ||
		recoveryExpired ||
		flow.renewalPaymentPending ||
		Boolean(flow.endingSubscriptionId),
);
const recoveringPlan = $derived(
	family === "plans" && (processing || Boolean(recovery)),
);
const currentLabel = $derived(
	processing
		? m.billing_recovery_processing({}, { locale })
		: recovery?.state === "grace"
			? m.billing_recovery_pending({}, { locale })
			: undefined,
);
$effect(() => {
	if (!processing) {
		needsRecheck = false;
		return;
	}
	let checks = 0;
	let checking = false;
	const timer = setInterval(() => {
		if (flow.recoveryLoading || checking) return;
		checking = true;
		void flow.load({ force: true }).finally(() => {
			checking = false;
		});
		if (++checks >= 5) {
			clearInterval(timer);
			needsRecheck = true;
		}
	}, 2000);
	return () => clearInterval(timer);
});

$effect(() => {
	const refresh = () => {
		void flow.restoreRenewalIntent().catch(() => {
			needsRecheck = true;
		});
	};
	return onBillingChange(refresh);
});

function switchFamily(next: PurchaseFocus) {
	if (family === next) return;
	family = next;
	flow.selectedKey = null;
	flow.ensureSelection(next);
}

function select(product: BillingCatalogProduct) {
	flow.select(product);
}
</script>

{#if storefront() === "loading"}
	<p role="status">{m.common_loading({}, { locale })}</p>
{:else if storefront() === "unavailable"}
	<p role="status">{m.apple_purchase_update({}, { locale })}</p>
{:else if storefront() === "apple"}
	{#if signedIn}
		<ApplePurchases {focus} {locale} />
	{:else}
		<button type="button" class="primary-key min-h-11 px-4" onclick={onbuy}>{m.access_sign_in({}, { locale })}</button>
	{/if}
{:else}
<div class="panel" class:compact class:recovering={recoveringPlan}>
	<div class="catalog">
    {#if flow.recoveryNotice}<p class="recovery" role="status">{flow.recoveryNotice}</p>{/if}
    {#if recovery || flow.endingSubscriptionId || flow.renewalPaymentPending}
      <section class="recovery" aria-live="polite">
        <strong>{processing ? needsRecheck ? m.billing_recovery_refresh_failed({}, { locale }) : m.billing_recovery_closing({}, { locale }) : m.billing_recovery_grace({}, { locale })}</strong>
        {#if !processing}
          <p>{m.billing_recovery_grace_detail({ date: recovery?.effectiveEndsAt ? formatDateTime(recovery.effectiveEndsAt, locale) : "" }, { locale })}</p>
        {/if}
        <div class="recovery-actions">
          {#if !processing && recovery?.payInvoice.allowed}
            <button type="button" class="primary-key" disabled={flow.recoveryLoading} onclick={() => flow.payRenewal()}>{m.billing_recovery_pay({}, { locale })}</button>
          {/if}
          {#if !processing && recovery?.endRecovery.allowed}
            <button type="button" class="secondary-key" disabled={flow.recoveryLoading} onclick={() => { switchFamily("plans"); endingConfirmation = flow.recoverySubscription?.id ?? null; }}>{m.billing_recovery_resubscribe({}, { locale })}</button>
          {/if}
          {#if needsRecheck || flow.error || flow.loadError}
            {#if flow.error || flow.loadError}<p>{m.billing_recovery_refresh_failed({}, { locale })}</p>{/if}
            <button type="button" class="link" disabled={flow.recoveryLoading || flow.loading} onclick={() => flow.load({ force: true, checkPayment: true })}>{m.billing_recovery_refresh({}, { locale })}</button>
          {/if}
        </div>
      </section>
    {/if}
		<div class="controls" class:pending>
			{#if showTabs || pending}
				<Segmented
					role="tablist"
					label={m.purchase_family_label({}, { locale })}
					value={family}
					options={[
						{ value: "plans", label: m.purchase_family_plans({}, { locale }), disabled: pending },
						{ value: "packs", label: m.purchase_family_packs({}, { locale }), disabled: pending },
					]}
					onchange={switchFamily}
				/>
			{:else}
				<span></span>
			{/if}
			{#if family === "plans" && (hasPlans || pending) && !processing}
				<Segmented
					label={m.purchase_billing_interval({}, { locale })}
					value={flow.interval}
					options={[
						{ value: "monthly", label: m.billing_monthly({}, { locale }), disabled: pending },
						{
							value: "yearly",
							label: m.billing_yearly({}, { locale }),
							disabled: pending || !flow.hasYearly,
							note: pending ? "−00%" : flow.hasYearly && yearlySavings ? `−${yearlySavings}%` : undefined,
						},
					]}
					onchange={(interval) => flow.setInterval(interval)}
				/>
			{/if}
		</div>

    {#if family === "packs" || !processing}
		{#if !view && flow.loadError}
			<div class="notice">
				<AlertCircle class="icon" aria-hidden="true" />
				<span>{flow.loadError}</span>
				<button type="button" onclick={() => flow.load({ force: true })}>{m.common_retry({}, { locale })}</button>
			</div>
		{:else if pending}
			<div class="grid" aria-busy="true">
				{#each [0, 1, 2] as i (i)}
					<div class="skeleton"></div>
				{/each}
			</div>
		{:else if products.length === 0}
			<p class="muted">{m.pricing_no_plans({}, { locale })}</p>
		{:else}
			<div class="grid" style:--count={products.length}>
				{#each products as product (product.key)}
					<ProductCard
						{product}
						{locale}
						{signedIn}
						selected={flow.selectedKey === product.key}
						recommended={product.kind === "plan" ? isRecommended(product, plans) : product.key === recommendedPackKey}
						current={view?.currentPlan?.key === product.key}
						{currentLabel}
						monthlyPlans={view?.monthlyPlans ?? []}
						variant={compact ? "compact" : "full"}
						onselect={select}
					/>
				{/each}
			</div>
		{/if}

		{#if family === "packs" && view?.hasPaidPlan === false && hasPlans}
			<p class="hint">
				{m.purchase_hint_plans_cheaper({}, { locale })}
				<button type="button" class="link" onclick={() => switchFamily("plans")}>{m.purchase_family_plans({}, { locale })} →</button>
			</p>
		{/if}
    {/if}
	</div>

 {#if !recoveringPlan}
	<div class="aside">
		{#if pending}
			<div class="skeleton summary" aria-hidden="true"></div>
		{:else}
			<CheckoutSummary {flow} {locale} {signedIn} {ctaLabel} {onbuy} />
		{/if}
	</div>
 {/if}

	{#if pending && !recoveringPlan}
		<div class="bar placeholder" aria-hidden="true">
			<div class="bar-toggle"><span class="bar-name">&nbsp;</span></div>
			<div class="bar-cta"></div>
		</div>
	{:else if flow.selected && !recoveringPlan}
		<div class="bar" class:open={summaryOpen}>
			<button type="button" class="bar-toggle" aria-expanded={summaryOpen} onclick={() => (summaryOpen = !summaryOpen)}>
				<span class="bar-name">{flow.selected.name}</span>
				<span class="bar-price">{formatMoney(flow.dueTodayUsd, locale)}</span>
				<ChevronUp class="icon" aria-hidden="true" />
			</button>
			{#if summaryOpen}
				<div class="bar-body">
					<CheckoutSummary {flow} {locale} {signedIn} {ctaLabel} {onbuy} />
				</div>
			{:else}
				<button type="button" class="bar-cta primary-key" disabled={flow.checkoutLoading || (signedIn && !flow.canBuy(flow.selected))} onclick={onbuy}>
					{ctaLabel ?? (flow.selected.kind === "plan" ? m.purchase_cta_subscribe({}, { locale }) : m.purchase_cta_add_balance({}, { locale }))}
				</button>
			{/if}
		</div>
	{/if}
</div>

<Dialog open={endingConfirmation !== null && endingConfirmation === flow.recoverySubscription?.id} onClose={() => { endingConfirmation = null; }} title={m.billing_recovery_resubscribe({}, { locale })} maxWidth="440px">
  <div class="p-4">
    <p class="text-sm text-text-secondary">{m.billing_recovery_end_confirm({}, { locale })}</p>
    <div class="mt-5 flex justify-end gap-3">
      <button type="button" class="secondary-key px-3 py-2 text-sm" onclick={() => { endingConfirmation = null; }}>{m.billing_recovery_keep_plan({}, { locale })}</button>
      <button type="button" class="primary-key px-3 py-2 text-sm" disabled={!recovery?.endRecovery.allowed || processing} onclick={() => { endingConfirmation = null; void flow.endRecovery(); }}>{m.billing_recovery_end_choose({}, { locale })}</button>
    </div>
  </div>
</Dialog>
{/if}

<style>
  .panel.recovering { grid-template-columns: 1fr; }
  .recovery { display: flex; flex-direction: column; gap: 8px; padding-bottom: 20px; font-size: 13px; }
  .recovery p { color: var(--text-secondary); line-height: 1.5; }
  .recovery-actions { display: flex; flex-wrap: wrap; gap: 8px; }
  .recovery-actions button { min-height: 44px; padding: 8px 12px; }
	.panel {
		display: grid;
		gap: 28px;
		grid-template-columns: minmax(0, 1fr);
	}
	@media (min-width: 960px) {
		.panel {
			grid-template-columns: minmax(0, 1fr) 280px;
			gap: 40px;
			align-items: start;
		}
		.compact {
			grid-template-columns: minmax(0, 1fr) 240px;
			gap: 24px;
		}
	}

	.catalog {
		display: flex;
		flex-direction: column;
		gap: 18px;
		min-width: 0;
	}
	.controls {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		justify-content: space-between;
		gap: 10px;
	}
	.controls.pending :global(.segmented-note) {
		visibility: hidden;
	}
	.grid {
		display: grid;
		gap: 14px;
		grid-template-columns: minmax(0, 1fr);
	}
	@media (min-width: 560px) {
		.grid {
			grid-template-columns: repeat(2, minmax(0, 1fr));
		}
	}
	@media (min-width: 1200px) {
		.panel:not(.compact) .grid {
			grid-template-columns: repeat(min(var(--count, 3), 3), minmax(0, 1fr));
		}
	}
	.compact .grid {
		gap: 10px;
	}

	/* Sized like the three monthly plan cards (2 and 3 benefits). */
	.skeleton {
		height: 245px;
		border-radius: 10px;
		background: var(--bg-hover-strong);
		animation: pulse 1.4s ease-in-out infinite;
	}
	.skeleton:last-child {
		height: 269px;
	}
	/* Matches the signed-out summary (288.5px, no code row). Auth is known only after hydration, so a signed-in
	   summary (321px + 16.5px code row) shifts the catalog ~32px on desktop (CLS ~0.0024). Padding for it would add
	   ~32px of blank space for every anonymous visitor, so this is intentional. */
	.skeleton.summary {
		height: 288.5px;
	}
	@keyframes pulse {
		50% {
			opacity: 0.55;
		}
	}
	@media (prefers-reduced-motion: reduce) {
		.skeleton {
			animation: none;
		}
	}

	.notice {
		display: flex;
		align-items: center;
		gap: 10px;
		padding: 12px 14px;
		border-radius: 8px;
		border: 1px solid var(--border-subtle);
		font-size: 12px;
		color: var(--text-secondary);
	}
	.notice :global(.icon) {
		color: var(--color-error);
	}
	.notice button {
		margin-left: auto;
		padding: 4px 10px;
		border-radius: 5px;
		border: 1px solid var(--border-subtle);
		font-size: 12px;
		cursor: pointer;
	}
	.muted {
		margin: 0;
		font-size: 12px;
		color: var(--text-tertiary);
	}
	.hint {
		margin: 0;
		font-size: 11.5px;
		color: var(--text-tertiary);
	}
	.link {
		color: var(--brand-muted-fg);
		cursor: pointer;
	}
	.link:hover {
		text-decoration: underline;
	}

	.aside {
		display: none;
	}
	@media (min-width: 960px) {
		.aside {
			display: block;
			position: sticky;
			top: 24px;
			padding: 20px;
			border-radius: 10px;
			border: 1px solid var(--border-subtle);
			background: var(--bg-content);
		}
		.compact .aside {
			position: static;
			padding: 16px;
		}
	}

	/* Mobile: the summary lives in a bottom bar that expands on demand. */
	.bar {
		position: sticky;
		bottom: 0;
		z-index: 5;
		display: flex;
		flex-direction: column;
		gap: 10px;
		margin: 0 -4px;
		padding: 10px 14px calc(10px + env(safe-area-inset-bottom));
		border-top: 1px solid var(--border-subtle);
		background: var(--bg-primary);
	}
	@media (min-width: 960px) {
		.bar {
			display: none;
		}
	}
	.bar.placeholder {
		visibility: hidden;
	}
	.bar-toggle {
		display: flex;
		align-items: center;
		gap: 8px;
		font-size: 13px;
		cursor: pointer;
	}
	.bar-name {
		font-weight: 500;
		color: var(--text-primary);
	}
	.bar-price {
		margin-left: auto;
		font-family: var(--font-mono);
		font-weight: 600;
		color: var(--text-primary);
	}
	.bar-toggle :global(.icon) {
		color: var(--text-tertiary);
		transition: transform 150ms;
	}
	.open .bar-toggle :global(.icon) {
		transform: rotate(180deg);
	}
	.bar-cta {
		min-height: 44px;
		font-size: 13px;
		font-weight: 600;
	}
	.bar-body {
		max-height: 60vh;
		overflow-y: auto;
		padding-top: 4px;
	}

	:global(.panel .icon) {
		width: 14px;
		height: 14px;
		flex-shrink: 0;
	}
</style>
