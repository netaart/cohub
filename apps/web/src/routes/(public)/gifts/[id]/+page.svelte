<script lang="ts">
import { type Gift, HttpError } from "@neta-art/cohub";
import { ArrowRight, Check, Copy, Loader2 } from "lucide-svelte";
import { onMount } from "svelte";
import { ensureAuth } from "#lib/auth.ts";
import PublicHeader from "#lib/components/PublicHeader.svelte";
import UserAvatar from "#lib/components/UserAvatar.svelte";
import GiftCardFace from "#lib/features/gifts/GiftCardFace.svelte";
import {
	clearClaimCode,
	stashClaimCode,
	takeClaimCode,
} from "#lib/features/gifts/gift-session.ts";
import { formatCurrency } from "#lib/i18n/format.ts";
import { getLocale } from "#lib/i18n/locale.svelte.ts";
import { m } from "#lib/paraglide/messages.js";
import { sdk } from "#lib/sdk.ts";
import { authStore } from "#lib/stores/auth.svelte.ts";

const props: { params: { id: string } } = $props();
const id = $derived(props.params.id);
const locale = $derived(getLocale());

let gift = $state.raw<Gift | null>(null);
let code = $state<string | null>(null);
let loadState = $state<"loading" | "ready" | "missing">("loading");
let action = $state<"idle" | "claiming" | "reclaiming">("idle");
let notice = $state<string | null>(null);
let copied = $state(false);

const signedIn = $derived(authStore.isAuthenticated);
const sender = $derived(gift?.sender ?? null);
const senderName = $derived(
	sender
		? sender.username
			? `@${sender.username}`
			: sender.displayName
		: null,
);
const mine = $derived(gift?.viewer === "recipient");
const closed = $derived(
	!!gift &&
		(gift.state === "reclaimed" ||
			gift.state === "refunded" ||
			(gift.state === "claimed" && !mine)),
);

function money(value: number) {
	return formatCurrency(value, "USD", {
		locale,
		minimumFractionDigits: 0,
		maximumFractionDigits: Number.isInteger(value) ? 0 : 2,
	});
}

function readHashCode() {
	try {
		return decodeURIComponent(window.location.hash.slice(1));
	} catch {
		return "";
	}
}

async function load() {
	try {
		gift = await sdk.gifts.get(id);
		loadState = "ready";
	} catch {
		loadState = "missing";
	}
}

async function claim() {
	if (!gift || !code || action !== "idle") return;
	if (!signedIn) {
		stashClaimCode(id, code);
		await ensureAuth({ redirectPath: `/gifts/${encodeURIComponent(id)}` });
		return;
	}
	action = "claiming";
	notice = null;
	try {
		gift = await sdk.gifts.claim(id, code);
		clearClaimCode(id);
	} catch (error) {
		const reason = error instanceof HttpError ? error.code : null;
		notice =
			reason === "gift_own"
				? null
				: reason === "gift_closed"
					? m.gift_claim_closed({}, { locale })
					: reason === "gift_pending"
						? m.gift_pending({}, { locale })
						: reason === "gift_not_found"
							? m.gift_claim_invalid({}, { locale })
							: m.gift_error_failed({}, { locale });
		await load();
	} finally {
		action = "idle";
	}
}

async function reclaim() {
	if (!gift || action !== "idle") return;
	action = "reclaiming";
	notice = null;
	try {
		gift = await sdk.gifts.reclaim(id);
	} catch {
		notice = m.gift_error_failed({}, { locale });
		await load();
	} finally {
		action = "idle";
	}
}

async function copyLink() {
	if (!gift?.url) return;
	await navigator.clipboard.writeText(gift.url).catch(() => undefined);
	copied = true;
	setTimeout(() => (copied = false), 1_600);
}

onMount(() => {
	const fromLink = readHashCode();
	code = fromLink || takeClaimCode(id);
	void (async () => {
		await Promise.all([authStore.ensureLoaded(), load()]);
		if (
			!fromLink &&
			code &&
			authStore.isAuthenticated &&
			gift?.state === "available" &&
			gift.viewer !== "sender"
		)
			await claim();
	})();
});
</script>

<svelte:head>
	<title>{gift ? m.gift_claim_seo_title({ amount: money(gift.amountUsd) }, { locale }) : m.gift_seo_title({}, { locale })}</title>
	<meta name="robots" content="noindex" />
</svelte:head>

<div class="min-h-screen bg-bg-primary">
	<PublicHeader cta="open-app" />
	<main class="mx-auto flex w-full max-w-[520px] flex-col gap-8 px-5 pt-10 pb-20 sm:pt-16">
		{#if loadState === "loading"}
			<div class="flex h-64 items-center justify-center text-text-tertiary" aria-busy="true"><Loader2 class="h-5 w-5 animate-spin motion-reduce:animate-none" /></div>
		{:else if loadState === "missing" || !gift}
			<div>
				<h1 class="text-[26px] font-semibold tracking-tight text-text-primary">{m.gift_missing_title({}, { locale })}</h1>
				<p class="mt-3 text-[15px] leading-6 text-text-secondary">{m.gift_missing_body({}, { locale })}</p>
				<a href="/gifts" class="primary-key mt-6 h-10 gap-1.5 px-4 text-[13px]">{m.gift_make_own({}, { locale })}<ArrowRight class="h-4 w-4" /></a>
			</div>
		{:else}
			<div class="flex items-center gap-3">
				{#if sender}<UserAvatar name={sender.displayName} avatarUrl={sender.avatarUrl} seed={sender.userId} size="lg" />{/if}
				<h1 class="min-w-0 text-[24px] leading-tight font-semibold tracking-tight text-text-primary sm:text-[28px]">
					{gift.viewer === "sender" ? m.gift_claim_title_own({}, { locale }) : m.gift_claim_title({ name: sender?.displayName ?? m.notif_someone({}, { locale }) }, { locale })}
				</h1>
			</div>

			<GiftCardFace amountUsd={gift.amountUsd} from={senderName} message={gift.message} {locale} muted={closed} />

			<div class="flex flex-col gap-3" role="status">
				{#if gift.viewer === "sender"}
					{#if gift.state === "available"}
						<p class="text-[15px] leading-6 text-text-secondary">{m.gift_own_waiting({}, { locale })}</p>
						<div class="flex flex-wrap gap-2">
							{#if gift.url}
								<button type="button" class="primary-key h-10 gap-1.5 px-4 text-[13px]" onclick={copyLink}>
									{#if copied}<Check class="h-4 w-4" aria-hidden="true" />{m.gift_copied({}, { locale })}{:else}<Copy class="h-4 w-4" aria-hidden="true" />{m.gift_copy({}, { locale })}{/if}
								</button>
							{/if}
							<button type="button" class="secondary-key h-10 px-4 text-[13px]" disabled={action !== "idle"} onclick={reclaim}>
								{#if action === "reclaiming"}<Loader2 class="h-4 w-4 animate-spin motion-reduce:animate-none" aria-hidden="true" />{/if}
								{m.gift_reclaim({}, { locale })}
							</button>
						</div>
					{:else if gift.state === "claimed"}
						<p class="text-[15px] leading-6 text-text-secondary">{m.gift_own_claimed({}, { locale })}</p>
					{:else if gift.state === "reclaimed"}
						<p class="text-[15px] leading-6 text-text-secondary">{m.gift_own_reclaimed({ amount: money(gift.amountUsd) }, { locale })}</p>
					{:else}
						<p class="text-[15px] leading-6 text-text-secondary">{gift.state === "refunded" ? m.gift_refunded({}, { locale }) : m.gift_pending({}, { locale })}</p>
					{/if}
				{:else if mine}
					<p class="flex items-center gap-2 text-[16px] font-medium text-text-primary"><Check class="h-4 w-4 text-success" aria-hidden="true" />{m.gift_claimed_done({ amount: money(gift.amountUsd) }, { locale })}</p>
					<a href="/" class="primary-key h-10 gap-1.5 self-start px-4 text-[13px]">{m.referral_open_cohub({}, { locale })}<ArrowRight class="h-4 w-4" /></a>
				{:else if closed}
					<p class="text-[15px] leading-6 text-text-secondary">{m.gift_claim_closed({}, { locale })}</p>
					<a href="/gifts" class="secondary-key h-10 gap-1.5 self-start px-4 text-[13px]">{m.gift_make_own({}, { locale })}</a>
				{:else if gift.state === "pending"}
					<p class="text-[15px] leading-6 text-text-secondary">{m.gift_pending({}, { locale })}</p>
				{:else if !code}
					<p class="text-[15px] leading-6 text-text-secondary">{m.gift_claim_invalid({}, { locale })}</p>
				{:else}
					<p class="text-[15px] leading-6 text-text-secondary">{m.gift_claim_body({}, { locale })}</p>
					<button type="button" class="primary-key h-11 w-full gap-2 px-5 text-[14px] sm:w-auto sm:self-start" disabled={action !== "idle"} onclick={claim}>
						{#if action === "claiming"}<Loader2 class="h-4 w-4 animate-spin motion-reduce:animate-none" aria-hidden="true" />{/if}
						{signedIn ? m.gift_claim_action({ amount: money(gift.amountUsd) }, { locale }) : m.gift_claim_sign_in({}, { locale })}
					</button>
				{/if}
				{#if notice}<p class="text-[13px] text-error-soft" role="alert">{notice}</p>{/if}
			</div>
		{/if}
	</main>
</div>
