<script lang="ts" module>
import type { GiftCatalog as CachedCatalog } from "@neta-art/cohub";

let cachedCatalog: CachedCatalog | null = null;
</script>

<script lang="ts">
import { parseUsername } from "@cohub/protocol/public-identifiers";
import { storefront } from "#lib/features/billing/storefront.svelte.ts";
import { replaceState } from "$app/navigation";
import {
	GIFT_MESSAGE_MAX_LENGTH,
	type Gift,
	type GiftCatalog,
	HttpError,
} from "@neta-art/cohub";
import { Check, Copy, Loader2, Share2 } from "lucide-svelte";
import { onMount } from "svelte";
import { ensureAuth } from "#lib/auth.ts";
import PublicHeader from "#lib/components/PublicHeader.svelte";
import {
	readCheckoutReturn,
	stripCheckoutReturn,
} from "#lib/features/billing/checkout-return.ts";
import GiftCardFace from "#lib/features/gifts/GiftCardFace.svelte";
import {
	clearGiftDraft,
	type GiftDraft,
	readGiftDraft,
	saveGiftDraft,
} from "#lib/features/gifts/gift-session.ts";
import { formatCurrency } from "#lib/i18n/format.ts";
import { getLocale } from "#lib/i18n/locale.svelte.ts";
import { m } from "#lib/paraglide/messages.js";
import { sdk } from "#lib/sdk.ts";
import { authStore } from "#lib/stores/auth.svelte.ts";

const locale = $derived(getLocale());

let catalog = $state.raw<GiftCatalog | null>(cachedCatalog);
let loadState = $state<"loading" | "ready" | "error">(
	cachedCatalog ? "ready" : "loading",
);
let selectedKey = $state<string | null>(null);
let mode = $state<"link" | "user">("link");
let recipient = $state("");
let message = $state("");
let preferCheckout = $state(false);
let busy = $state(false);
let finishing = $state(false);
let notice = $state<string | null>(null);
let result = $state.raw<Gift | null>(null);
let copied = $state(false);
const requestIds = new Map<string, string>();

const signedIn = $derived(authStore.isAuthenticated);
const me = $derived(authStore.profile);
const tiers = $derived(catalog?.tiers ?? []);
const tier = $derived(
	tiers.find((item) => item.productKey === selectedKey) ??
		tiers[Math.min(1, tiers.length - 1)] ??
		null,
);
const allowance = $derived(catalog?.allowanceUsd ?? null);
const allowCheckout = $derived(storefront() === "web" && catalog?.checkout);
const covers = $derived(
	!!tier && allowance !== null && allowance >= tier.amountUsd,
);
const method = $derived.by<"balance" | "checkout" | null>(() => {
	if (!signedIn || !tier) return null;
	if (allowCheckout && (preferCheckout || !covers)) return "checkout";
	return covers ? "balance" : null;
});
const alternate = $derived.by<"balance" | "checkout" | null>(() => {
	if (method === "balance" && allowCheckout) return "checkout";
	if (method === "checkout" && covers) return "balance";
	return null;
});
const recipientName = $derived(recipient.trim().replace(/^@/, ""));
const ready = $derived(
	!!method && (mode === "link" || recipientName.length > 0),
);
const fromName = $derived(
	me ? (me.username ? `@${me.username}` : me.displayName) : null,
);
const shareable = $derived(
	typeof navigator !== "undefined" && typeof navigator.share === "function",
);

function money(value: number, digits = 0) {
	return formatCurrency(value, "USD", {
		locale,
		minimumFractionDigits: digits,
		maximumFractionDigits: digits,
	});
}

function draft(): GiftDraft | null {
	if (!tier) return null;
	const target = mode === "user" ? recipientName : "";
	const fingerprint = JSON.stringify([tier.productKey, target, message.trim()]);
	let id = requestIds.get(fingerprint);
	if (!id) {
		id = crypto.randomUUID();
		requestIds.set(fingerprint, id);
	}
	return {
		id,
		productKey: tier.productKey,
		message: message.trim(),
		recipient: target,
	};
}

function errorText(error: unknown) {
	const code = error instanceof HttpError ? error.code : null;
	switch (code) {
		case "gift_insufficient":
			return m.gift_error_insufficient({}, { locale });
		case "gift_recipient_invalid":
			return m.gift_error_recipient({ name: `@${recipientName}` }, { locale });
		case "gift_busy":
			return m.wallet_fund_busy({}, { locale });
		case "gift_unavailable":
		case "gift_product_invalid":
			return m.gift_error_unavailable({}, { locale });
		default:
			return m.gift_error_failed({}, { locale });
	}
}

async function load() {
	try {
		catalog = await sdk.gifts.catalog();
		cachedCatalog = catalog;
		loadState = "ready";
	} catch {
		if (!catalog) loadState = "error";
	}
}

function settle(gift: Gift, input: GiftDraft) {
	result = gift;
	clearGiftDraft(input.id);
	for (const [key, value] of requestIds)
		if (value === input.id) requestIds.delete(key);
	if (catalog?.allowanceUsd != null && gift.state !== "refunded")
		catalog = {
			...catalog,
			allowanceUsd: Math.max(0, catalog.allowanceUsd - gift.amountUsd),
		};
}

async function create(input: GiftDraft) {
	const gift = await sdk.gifts.create({
		id: input.id,
		productKey: input.productKey,
		message: input.message || undefined,
		recipient: input.recipient || undefined,
	});
	settle(gift, input);
}

async function checkout(input: GiftDraft) {
	saveGiftDraft(input);
	const { checkout } = await sdk.billing.createOrder(input.productKey, {
		purchaseId: input.id,
		returnUrl: new URL("/gifts", window.location.origin).toString(),
	});
	saveGiftDraft({ ...input, orderId: checkout.orderId ?? null });
	const url =
		checkout.checkoutUsable && checkout.checkoutUrl
			? new URL(checkout.checkoutUrl)
			: null;
	if (!url || (url.protocol !== "https:" && url.protocol !== "http:"))
		throw new Error("Checkout unavailable");
	window.location.assign(url.toString());
}

async function submit() {
	if (busy) return;
	if (!signedIn) {
		await ensureAuth({ redirectPath: "/gifts" });
		return;
	}
	const input = draft();
	if (!input || !ready) return;
	busy = true;
	notice = null;
	try {
		if (method === "balance") await create(input);
		else await checkout(input);
	} catch (error) {
		notice = errorText(error);
		if (error instanceof HttpError && error.code === "gift_insufficient")
			void load();
	} finally {
		busy = false;
	}
}

const pause = () => new Promise((resolve) => setTimeout(resolve, 2_000));

async function orderPaid(productKey: string, orderId: string) {
	for (let attempt = 0; attempt < 6; attempt++) {
		if (attempt > 0) await pause();
		const confirmation = await sdk.billing
			.confirmCheckout(productKey, orderId)
			.then(
				(response) => response.confirmation,
				() => null,
			);
		if (confirmation?.settled) return true;
		if (confirmation && !confirmation.pending) return false;
	}
	return null;
}

async function finishCheckout(
	input: GiftDraft,
	outcome: "success" | "failed" | "cancel",
) {
	selectedKey = input.productKey;
	message = input.message;
	mode = input.recipient ? "user" : "link";
	recipient = input.recipient;
	requestIds.set(
		JSON.stringify([input.productKey, input.recipient, input.message]),
		input.id,
	);
	if (outcome !== "success" || !input.orderId) {
		notice = m.gift_checkout_incomplete({}, { locale });
		return;
	}
	finishing = true;
	try {
		const paid = await orderPaid(input.productKey, input.orderId);
		if (!paid) {
			preferCheckout = false;
			notice =
				paid === false
					? m.gift_checkout_incomplete({}, { locale })
					: m.gift_checkout_pending({}, { locale });
			return;
		}
		for (let attempt = 0; attempt < 6; attempt++) {
			try {
				await create(input);
				return;
			} catch (error) {
				const waiting =
					error instanceof HttpError &&
					(error.code === "gift_insufficient" || error.code === "gift_busy");
				if (!waiting || attempt === 5) throw error;
				await pause();
			}
		}
	} catch {
		notice = m.gift_checkout_pending({}, { locale });
	} finally {
		finishing = false;
		void load();
	}
}

async function copyLink() {
	if (!result?.url) return;
	await navigator.clipboard.writeText(result.url).catch(() => undefined);
	copied = true;
	setTimeout(() => (copied = false), 1_600);
}

function shareLink() {
	if (!result?.url) return;
	void navigator
		.share({
			title: m.gift_share_title(
				{ amount: money(result.amountUsd) },
				{ locale },
			),
			text: result.message ?? undefined,
			url: result.url,
		})
		.catch(() => undefined);
}

function again() {
	result = null;
	notice = null;
	message = "";
	recipient = "";
}

onMount(() => {
	const url = new URL(window.location.href);
	const returned = readCheckoutReturn(url);
	const to = parseUsername(url.searchParams.get("to"));
	if (!returned && to) {
		mode = "user";
		recipient = to;
	}
	if (returned)
		replaceState(stripCheckoutReturn(url), {});
	const first = load();
	void (async () => {
		await authStore.ensureLoaded();
		if (!authStore.isAuthenticated) return;
		await first;
		await load();
		const pending = returned?.purchaseId
			? readGiftDraft(returned.purchaseId)
			: null;
		if (pending && returned) await finishCheckout(pending, returned.outcome);
	})();
});
</script>

<svelte:head>
	<title>{m.gift_seo_title({}, { locale })}</title>
	<meta name="description" content={m.gift_page_lede({}, { locale })} />
</svelte:head>

<div class="min-h-screen bg-bg-primary">
	<PublicHeader cta="open-app" />
	<main class="mx-auto grid w-full grid-cols-1 max-w-[1040px] gap-10 px-5 pt-10 pb-20 sm:px-8 lg:grid-cols-[minmax(0,1.05fr)_minmax(0,1fr)] lg:gap-16 lg:pt-20">
		<section class="flex flex-col gap-8">
			<div>
				<h1 class="text-[34px] leading-[1.05] font-semibold tracking-[-0.03em] text-text-primary sm:text-[44px]">{m.gift_page_title({}, { locale })}</h1>
				<p class="mt-4 max-w-[46ch] text-[16px] leading-[1.55] text-text-secondary">{m.gift_page_lede({}, { locale })}</p>
			</div>
			<GiftCardFace
				amountUsd={result?.amountUsd ?? tier?.amountUsd ?? null}
				from={fromName}
				message={(result ? result.message : message.trim()) || null}
				{locale}
				muted={result?.state === "refunded"}
			/>
		</section>

		<section class="flex flex-col gap-5 lg:pt-3" aria-labelledby="gift-form-heading">
			<h2 id="gift-form-heading" class="text-[15px] font-semibold text-text-primary">
				{result ? m.gift_result_heading({}, { locale }) : m.gift_form_heading({}, { locale })}
			</h2>

			{#if result}
				<div class="flex flex-col gap-4" role="status">
					{#if result.state === "available" && result.url}
						<p class="text-[14px] leading-6 text-text-secondary">{m.gift_link_ready({ amount: money(result.amountUsd) }, { locale })}</p>
						<div class="flex gap-2">
							<input class="field min-w-0 flex-1 font-mono text-[12px]" readonly value={result.url} aria-label={m.gift_link_label({}, { locale })} onfocus={(event) => event.currentTarget.select()} />
							<button type="button" class="primary-key h-10 shrink-0 px-4 text-[13px]" onclick={copyLink}>
								{#if copied}<Check class="h-4 w-4" aria-hidden="true" />{m.gift_copied({}, { locale })}{:else}<Copy class="h-4 w-4" aria-hidden="true" />{m.gift_copy({}, { locale })}{/if}
							</button>
							{#if shareable}
								<button type="button" class="secondary-key h-10 w-10 shrink-0" aria-label={m.gift_share({}, { locale })} onclick={shareLink}><Share2 class="h-4 w-4" /></button>
							{/if}
						</div>
						<p class="text-[12px] leading-5 text-text-tertiary">{m.gift_link_note({}, { locale })}</p>
					{:else if result.state === "claimed"}
						<p class="flex items-center gap-2 text-[15px] font-medium text-text-primary"><Check class="h-4 w-4 text-success" aria-hidden="true" />{m.gift_sent_to({ amount: money(result.amountUsd), name: result.recipient?.username ? `@${result.recipient.username}` : (result.recipient?.displayName ?? "") }, { locale })}</p>
					{:else if result.state === "refunded"}
						<p class="text-[14px] leading-6 text-text-secondary">{m.gift_refunded({}, { locale })}</p>
					{:else}
						<p class="flex items-start gap-2 text-[14px] leading-6 text-text-secondary"><Loader2 class="mt-1 h-4 w-4 shrink-0 animate-spin motion-reduce:animate-none" aria-hidden="true" />{m.gift_pending({}, { locale })}</p>
					{/if}
					<div class="flex flex-wrap items-center gap-4 pt-1 text-[13px]">
						<button type="button" class="secondary-key h-9 px-4 text-[13px]" onclick={again}>{m.gift_another({}, { locale })}</button>
						<a href="/settings/billing?tab=gifts#cards" class="text-text-secondary underline-offset-2 hover:text-text-primary hover:underline">{m.gift_view_sent({}, { locale })}</a>
					</div>
				</div>
			{:else if finishing}
				<p class="flex items-center gap-2 text-[14px] text-text-secondary" role="status"><Loader2 class="h-4 w-4 animate-spin motion-reduce:animate-none" aria-hidden="true" />{m.gift_finishing({}, { locale })}</p>
			{:else if loadState === "loading"}
				<div class="grid grid-cols-2 gap-2 sm:grid-cols-4" aria-busy="true">
					{#each [0, 1, 2, 3] as index (index)}<div class="h-14 rounded-[6px] bg-bg-hover-strong"></div>{/each}
				</div>
			{:else if loadState === "error" || !catalog?.available}
				<p class="text-[14px] text-text-secondary">{loadState === "error" ? m.billing_load_failed({}, { locale }) : m.gift_error_unavailable({}, { locale })}</p>
				{#if loadState === "error"}<button type="button" class="secondary-key h-9 self-start px-4 text-[13px]" onclick={load}>{m.common_retry({}, { locale })}</button>{/if}
			{:else}
				<div class="grid grid-cols-2 gap-2 sm:grid-cols-4" role="group" aria-label={m.gift_amount_label({}, { locale })}>
					{#each tiers as item (item.productKey)}
						<button type="button" class="tier" aria-pressed={tier?.productKey === item.productKey} onclick={() => { selectedKey = item.productKey; preferCheckout = false; notice = null; }}>
							<span class="text-[17px] font-semibold tabular-nums">{money(item.amountUsd)}</span>
						</button>
					{/each}
				</div>

				<div class="flex flex-col gap-2">
					<div class="flex gap-1 rounded-[7px] bg-bg-hover p-1" role="radiogroup" aria-label={m.gift_send_as({}, { locale })}>
						{#each [["link", m.gift_mode_link({}, { locale })], ["user", m.gift_mode_user({}, { locale })]] as [value, label] (value)}
							<button type="button" role="radio" aria-checked={mode === value} class="mode" onclick={() => { mode = value as "link" | "user"; notice = null; }}>{label}</button>
						{/each}
					</div>
					{#if mode === "user"}
						<label class="field flex items-center gap-1.5">
							<span class="text-text-tertiary">@</span>
							<input bind:value={recipient} class="min-w-0 flex-1 bg-transparent outline-none placeholder:text-text-placeholder" autocomplete="off" autocapitalize="off" spellcheck="false" placeholder={m.gift_recipient_placeholder({}, { locale })} aria-label={m.gift_recipient_label({}, { locale })} />
						</label>
					{/if}
				</div>

				<label class="flex flex-col gap-1.5">
					<span class="text-[13px] font-medium text-text-primary">{m.gift_message_label({}, { locale })}</span>
					<textarea bind:value={message} maxlength={GIFT_MESSAGE_MAX_LENGTH} rows="3" class="field resize-none py-2.5 leading-5" placeholder={m.gift_message_placeholder({}, { locale })} aria-describedby="gift-message-count"></textarea>
					<span id="gift-message-count" class="self-end text-[11px] tabular-nums text-text-tertiary">{message.length}/{GIFT_MESSAGE_MAX_LENGTH}</span>
				</label>

				<div class="flex flex-col gap-2">
					<button type="button" class="primary-key h-11 w-full text-[14px] tabular-nums" disabled={busy || (signedIn && !ready)} onclick={submit}>
						{#if busy}<Loader2 class="h-4 w-4 animate-spin motion-reduce:animate-none" aria-hidden="true" />{/if}
						{#if !signedIn}
							{m.gift_sign_in({}, { locale })}
						{:else if method === "checkout" && tier}
							{m.gift_pay_checkout({ amount: money(tier.priceUsd, Number.isInteger(tier.priceUsd) ? 0 : 2) }, { locale })}
						{:else if mode === "user"}
							{m.gift_pay_send({ amount: tier ? money(tier.amountUsd) : "—" }, { locale })}
						{:else}
							{m.gift_pay_balance({ amount: tier ? money(tier.amountUsd) : "—" }, { locale })}
						{/if}
					</button>
					{#if notice}<p class="text-[13px] text-error-soft" role="alert">{notice}</p>{/if}
					{#if signedIn}
						<div class="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 text-[12px] text-text-tertiary">
							<span class="tabular-nums">{m.gift_allowance({ amount: money(allowance ?? 0, 2) }, { locale })}</span>
							{#if alternate}
								<button type="button" class="text-text-secondary underline-offset-2 hover:text-text-primary hover:underline" onclick={() => { preferCheckout = alternate === "checkout"; notice = null; }}>
									{alternate === "checkout" ? m.wallet_fund_checkout_instead({}, { locale }) : m.wallet_fund_balance_instead({}, { locale })}
								</button>
							{/if}
						</div>
						<a href="/settings/billing?tab=gifts#cards" class="self-start pt-2 text-[13px] text-text-secondary underline-offset-2 hover:text-text-primary hover:underline">{m.gift_view_sent({}, { locale })}</a>
					{/if}
				</div>
			{/if}
		</section>
	</main>
</div>

<style>
	.tier {
		display: flex;
		align-items: center;
		justify-content: center;
		height: 56px;
		border-radius: 6px;
		background: var(--bg-hover);
		color: var(--text-primary);
		cursor: pointer;
		transition:
			background-color 120ms ease,
			color 120ms ease,
			transform 120ms ease;
	}
	.tier:hover {
		background: var(--bg-hover-strong);
	}
	.tier:active {
		transform: scale(0.98);
	}
	.tier[aria-pressed="true"] {
		background: var(--brand);
		color: var(--brand-contrast-fg);
	}
	.tier:focus-visible,
	.mode:focus-visible {
		outline: 2px solid var(--brand-ring);
		outline-offset: 2px;
	}
	.mode {
		flex: 1;
		height: 32px;
		border-radius: 5px;
		font-size: 13px;
		color: var(--text-secondary);
		cursor: pointer;
		transition:
			background-color 120ms ease,
			color 120ms ease;
	}
	.mode[aria-checked="true"] {
		background: var(--bg-primary);
		color: var(--text-primary);
		font-weight: 500;
	}
	.field {
		min-height: 40px;
		padding: 0 12px;
		border-radius: 6px;
		background: var(--bg-input);
		border: 1px solid var(--border-subtle);
		font-size: 14px;
		color: var(--text-primary);
		outline: none;
		transition: border-color 120ms ease;
	}
	.field:focus,
	.field:focus-within {
		border-color: var(--brand-border);
	}
	@media (prefers-reduced-motion: reduce) {
		.tier {
			transition: none;
		}
		.tier:active {
			transform: none;
		}
	}
</style>
