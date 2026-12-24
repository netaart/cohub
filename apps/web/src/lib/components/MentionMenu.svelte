<script lang="ts">
import { CornerDownLeft, Loader2, SearchSlash } from "lucide-svelte";
import FilterBar from "#lib/components/list-page/FilterBar.svelte";
import FilterChip from "#lib/components/list-page/FilterChip.svelte";
import ListRowText from "#lib/components/list-page/ListRowText.svelte";
import { LIST_ROW_AVATAR } from "#lib/components/list-page/list-row.ts";
import SwipePager from "#lib/components/list-page/SwipePager.svelte";
import { SwipeTabs } from "#lib/components/list-page/swipe-tabs.svelte.ts";
import SpaceAvatar from "#lib/components/SpaceAvatar.svelte";
import UserAvatar from "#lib/components/UserAvatar.svelte";
import {
	COMPOSER_MENU_LAYER,
	type ComposerMenuPlacement,
} from "#lib/composer-expansion.ts";
import ConnectionAvatar from "#lib/features/connections/ConnectionAvatar.svelte";
import { machinePresence } from "#lib/features/machines/format.ts";
import OsIcon from "#lib/features/machines/OsIcon.svelte";
import { getLocale } from "#lib/i18n/locale.svelte.ts";
import {
	buildMentionView,
	type MentionKind,
	type MentionOrder,
	type MentionSuggestion,
	type MentionTab,
	mentionTabs,
} from "#lib/mentions/mention-view.ts";
import type { SpaceMentionSuggestion } from "#lib/mentions/space.ts";
import { m } from "#lib/paraglide/messages.js";

type Props = {
	open?: boolean;
	placement?: ComposerMenuPlacement;
	frame?: readonly MentionSuggestion[];
	order: MentionOrder;
	tab?: MentionTab;
	query?: string;
	selectedIndex?: number;
	loading?: boolean;
	failed?: boolean;
	onselect?: (item: MentionSuggestion) => void;
	onhighlight?: (index: number) => void;
	ontab?: (tab: MentionTab) => void;
};

const locale = $derived(getLocale());

let {
	open = false,
	placement = "above",
	frame = [],
	order,
	tab = "all",
	query = "",
	selectedIndex = 0,
	loading = false,
	failed = false,
	onselect,
	onhighlight,
	ontab,
}: Props = $props();

const layer = $derived(COMPOSER_MENU_LAYER[placement]);
let desktopListEl = $state<HTMLDivElement | null>(null);

const tabKeys = $derived(mentionTabs(order));
const view = $derived(buildMentionView(frame, tab, order));
const items = $derived(view.items);
const tabIndex = $derived(tabKeys.indexOf(tab));
const swipe = new SwipeTabs(() => ({ index: tabIndex, enabled: true }));
const normalizedQuery = $derived(query.trim().toLowerCase());
const selectedItem = $derived(items[selectedIndex]);

const showsSpaces = (value: MentionTab) => value === "all" || value === "space";
const searchFailed = (value: MentionTab) => failed && showsSpaces(value);
const emptyTitle = (value: MentionTab) =>
	searchFailed(value)
		? m.mention_search_failed({}, { locale })
		: m.mention_empty({}, { locale });
const emptyHint = (value: MentionTab) =>
	showsSpaces(value) && !searchFailed(value);
const searching = (value: MentionTab, rows: readonly MentionSuggestion[]) =>
	loading && rows.length === 0 && showsSpaces(value);

function tabLabel(value: MentionTab) {
	if (value === "all") return m.mention_tab_all({}, { locale });
	return kindLabel(value);
}

function kindLabel(kind: MentionKind) {
	if (kind === "space") return m.mention_kind_space({}, { locale });
	if (kind === "connection") return m.mention_kind_connection({}, { locale });
	if (kind === "machine") return m.mention_kind_machine({}, { locale });
	return m.mention_kind_user({}, { locale });
}

function startsSection(
	value: MentionTab,
	rows: readonly MentionSuggestion[],
	index: number,
) {
	return value === "all" && rows[index]?.type !== rows[index - 1]?.type;
}

function holdHeight(node: HTMLElement) {
	let floor = 0;
	const observer = new ResizeObserver(() => {
		const height = node.offsetHeight;
		if (height <= floor) return;
		floor = height;
		node.style.minHeight = `${height}px`;
	});
	observer.observe(node);
	return () => observer.disconnect();
}

function itemId(index: number) {
	return `mention-option-${index}`;
}

function highlightParts(text: string): Array<{ text: string; match: boolean }> {
	if (!normalizedQuery) return [{ text, match: false }];
	const lower = text.toLowerCase();
	const index = lower.indexOf(normalizedQuery);
	if (index === -1) return [{ text, match: false }];
	return [
		{ text: text.slice(0, index), match: false },
		{ text: text.slice(index, index + normalizedQuery.length), match: true },
		{ text: text.slice(index + normalizedQuery.length), match: false },
	].filter((part) => part.text.length > 0);
}

function ownerLabel(item: SpaceMentionSuggestion) {
	return item.ownerProfile?.userUuid
		? `${m.mention_by({}, { locale })} ${item.ownerProfile.displayName ?? m.mention_creator_unavailable({}, { locale })}`
		: m.mention_creator_unavailable({}, { locale });
}

$effect(() => {
	selectedIndex;
	items.length;
	open;
	requestAnimationFrame(() => {
		if (!open) return;
		desktopListEl
			?.querySelector<HTMLElement>(`#${itemId(selectedIndex)}`)
			?.scrollIntoView({ block: "nearest" });
	});
});
</script>

{#snippet highlighted(text: string)}{#each highlightParts(text) as part}<span class={part.match ? 'text-brand' : ''}>{part.text}</span>{/each}{/snippet}

{#snippet body(item: MentionSuggestion)}
	{#if item.type === "user"}
		<UserAvatar name={item.name} avatarUrl={item.avatarUrl} seed={item.userUuid} size={LIST_ROW_AVATAR.compact} />
		<ListRowText tooltip={item.name}>
			{#snippet title()}{@render highlighted(item.name)}{/snippet}
			{#snippet subtitle()}{item.username ? `@${item.username}` : ""}{/snippet}
		</ListRowText>
	{:else if item.type === "connection"}
		<ConnectionAvatar connector={item.connector} name={item.name} avatarUrl={item.avatarUrl} seed={item.connectionId} size={LIST_ROW_AVATAR.compact} ring="ring-bg-content" />
		<ListRowText tooltip={item.name}>
			{#snippet title()}{@render highlighted(item.name)}{/snippet}
			{#snippet subtitle()}{item.service}{/snippet}
		</ListRowText>
	{:else if item.type === "machine"}
		<span class="relative flex h-9 w-9 shrink-0 items-center justify-center rounded-[10px] bg-bg-hover text-text-tertiary">
			<OsIcon os={item.machine.os} class="h-[18px] w-[18px]" />
			<span class="absolute -right-0.5 -bottom-0.5 h-2 w-2 rounded-full ring-2 ring-bg-content {item.machine.online ? 'bg-success' : 'bg-text-placeholder'}"></span>
		</span>
		<ListRowText tooltip={item.name}>
			{#snippet title()}{@render highlighted(item.name)}{/snippet}
			{#snippet subtitle()}{machinePresence(item.machine, locale) ?? m.machines_online({}, { locale })}{/snippet}
		</ListRowText>
	{:else}
		<SpaceAvatar name={item.name} profile={item.spaceProfile} seed={item.spaceId} size={LIST_ROW_AVATAR.compact} />
		<ListRowText tooltip={item.name}>
			{#snippet title()}{@render highlighted(item.name)}{/snippet}
			{#snippet badge()}{#if item.official}<span class="shrink-0 rounded-full bg-brand/10 px-1.5 py-px text-[10px] font-medium leading-4 text-brand">{m.mention_official({}, { locale })}</span>{/if}{/snippet}
			{#snippet lead()}<span class={`min-w-0 truncate ${item.ownerProfile?.userUuid ? '' : 'text-text-placeholder'}`}>{ownerLabel(item)}</span>{#if item.description}<span class="text-text-placeholder">·</span>{/if}{/snippet}
			{#snippet subtitle()}{item.description}{/snippet}
		</ListRowText>
	{/if}
{/snippet}

{#snippet sectionHeader(value: MentionTab, rows: readonly MentionSuggestion[], index: number, inset: string)}
	{#if startsSection(value, rows, index)}
		{@const item = rows[index]}
		{#if item}<div class={`${inset} pb-1 text-[11px] font-medium text-text-placeholder ${index === 0 ? 'pt-1' : 'pt-2.5'}`}>{kindLabel(item.type)}</div>{/if}
	{/if}
{/snippet}

{#snippet tabs()}
	<!-- svelte-ignore a11y_no_static_element_interactions -->
	<div class="mention-tabs border-b border-border-subtle/70 px-1.5" onpointerdown={(event) => event.preventDefault()}>
		<FilterBar label={m.mention_aria({}, { locale })} role="tablist" activeKey={tab} position={swipe.position} glide={swipe.glide}>
			{#each tabKeys as value (value)}
				<FilterChip
					kind="tab"
					label={tabLabel(value)}
					title={m.mention_tab_hint({}, { locale })}
					active={tab === value}
					disabled={value !== "all" && value !== tab && !view.filled.has(value)}
					tabindex={-1}
					onclick={() => ontab?.(value)}
				/>
			{/each}
			{#snippet trailing()}
				<span class="flex h-4 w-4 items-center justify-center">{#if loading}<Loader2 class="h-3.5 w-3.5 animate-spin text-brand" />{/if}</span>
			{/snippet}
		</FilterBar>
	</div>
{/snippet}

{#if open}
	<div class={`pointer-events-none absolute inset-x-0 z-40 hidden ${layer.desktop}`} role="presentation">
		<div class={`pointer-events-auto mx-1 w-[min(580px,calc(100vw-3rem))] ${layer.card} overflow-hidden rounded-[18px] border border-border-subtle/90 bg-bg-content shadow-[0_18px_60px_rgba(15,23,42,0.18)] outline-none`}>
			{@render tabs()}
			<div bind:this={desktopListEl} class="max-h-[min(50dvh,384px)] min-h-0 overflow-y-auto py-1.5" role="listbox" aria-label={m.mention_aria({}, { locale })} aria-activedescendant={selectedItem ? itemId(selectedIndex) : undefined} tabindex="-1" data-drawer-swipe-ignore {@attach holdHeight}>
				{#if searching(tab, items)}
					<div class="flex items-center gap-2 px-3 py-3 text-[12px] text-text-tertiary"><Loader2 class="h-3.5 w-3.5 animate-spin text-brand" /><span>{m.mention_searching_spaces({}, { locale })}</span></div>
				{:else if items.length === 0}
					<div class="px-4 py-7 text-center">
						<div class="mx-auto flex h-9 w-9 items-center justify-center rounded-full border border-border-subtle bg-bg-primary text-text-tertiary"><SearchSlash class="h-4 w-4" /></div>
						<div class="mt-3 text-[12px] font-medium text-text-primary">{emptyTitle(tab)}</div>
						{#if emptyHint(tab)}<div class="mt-1 text-[11px] text-text-tertiary">{m.mention_hint_public({}, { locale })}</div>{/if}
					</div>
				{:else}
					<div class="space-y-0.5 px-2">
						{#each items as item, index (`${item.type}:${item.id}`)}
							{@const active = index === selectedIndex}
							{@render sectionHeader(tab, items, index, "px-2.5")}
							<button id={itemId(index)} type="button" role="option" aria-selected={active} data-density="compact" class={`group relative flex h-[var(--list-row-height)] w-full items-center gap-[var(--list-row-gap)] rounded-[11px] px-2.5 text-left transition-colors duration-100 ${active ? 'bg-brand/7' : 'hover:bg-bg-hover'}`} onpointerenter={() => onhighlight?.(index)} onpointerdown={(event) => event.preventDefault()} onclick={() => onselect?.(item)}>
								<span class={`absolute left-0 top-2 bottom-2 w-0.5 rounded-full transition-opacity ${active ? 'bg-brand opacity-100' : 'opacity-0'}`}></span>
								{@render body(item)}
								<span class={`flex h-5 w-5 shrink-0 items-center justify-center rounded border border-border-subtle text-text-tertiary transition-opacity ${active ? 'opacity-100' : 'opacity-0'}`}><CornerDownLeft class="h-3 w-3" /></span>
							</button>
						{/each}
					</div>
				{/if}
			</div>
		</div>
	</div>

	<div class={`absolute inset-x-0 z-40 md:hidden ${layer.mobile}`}>
		<div class={`pointer-events-auto mx-1 ${layer.card} overflow-hidden rounded-[22px] border border-border-subtle bg-bg-content shadow-[0_18px_50px_rgba(15,23,42,0.24)]`}>
			{@render tabs()}
			<div class="flex min-h-0 flex-col" {@attach holdHeight}>
				<SwipePager keys={tabKeys} index={tabIndex} onChange={(index) => ontab?.(tabKeys[index] ?? "all")} onPosition={swipe.track}>
					{#snippet page(index, current)}
						{@const pageTab = tabKeys[index] ?? "all"}
						{@const rows = current ? items : buildMentionView(frame, pageTab, order).items}
						<div class="max-h-[min(42dvh,360px)] min-h-0 overflow-y-auto py-1" data-drawer-swipe-ignore>
							{#if searching(pageTab, rows)}
								<div class="flex items-center gap-2 px-4 py-4 text-[12px] text-text-tertiary"><Loader2 class="h-3.5 w-3.5 animate-spin text-brand" /><span>{m.mention_searching_spaces({}, { locale })}</span></div>
							{:else if rows.length === 0}
								<div class="px-4 py-6 text-center"><div class="text-[12px] font-medium text-text-primary">{emptyTitle(pageTab)}</div>{#if emptyHint(pageTab)}<div class="mt-1 text-[11px] text-text-tertiary">{m.mention_hint_typing({}, { locale })}</div>{/if}</div>
							{:else}
								{#each rows as item, row (`${item.type}:${item.id}`)}
									{@render sectionHeader(pageTab, rows, row, "px-4")}
									<button type="button" data-density="compact" class={`flex h-[var(--list-row-height)] w-full items-center gap-[var(--list-row-gap)] px-4 text-left transition-colors active:bg-bg-hover ${current && row === selectedIndex ? 'bg-brand/7' : ''}`} onpointerdown={(event) => event.preventDefault()} onclick={() => onselect?.(item)}>
										{@render body(item)}
									</button>
								{/each}
							{/if}
						</div>
					{/snippet}
				</SwipePager>
			</div>
		</div>
	</div>
{/if}
