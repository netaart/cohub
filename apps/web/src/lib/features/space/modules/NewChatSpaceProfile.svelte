<script lang="ts">
import type { ResourceAppKind } from "@cohub/protocol";
import type {
	SpaceMember,
	SpaceOverview,
	SpaceRecord,
	SpaceUsageResponse,
	SpaceWalletSummary,
	UserProfile,
} from "@neta-art/cohub";
import { canViewSpaceCost, formatCompact } from "#lib/activity.ts";
import MessageText from "#lib/components/MessageText.svelte";
import SpaceAvatar from "#lib/components/SpaceAvatar.svelte";
import StatusGlyph, {
	type StatusGlyphMotion,
	type StatusGlyphTone,
} from "#lib/components/StatusGlyph.svelte";
import UserIdentity from "#lib/components/UserIdentity.svelte";
import { formatCurrency } from "#lib/i18n/format.ts";
import { getLocale } from "#lib/i18n/locale.svelte.ts";
import { m } from "#lib/paraglide/messages.js";
import { formatShortDateTime } from "#lib/resource-kit/time.ts";
import {
	displayUserName,
	formatTokenCount,
	formatUsageCost,
	sandboxStatusKind,
	sandboxStatusLabel,
} from "../space-utils.ts";
import type { SpaceSandboxSnapshot } from "./space-status-controller.svelte.ts";

const SANDBOX_GLYPH: Record<
	ReturnType<typeof sandboxStatusKind>,
	{ tone: StatusGlyphTone; motion?: StatusGlyphMotion; soft?: boolean }
> = {
	running: { tone: "success", motion: "slow" },
	waking: { tone: "activity", motion: "active" },
	sleeping: { tone: "muted", soft: true },
	unknown: { tone: "muted", soft: true },
	error: { tone: "error", soft: true },
};

type Props = {
	spaceId: string;
	space: SpaceRecord | null;
	members: SpaceMember[];
	usage: SpaceUsageResponse | null;
	overview: SpaceOverview | null;
	wallet: SpaceWalletSummary | null;
	sandbox: SpaceSandboxSnapshot | null;
	sandboxLoadedFor: string | null;
	expanded: boolean;
	canExpand: boolean;
	bodyMaxHeight: number;
	contentEl?: HTMLDivElement | null;
	bodyEl?: HTMLDivElement | null;
	onToggleExpanded: () => void;
	onOpenResourceList: (kind: ResourceAppKind) => void;
};

let {
	spaceId,
	space,
	members,
	usage,
	overview,
	wallet,
	sandbox,
	sandboxLoadedFor,
	expanded,
	canExpand,
	bodyMaxHeight,
	contentEl = $bindable(),
	bodyEl = $bindable(),
	onToggleExpanded,
	onOpenResourceList,
}: Props = $props();

const locale = $derived(getLocale());
const STRONG = "font-medium tabular-nums text-text-secondary";

const usageParts = $derived.by(() => {
	if (!usage) return null;
	const { totalTokens, requestCount, costTotal } = usage.totals;
	if (requestCount === 0) return null;
	const base = {
		tokens: formatTokenCount(totalTokens),
		requests: formatCompact(requestCount, locale),
		requestCount,
	};
	return canViewSpaceCost(space?.access)
		? m.space_profile_usage.parts(
				{ ...base, cost: formatUsageCost(costTotal, locale) },
				{ locale },
			)
		: m.space_profile_usage_no_cost.parts(base, { locale });
});
const appsParts = $derived.by(() => {
	const stats = overview?.apps;
	if (!stats?.views) return null;
	const views = {
		views: formatCompact(stats.views, locale),
		viewCount: stats.views,
	};
	const likes = stats.likes
		? { likes: formatCompact(stats.likes, locale), likeCount: stats.likes }
		: null;
	const revenue = stats.revenue;
	if (!revenue || revenue.usd <= 0) {
		return likes
			? m.space_profile_apps.parts({ ...views, ...likes }, { locale })
			: m.space_profile_apps_views.parts(views, { locale });
	}
	const amount = formatCurrency(revenue.usd, "USD", {
		locale,
		maximumFractionDigits: revenue.usd >= 100 ? 0 : 2,
	});
	const earned = { revenue: revenue.partial ? `${amount}+` : amount };
	return likes
		? m.space_profile_apps_revenue.parts(
				{ ...views, ...likes, ...earned },
				{ locale },
			)
		: m.space_profile_apps_views_revenue.parts(
				{ ...views, ...earned },
				{ locale },
			);
});
const schedulesParts = $derived.by(() => {
	const schedules = overview?.schedules;
	if (!schedules || (schedules.active === 0 && schedules.runs === 0))
		return null;
	if (schedules.runs === 0) {
		return [
			{
				type: "text" as const,
				value: m.space_profile_schedules_idle({}, { locale }),
			},
		];
	}
	const base = {
		runs: formatCompact(schedules.runs, locale),
		runCount: schedules.runs,
	};
	return schedules.failed > 0
		? m.space_profile_schedules_failed.parts(
				{ ...base, failed: formatCompact(schedules.failed, locale) },
				{ locale },
			)
		: m.space_profile_schedules.parts(base, { locale });
});
const recentDays = $derived(usage?.days ?? overview?.days ?? 7);
const walletText = $derived(
	wallet?.spaceId === spaceId && wallet.balanceUsd > 0
		? m.space_profile_wallet(
				{
					amount: formatCurrency(wallet.balanceUsd, "USD", {
						locale,
						maximumFractionDigits: 2,
					}),
				},
				{ locale },
			)
		: "",
);
const spaceName = $derived(
	space?.name || space?.title || m.space_profile_untitled({}, { locale }),
);
const owner = $derived(space?.ownerProfile ?? null);
const sortedMembers = $derived(
	[...members]
		.filter((member) => member.userId !== space?.userUuid)
		.sort(
			(a, b) =>
				a.role.localeCompare(b.role) || a.userId.localeCompare(b.userId),
		),
);
const creditParts = $derived.by(() => {
	const hasOwner = Boolean(owner || space?.userUuid);
	const hasMembers = sortedMembers.length > 0;
	if (hasOwner && hasMembers)
		return m.space_profile_created_by_with.parts({}, { locale });
	if (hasOwner) return m.space_profile_created_by.parts({}, { locale });
	if (hasMembers) return m.space_profile_members.parts({}, { locale });
	return null;
});

function userTitle(
	profile: UserProfile | null | undefined,
	userUuid: string | null | undefined,
) {
	return [displayUserName(profile, userUuid), userUuid]
		.filter(Boolean)
		.join(" · ");
}
</script>

{#snippet ownerIdentity()}
	<UserIdentity
		name={displayUserName(owner, space?.userUuid)}
		avatarUrl={owner?.avatarUrl}
		seed={space?.userUuid}
		username={owner?.username}
		title={userTitle(owner, space?.userUuid)}
		size="xs"
		class="align-middle text-text-secondary"
		avatarClass="h-[18px] w-[18px] border-0 sm:h-5 sm:w-5"
		nameClass="min-w-0 max-w-[9rem] truncate font-medium text-text-primary sm:max-w-none"
	/>
{/snippet}

{#snippet memberList()}
	{#each sortedMembers as member, index (member.userId)}<UserIdentity
			name={displayUserName(member.profile, member.userId)}
			avatarUrl={member.profile.avatarUrl}
			seed={member.userId}
			username={member.profile.username}
			title={userTitle(member.profile, member.userId)}
			size="xs"
			class="align-middle text-text-secondary"
			avatarClass="h-[18px] w-[18px] border-0 sm:h-5 sm:w-5"
			nameClass="min-w-0 max-w-[9rem] truncate font-medium sm:max-w-none"
		/>{#if index < sortedMembers.length - 1}<span class="inline-block w-1.5 sm:w-2" aria-hidden="true"></span>{/if}{/each}
{/snippet}

<section class="new-chat-profile-panel pointer-events-auto mx-auto w-full max-w-4xl px-4 pt-[clamp(1.25rem,5dvh,2.5rem)] pb-4 sm:px-6 sm:pt-[clamp(2.25rem,7dvh,4.5rem)] sm:pb-6" class:expanded aria-label="Space profile">
	<div bind:this={contentEl} class="space-y-5 sm:space-y-7">
		<header class="space-identity new-chat-profile-fragment space-y-3.5 sm:space-y-4" style:animation-delay="20ms">
			<div class="flex items-start gap-3 sm:gap-4">
				<SpaceAvatar name={spaceName} profile={space?.publicProfile} seed={spaceId} size="lg" loading="eager" class="mt-0.5 h-10 w-10 rounded-[12px] sm:mt-1 sm:h-12 sm:w-12 sm:rounded-[14px]" />
				<div class="min-w-0 flex-1 pt-0.5">
					<div class="flex flex-wrap items-center gap-x-2 gap-y-1.5">
						<h1 class="min-w-0 max-w-full break-words text-[23px] font-semibold leading-[1.08] tracking-[-0.035em] text-text-primary sm:text-[34px]">{spaceName}</h1>
						{#if sandboxLoadedFor === spaceId}
							<StatusGlyph {...SANDBOX_GLYPH[sandboxStatusKind(sandbox)]} label={sandboxStatusLabel(sandbox)} class="translate-y-[0.02rem] [--status-glyph-size:0.48rem]" />
						{/if}
					</div>
					{#if space?.createdAt || walletText}
						<div class="mt-2 font-mono text-[10px] text-text-placeholder sm:text-[11px]">
							{#if space?.createdAt}{m.space_profile_created_at({ date: formatShortDateTime(space.createdAt) }, { locale })}{/if}
							{#if walletText}
								{#if space?.createdAt}<span aria-hidden="true"> · </span>{/if}
								<a href={`/spaces/${spaceId}/wallet`} class="transition-colors hover:text-text-secondary">{walletText}</a>
							{/if}
						</div>
					{/if}
				</div>
			</div>
		</header>

		<div bind:this={bodyEl} class="new-chat-profile-body new-chat-profile-fragment max-w-[68ch] space-y-3 text-[13px] leading-7 text-text-tertiary sm:text-[14px]" class:expanded style:animation-delay="55ms" style:max-height={expanded ? undefined : `${bodyMaxHeight}px`}>
			{#if space?.description}
				<p class="text-text-secondary sm:text-[15px]">{space.description}</p>
			{/if}
			{#if creditParts}
				<p>{#each creditParts as part, index (index)}{#if part.type === "text"}{part.value}{:else if part.type === "markup-standalone" && part.name === "owner"}{@render ownerIdentity()}{:else if part.type === "markup-standalone" && part.name === "members"}{@render memberList()}{/if}{/each}</p>
			{/if}
			{#if appsParts}
				<p><button type="button" class="new-chat-profile-stat" onclick={() => onOpenResourceList("app")}><MessageText parts={appsParts} strongClass={STRONG} /></button></p>
			{/if}
			{#if usageParts || schedulesParts}
				<p>
					{m.space_profile_recent({ days: recentDays }, { locale })}{#if usageParts}<a href={`/spaces/${spaceId}/activity`} class="new-chat-profile-stat"><MessageText parts={usageParts} strongClass={STRONG} /></a>{/if}{#if usageParts && schedulesParts}{m.space_profile_clause_separator({}, { locale })}{/if}{#if schedulesParts}<button type="button" class="new-chat-profile-stat" onclick={() => onOpenResourceList("cronjob")}><MessageText parts={schedulesParts} strongClass={STRONG} /></button>{/if}{m.space_profile_sentence_end({}, { locale })}
				</p>
			{/if}
		</div>
		{#if canExpand}
			<button type="button" class="new-chat-profile-expand new-chat-profile-fragment mt-5 text-[12px] text-text-placeholder transition-colors hover:text-text-secondary sm:hidden" style:animation-delay="120ms" onclick={onToggleExpanded} aria-expanded={expanded}>
				{expanded ? m.space_profile_show_less({}, { locale }) : m.space_profile_show_full({}, { locale })}
			</button>
		{/if}
	</div>
</section>

<style>
	@keyframes new-chat-profile-fragment-in {
		from {
			opacity: 0;
			transform: translateY(6px);
		}
		to {
			opacity: 1;
			transform: translateY(0);
		}
	}

	.new-chat-profile-fragment {
		animation: new-chat-profile-fragment-in 180ms var(--ease-out) both;
	}

	.new-chat-profile-stat {
		display: inline;
		border-radius: 3px;
		text-align: start;
		transition: color 120ms var(--ease-out);
	}

	.new-chat-profile-stat :global(strong) {
		transition: color 120ms var(--ease-out);
	}

	.new-chat-profile-stat:hover {
		color: var(--text-secondary);
	}

	.new-chat-profile-stat:hover :global(strong) {
		color: var(--text-primary);
	}

	.new-chat-profile-stat:focus-visible {
		outline: 2px solid color-mix(in srgb, var(--brand) 45%, transparent);
		outline-offset: 2px;
	}

	@media (prefers-reduced-motion: reduce) {
		.new-chat-profile-fragment {
			animation: none;
		}
	}

	@media (max-width: 639px) {
		.new-chat-profile-panel {
			max-height: 100%;
			overflow: hidden;
		}

		.new-chat-profile-body {
			overflow: hidden;
			transition: max-height 180ms var(--ease-out);
		}
	}
</style>
