<script lang="ts">
import type { SpaceRecord } from "@neta-art/cohub";
import { Check, MoreHorizontal, Pin, Plus } from "lucide-svelte";
import ListRow from "#lib/components/list-page/ListRow.svelte";
import ListRowSkeleton from "#lib/components/list-page/ListRowSkeleton.svelte";
import ListRowText from "#lib/components/list-page/ListRowText.svelte";
import {
	type FixedListRowDensity,
	LIST_ROW_AVATAR,
	LIST_ROW_HEIGHT,
} from "#lib/components/list-page/list-row.ts";
import SpaceAvatar from "#lib/components/SpaceAvatar.svelte";
import {
	type ContextMenuContent,
	contextMenu,
} from "#lib/context-menu/context-menu.svelte.ts";
import { contextMenuTrigger } from "#lib/context-menu/trigger.ts";
import type { SpacesFilter } from "#lib/features/spaces/spaces-filter.ts";
import { getLocale } from "#lib/i18n/locale.svelte.ts";
import { scrollListToTop } from "#lib/layout/list-scroll-top.ts";
import { scrollMemory } from "#lib/layout/scroll-memory.ts";
import { m } from "#lib/paraglide/messages.js";
import { buildSpaceRootRoute } from "#lib/space-routes.ts";
import { formatCompactAbsoluteTime } from "#lib/time-format.ts";

const {
	filter,
	spaces,
	loading,
	loadingMore = false,
	error = false,
	compact,
	selected,
	onToggle,
	onLoadMore,
	menu,
}: {
	filter: SpacesFilter;
	spaces: SpaceRecord[];
	loading: boolean;
	loadingMore?: boolean;
	error?: boolean;
	compact: boolean;
	selected: ReadonlySet<string>;
	onToggle: (id: string, event?: MouseEvent) => void;
	onLoadMore?: () => void;
	menu: (space: SpaceRecord, target: HTMLElement) => ContextMenuContent;
} = $props();

const OVERSCAN_ROWS = 6;
const LOAD_MORE_ROWS = 8;

const locale = $derived(getLocale());
const density = $derived<FixedListRowDensity>(
	compact ? "comfortable" : "compact",
);
const rowHeight = $derived(LIST_ROW_HEIGHT[density]);
const selecting = $derived(selected.size > 0);
let scroller = $state<HTMLDivElement | null>(null);
let scrollTop = $state(0);
let viewportHeight = $state(600);
const start = $derived(
	Math.max(0, Math.floor(scrollTop / rowHeight) - OVERSCAN_ROWS),
);
const end = $derived(
	Math.min(
		spaces.length,
		Math.ceil((scrollTop + viewportHeight) / rowHeight) + OVERSCAN_ROWS,
	),
);
const visible = $derived(spaces.slice(start, end));

export function scrollToTop() {
	scrollListToTop(scroller);
}

function emptyCopy(value: SpacesFilter) {
	switch (value) {
		case "mine":
			return {
				title: m.spaces_empty_mine({}, { locale }),
				hint: m.spaces_empty_hint({}, { locale }),
			};
		case "pinned":
			return {
				title: m.spaces_empty_pinned({}, { locale }),
				hint: m.spaces_empty_pinned_hint({}, { locale }),
			};
		case "archived":
			return {
				title: m.spaces_empty_archived({}, { locale }),
				hint: m.spaces_empty_archived_hint({}, { locale }),
			};
		default:
			return {
				title: m.spaces_empty_title({}, { locale }),
				hint: m.spaces_empty_hint({}, { locale }),
			};
	}
}

function subtitleOf(space: SpaceRecord) {
	const description = space.description?.trim();
	if (description) return { text: description, quiet: false };
	const owner = space.ownerProfile;
	if (space.relation && space.relation !== "owner" && owner) {
		const handle = owner.username?.trim();
		return {
			text: handle ? `@${handle}` : owner.displayName?.trim() || "",
			quiet: true,
		};
	}
	return { text: m.spaces_row_no_description({}, { locale }), quiet: true };
}

function nameOf(space: SpaceRecord) {
	return (
		space.name?.trim() ||
		space.title?.trim() ||
		m.spaces_default_name({}, { locale })
	);
}

function handleRowClick(event: MouseEvent, id: string) {
	if (!selecting) return;
	event.preventDefault();
	onToggle(id, event);
}

function menuFor(space: SpaceRecord, target: HTMLElement) {
	return selecting || space.suspendedAt ? null : menu(space, target);
}

function onScroll(event: Event) {
	const element = event.currentTarget as HTMLElement;
	scrollTop = element.scrollTop;
	if (
		onLoadMore &&
		element.scrollHeight - element.scrollTop - element.clientHeight <
			rowHeight * LOAD_MORE_ROWS
	)
		onLoadMore();
}
</script>

{#snippet avatar(space: SpaceRecord, name: string, isSelected: boolean)}
	<SpaceAvatar {name} profile={space.publicProfile} seed={space.id} size={LIST_ROW_AVATAR[density]} />
	<span
		class="absolute -bottom-1 -right-1 flex h-[18px] w-[18px] items-center justify-center rounded-full border-2 border-bg-primary transition-[opacity,transform] duration-150 {isSelected ? 'bg-brand text-brand-contrast-fg' : 'bg-bg-elevated text-transparent ring-1 ring-inset ring-border-primary'} {isSelected || selecting ? 'opacity-100' : compact ? 'scale-90 opacity-0' : 'scale-90 opacity-0 group-hover/row:scale-100 group-hover/row:opacity-100 group-focus-within/row:opacity-100'}"
		aria-hidden="true"
	>
		<Check class="h-2.5 w-2.5" strokeWidth={3.5} />
	</span>
{/snippet}

<div
	bind:this={scroller}
	bind:clientHeight={viewportHeight}
	class="scrollbar-quiet min-h-0 flex-1 overflow-x-hidden overflow-y-auto overscroll-y-contain py-1.5"
	onscroll={onScroll}
	use:scrollMemory={{ key: `spaces:${filter}`, ready: spaces.length > 0 }}
>
	{#if loading && spaces.length === 0}
		<div class="px-[var(--list-gutter-x)]">
			<ListRowSkeleton {density} rows={6} label={m.common_loading({}, { locale })} />
		</div>
	{:else if spaces.length === 0 && !error}
		{@const copy = emptyCopy(filter)}
		<div class="flex flex-col items-center px-6 py-14 text-center">
			<p class="text-[13px] font-medium text-text-secondary">{copy.title}</p>
			<p class="mt-1 max-w-[280px] text-[12px] text-text-tertiary">{copy.hint}</p>
			{#if filter === "recent" || filter === "all" || filter === "mine"}
				<a href="/spaces/new" class="mt-4 inline-flex h-8 items-center gap-1.5 rounded-[6px] bg-brand-muted px-3 text-[12px] font-medium text-brand-muted-fg transition-colors hover:bg-brand-muted-hover">
					<Plus class="h-3.5 w-3.5" />{m.spaces_new({}, { locale })}
				</a>
			{/if}
		</div>
	{:else}
		<ul class="relative mx-[var(--list-gutter-x)]" style:height={`${spaces.length * rowHeight}px`}>
			{#each visible as space, index (space.id)}
				{@const isSelected = selected.has(space.id)}
				{@const name = nameOf(space)}
				{@const href = buildSpaceRootRoute(space.id)}
				{@const second = subtitleOf(space)}
				<li
					class="space-row absolute inset-x-0"
					style:top={`${(start + index) * rowHeight}px`}
				>
					<ListRow
						{density}
						selected={isSelected}
						class="has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-inset has-[:focus-visible]:ring-brand/35"
						{@attach contextMenuTrigger((target) => menuFor(space, target))}
					>
						{#snippet leading()}
							{#if compact}
								<a {href} class="relative block focus-visible:outline-none" tabindex="-1" aria-hidden="true" draggable="false" onclick={(event) => handleRowClick(event, space.id)}>
									{@render avatar(space, name, isSelected)}
								</a>
							{:else}
								<button
									type="button"
									class="relative block rounded-[10px] focus-visible:outline-none"
									aria-label={m.spaces_selected_aria({ name }, { locale })}
									aria-pressed={isSelected}
									onclick={(event) => onToggle(space.id, event)}
								>
									{@render avatar(space, name, isSelected)}
								</button>
							{/if}
						{/snippet}
						<a
							{href}
							class="flex min-w-0 flex-1 self-stretch focus-visible:outline-none"
							onclick={(event) => handleRowClick(event, space.id)}
							draggable="false"
						>
							<ListRowText title={name}>
								{#snippet meta()}
									{#if space.suspendedAt}
										<span class="tag text-error-700">{m.space_suspended_label({}, { locale })}</span>
									{:else if space.isPinned && filter !== "pinned"}
										<Pin class="h-3 w-3" aria-label={m.spaces_section_pinned({}, { locale })} />
									{/if}
									{#if space.lastActivityAt}
										<span>{formatCompactAbsoluteTime(space.lastActivityAt)}</span>
									{/if}
								{/snippet}
								{#snippet subtitle()}
									{#if !space.suspendedAt}
										<span class={second.quiet ? "text-text-placeholder" : ""} title={second.quiet ? undefined : second.text}>{second.text}</span>
									{/if}
								{/snippet}
							</ListRowText>
						</a>
						{#snippet trailing()}
							{#if !compact && !space.suspendedAt}
								<button
									type="button"
									class="flex h-7 w-7 shrink-0 items-center justify-center rounded-[6px] text-text-tertiary transition-[opacity,background-color,color] duration-100 hover:bg-bg-active hover:text-text-primary focus-visible:opacity-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand/35 data-[context-open]:bg-bg-active data-[context-open]:text-text-primary data-[context-open]:opacity-100 {selecting ? 'pointer-events-none opacity-0' : 'opacity-0 group-hover/row:opacity-100'}"
									aria-label={m.inline_more_actions({}, { locale })}
									title={m.inline_more_actions({}, { locale })}
									aria-haspopup="menu"
									aria-expanded="false"
									tabindex={selecting ? -1 : undefined}
									onclick={(event) => contextMenu.toggle({ target: event.currentTarget, source: (target) => menuFor(space, target) })}
								>
									<MoreHorizontal class="h-4 w-4" />
								</button>
							{/if}
						{/snippet}
					</ListRow>
				</li>
			{/each}
		</ul>
		{#if loadingMore}
			<div class="flex h-12 items-center justify-center text-[12px] text-text-placeholder">{m.common_loading({}, { locale })}</div>
		{/if}
	{/if}
</div>

<style>
	.space-row {
		-webkit-touch-callout: none;
		-webkit-user-select: none;
		user-select: none;
	}
</style>
