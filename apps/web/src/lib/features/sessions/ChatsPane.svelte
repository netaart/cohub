<script lang="ts">
import type { UserSessionSpaceSummary } from "@neta-art/cohub";
import { Plus, Search, X } from "lucide-svelte";
import { onMount, untrack } from "svelte";
import { openAreaSearch } from "#lib/command-palette/open.ts";
import { CollapsingHead } from "#lib/components/list-page/collapsing-head.svelte.ts";
import FilterBar from "#lib/components/list-page/FilterBar.svelte";
import FilterChip from "#lib/components/list-page/FilterChip.svelte";
import HeaderAction from "#lib/components/list-page/HeaderAction.svelte";
import ListHeader from "#lib/components/list-page/ListHeader.svelte";
import SwipePager from "#lib/components/list-page/SwipePager.svelte";
import { SwipeTabs } from "#lib/components/list-page/swipe-tabs.svelte.ts";
import SpaceAvatar from "#lib/components/SpaceAvatar.svelte";
import { contextMenu } from "#lib/context-menu/context-menu.svelte.ts";
import ChatsKindPicker from "#lib/features/sessions/ChatsKindPicker.svelte";
import ChatsList from "#lib/features/sessions/ChatsList.svelte";
import { chatsInbox } from "#lib/features/sessions/chats-inbox.svelte.ts";
import PinnedChats from "#lib/features/sessions/PinnedChats.svelte";
import { isTextEditingTarget } from "#lib/gestures/pager-yield.ts";
import { attachPullReveal } from "#lib/gestures/pull-reveal.ts";
import { getLocale } from "#lib/i18n/locale.svelte.ts";
import { onListScrollTop } from "#lib/layout/list-scroll-top.ts";
import { m } from "#lib/paraglide/messages.js";

const {
	variant,
	activeSessionId = null,
	onNavigate,
}: {
	variant: "page" | "sidebar";
	activeSessionId?: string | null;
	onNavigate?: () => void;
} = $props();

const ALL_KEY = "all";

const locale = $derived(getLocale());
const inbox = chatsInbox;
const filter = $derived(inbox.filter);
const isPage = $derived(variant === "page");
const chips = $derived(inbox.spaceChips);
const kind = $derived(filter.kind);
const archived = $derived(filter.archived);
const pages = $derived<(UserSessionSpaceSummary | null)[]>([null, ...chips]);
const pageFilters = $derived(pages.map((space) => ({ kind, space, archived })));
const keys = $derived(pages.map((space) => space?.id ?? ALL_KEY));
const pageIndex = $derived(
	Math.max(0, keys.indexOf(filter.space?.id ?? ALL_KEY)),
);
const tabs = new SwipeTabs(() => ({ index: pageIndex, enabled: isPage }));
const collapsing = new CollapsingHead();
const head = $derived(isPage ? collapsing : undefined);

let pinnedExpanded = $state(false);
let pinnedExpandable = $state(false);
let pinnedPull = $state(0);

function pullBlocked(target: EventTarget | null) {
	if (contextMenu.current || isTextEditingTarget(target)) return true;
	const grid =
		target instanceof Element ? target.closest("[data-pinned-grid]") : null;
	return Boolean(
		grid && (pinnedExpanded || grid.hasAttribute("data-reorder-active")),
	);
}

function pinnedPullReveal(node: HTMLElement) {
	if (!isPage) return;
	return attachPullReveal(node, {
		enabled: () => pinnedExpandable || pinnedExpanded,
		expanded: () => pinnedExpanded,
		atTop: () => tabs.isAtTop(),
		blocked: pullBlocked,
		onPull: (distance) => {
			pinnedPull = distance;
		},
		onExpand: () => {
			pinnedExpanded = true;
		},
		onCollapse: () => {
			pinnedExpanded = false;
		},
	});
}

function revealPinned(event: FocusEvent) {
	if (
		head?.offset &&
		event.target instanceof Element &&
		event.target.matches(":focus-visible")
	)
		tabs.scrollToTop();
}

function select(index: number) {
	if (index === 0 && pageIndex === 0) {
		tabs.scrollToTop();
		return;
	}
	inbox.setSpace(index === pageIndex ? null : (pages[index] ?? null));
}

$effect(() => {
	if (!isPage) return;
	const neighbours = [
		pageFilters[pageIndex - 1],
		pageFilters[pageIndex + 1],
	].filter((neighbour) => neighbour !== undefined);
	untrack(() => inbox.prewarm(neighbours));
});

onMount(() => {
	const stopScrollTop = isPage
		? onListScrollTop(() => tabs.scrollToTop())
		: undefined;
	const release = inbox.retain();
	return () => {
		stopScrollTop?.();
		release();
	};
});
</script>

{#snippet pinned()}
	<PinnedChats {variant} {activeSessionId} {onNavigate} bind:expanded={pinnedExpanded} bind:expandable={pinnedExpandable} pull={pinnedPull} />
{/snippet}

{#snippet filters()}
	<FilterBar
		label={m.chats_filter_label({}, { locale })}
		role="tablist"
		activeKey={keys[tabs.shown] ?? null}
		position={tabs.position}
		glide={tabs.glide}
	>
		<FilterChip
			label={m.chats_space_all({}, { locale })}
			title={m.chats_space_all_hint({}, { locale })}
			active={tabs.shown === 0}
			onclick={() => select(0)}
		/>
		{#each chips as space, index (space.id)}
			{@const selected = pageIndex === index + 1}
			<FilterChip
				label={space.name}
				active={tabs.shown === index + 1}
				title={selected ? m.chats_space_all_hint({}, { locale }) : space.name}
				onclick={() => select(index + 1)}
			>
				{#snippet leading()}
					<SpaceAvatar name={space.name} profile={space.publicProfile ?? null} seed={space.id} size="xxs" />
				{/snippet}
				{#snippet trailing()}
					{#if selected}<X class="h-3 w-3 shrink-0 opacity-70" aria-hidden="true" />{/if}
				{/snippet}
			</FilterChip>
		{/each}
	</FilterBar>
{/snippet}

{#snippet pager()}
	<SwipePager
		{keys}
		index={pageIndex}
		enabled={isPage}
		onChange={(index) => inbox.setSpace(pages[index] ?? null)}
		onPosition={tabs.track}
	>
		{#snippet page(index, active)}
			{@const pageFilter = pageFilters[index] ?? filter}
			<ChatsList
				bind:this={() => tabs.panes[index], (pane) => (tabs.panes[index] = pane)}
				view={inbox.viewOf(pageFilter)}
				filter={pageFilter}
				{active}
				{variant}
				{activeSessionId}
				{head}
				{onNavigate}
			/>
		{/snippet}
	</SwipePager>
{/snippet}

<section class="flex h-full min-h-0 flex-col {isPage ? 'bg-bg-primary' : 'list-compact'}" {@attach pinnedPullReveal}>
	<div class="shrink-0 {head ? '' : 'border-b border-border-subtle'}">
		<ListHeader title={m.nav_tab_chats({}, { locale })} brand={isPage}>
			{#snippet actions()}
				{#if isPage}
					<HeaderAction label={m.list_search({}, { locale })} icon={Search} onclick={() => openAreaSearch("chats")} />
				{/if}
				<ChatsKindPicker
					value={filter.kind}
					{archived}
					onChange={(kind) => inbox.setKind(kind)}
					onArchived={() => inbox.setArchived(true)}
				/>
				<HeaderAction
					label={m.sidebar_new_chat({}, { locale })}
					icon={Plus}
					tone="brand"
					shortcut={isPage ? undefined : "⌘O"}
					onclick={() => {
						onNavigate?.();
						void inbox.newChat();
					}}
				/>
			{/snippet}
		</ListHeader>
		{#if !head}
			{@render pinned()}
			{@render filters()}
		{/if}
	</div>

	{#if head}
		<div class="relative flex min-h-0 flex-1 flex-col overflow-clip">
			<div
				bind:offsetHeight={collapsing.inset}
				class="collapsing-head absolute inset-x-0 top-0 z-10 border-b border-border-subtle bg-bg-primary"
				data-settling={head.settling || undefined}
				style:transform={`translate3d(0, ${-head.offset}px, 0)`}
			>
				<div bind:offsetHeight={collapsing.range} onfocusin={revealPinned}>{@render pinned()}</div>
				{@render filters()}
			</div>
			{@render pager()}
		</div>
	{:else}
		{@render pager()}
	{/if}
</section>

<style>
	.collapsing-head {
		will-change: transform;
	}

	.collapsing-head[data-settling] {
		transition: transform 220ms cubic-bezier(0.16, 1, 0.3, 1);
	}

	@media (prefers-reduced-motion: reduce) {
		.collapsing-head[data-settling] {
			transition: none;
		}
	}
</style>
