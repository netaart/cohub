<script lang="ts">
import type { AppRecord, SpacePublicProfile } from "@neta-art/cohub";
import { ChevronLeft, Eye, HandCoins } from "lucide-svelte";
import { onMount, type Snippet } from "svelte";
import { appDisplayTitle } from "#lib/app-page-meta.ts";
import AppLikeButton from "#lib/components/app/AppLikeButton.svelte";
import SpaceAvatar from "#lib/components/SpaceAvatar.svelte";
import UserIdentity from "#lib/components/UserIdentity.svelte";
import {
	currentReturnPath,
	FUND_INTENT_PARAM,
} from "#lib/features/billing/space-fund.ts";
import { formatCompactNumber, formatNumber } from "#lib/i18n/format.ts";
import { getLocale } from "#lib/i18n/locale.svelte.ts";
import { resolvePublicLocale } from "#lib/i18n/public-locale.ts";
import { m } from "#lib/paraglide/messages.js";
import { goto } from "$app/navigation";
import { page } from "$app/state";

export type CohubBarSpace = {
	id: string;
	slug: string | null;
	name: string | null;
	publicProfile?: SpacePublicProfile | null;
};

export type CohubBarOwner = {
	userUuid?: string | null;
	username: string | null;
	displayName: string;
	avatarUrl?: string | null;
} | null;

type Props = {
	app: Pick<AppRecord, "id" | "slug" | "meta">;
	space?: CohubBarSpace | null;
	/** Author identity to credit ("Published by"): the App publisher, or the Space owner when unknown. */
	publisher?: CohubBarOwner;
	/** All-time view count; null hides the stat instead of rendering 0. */
	totalViews?: number | null;
	likeCount?: number | null;
	/** Extra controls rendered before the stats (e.g. version switcher). */
	actions?: Snippet;
};

const {
	app,
	space = null,
	publisher = null,
	totalViews = null,
	likeCount = null,
	actions = undefined,
}: Props = $props();

const locale = $derived(getLocale());
const fundable = $derived(space?.publicProfile?.fundingEnabled === true);
let fundDialog = $state<Promise<
	typeof import("#lib/features/billing/SpaceFundDialog.svelte")
> | null>(null);
let fundOpen = $state(false);

function openFund() {
	fundDialog ??= import("#lib/features/billing/SpaceFundDialog.svelte");
	fundOpen = true;
}

function fundSignInPath() {
	const url = new URL(currentReturnPath(), window.location.origin);
	url.searchParams.set(FUND_INTENT_PARAM, "1");
	return `${url.pathname}${url.search}`;
}

onMount(() => {
	const url = new URL(window.location.href);
	if (!url.searchParams.has(FUND_INTENT_PARAM)) return;
	url.searchParams.delete(FUND_INTENT_PARAM);
	void goto(url, { shallow: true, replace: true, state: page.state });
	if (fundable) openFund();
});
// Brand link follows the page's URL locale, exactly like the public header.
const zh = $derived(resolvePublicLocale(page.url.pathname) === "zh-CN");
const homeHref = $derived(zh ? "/zh" : "/");
const homeLabel = $derived(
	m.head_home_aria({}, { locale: zh ? "zh-CN" : "en" }),
);
const spaceName = $derived(space?.name || space?.slug || "Space");
const appTitle = $derived(appDisplayTitle(app?.meta, app?.slug ?? "App"));
const publisherName = $derived(publisher?.displayName ?? "Cohub");
const publisherAvatarUrl = $derived(publisher?.avatarUrl?.trim() || null);
const totalViewsText = $derived(
	typeof totalViews === "number" && totalViews > 0
		? formatCompactNumber(totalViews, locale)
		: null,
);
const totalViewsTitle = $derived(
	totalViewsText
		? m.app_stats_total_views_title(
				{ count: formatNumber(totalViews ?? 0, locale) },
				{ locale },
			)
		: "",
);
</script>

<!--
  Public App chrome. It renders in flow above the App rather than overlaying
  it, so the App's own viewport is exactly what the viewer can see — no
  controls hidden under the bar. See `AppSurface` for the height contract.
-->
<header
	class="relative z-40 flex min-h-12 shrink-0 items-center gap-3 border-b border-border-subtle bg-bg-primary px-3 text-[11px] text-text-tertiary sm:px-4"
>
	<div class="flex min-w-0 flex-1 items-center gap-2.5 overflow-hidden">
		{#if page.state.hostLink}
			<button
				type="button"
				class="-mr-1 inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-[5px] text-text-secondary transition-colors hover:bg-bg-hover hover:text-text-primary"
				aria-label={m.nav_back({}, { locale })}
				title={m.nav_back({}, { locale })}
				onclick={() => history.back()}
			>
				<ChevronLeft class="h-4 w-4" aria-hidden="true" />
			</button>
		{/if}
		<a
			href={homeHref}
			class="flex shrink-0 items-center gap-1.5 transition-opacity hover:opacity-80"
			aria-label={homeLabel}
		>
			<img
				src="/favicon.svg"
				alt="Cohub"
				class="block h-5 w-5 shrink-0 rounded-[5px]"
			/>
			<span class="text-[13px] font-semibold tracking-tight text-text-primary"
				>Cohub</span
			>
		</a>
		<div class="hidden h-4 w-px shrink-0 bg-border-subtle sm:block"></div>
		<div class="flex min-w-0 items-center gap-2 overflow-hidden">
			<SpaceAvatar
				name={spaceName}
				profile={space?.publicProfile}
				seed={space?.id}
				size="xs"
			/>
			<span class="min-w-0 truncate font-medium leading-none text-text-secondary"
				>{spaceName}</span
			>
			<span class="hidden shrink-0 leading-none text-text-tertiary sm:inline"
				>/</span
			>
			<span
				class="hidden min-w-0 truncate font-medium leading-none text-text-primary sm:inline"
				>{appTitle}</span
			>
		</div>
	</div>
	{#if actions}
		<div class="shrink-0">
			{@render actions()}
		</div>
		<div class="hidden h-4 w-px shrink-0 bg-border-subtle sm:block"></div>
	{/if}
	<div class="flex min-w-0 shrink-0 items-center gap-2">
		{#if fundable && space}
			<button
				type="button"
				class="inline-flex h-7 shrink-0 items-center gap-1.5 rounded-[5px] border border-border-subtle px-2 text-[12px] font-medium text-text-secondary transition-colors hover:bg-bg-hover hover:text-text-primary"
				aria-label={m.wallet_fund({}, { locale })}
				onclick={openFund}
			>
				<HandCoins class="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
				<span class="hidden sm:inline">{m.wallet_fund({}, { locale })}</span>
			</button>
			<div class="hidden h-4 w-px shrink-0 bg-border-subtle sm:block"></div>
		{/if}
		{#if typeof likeCount === "number"}
			{#key app.id}
				<AppLikeButton
					appId={app.id}
					count={likeCount}
					likeSticker={space?.publicProfile?.likeSticker?.url}
				/>
			{/key}
		{/if}
		{#if totalViewsText}
			<span
				class="flex shrink-0 items-center gap-1.5 text-text-tertiary"
				title={totalViewsTitle}
			>
				<Eye class="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
				<span class="font-mono leading-none tabular-nums">{totalViewsText}</span>
				<span class="sr-only">{totalViewsTitle}</span>
			</span>
			<div class="hidden h-4 w-px shrink-0 bg-border-subtle sm:block"></div>
		{/if}
		<span class="hidden shrink-0 leading-none text-text-tertiary md:inline"
			>Published by</span
		>
		<UserIdentity
			name={publisherName}
			avatarUrl={publisherAvatarUrl}
			username={publisher?.username}
			seed={publisher?.userUuid}
			size="xs"
			class="min-w-0 text-text-secondary"
			nameClass="hidden max-w-32 truncate font-medium leading-none sm:inline"
		/>
	</div>
</header>

{#if fundDialog && space}
	{#await fundDialog then { default: SpaceFundDialog }}
		<SpaceFundDialog open={fundOpen} spaceId={space.id} appId={app.id} signInPath={fundOpen ? fundSignInPath() : undefined} onClose={() => (fundOpen = false)} />
	{/await}
{/if}
