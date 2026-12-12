<script lang="ts">
import type { ContentBlock } from "@cohub/protocol/core";
import type {
	GlobalSearchResult,
	PaletteOverviewResponse,
	SpaceRecord,
} from "@neta-art/cohub";
import {
	CornerDownRight,
	Loader2,
	Search,
	Settings2,
	TerminalSquare,
	X,
} from "lucide-svelte";
import { onMount, tick, untrack } from "svelte";
import { MediaQuery, SvelteMap } from "svelte/reactivity";
import { openAbout } from "#lib/about.ts";
import { getCacheUserKey } from "#lib/cache/keys.ts";
import {
	getCachedSpacePage,
	setCachedSpacePage,
} from "#lib/cache/space-list-page-cache.ts";
import {
	insertLocalCommands,
	resolveLocalCommandItems,
	settingsCommandSection,
	withLocalCommands,
} from "#lib/command-palette/commands.ts";
import {
	getCommandPaletteDefaultItems,
	getLocalPaletteOverview,
	spaceRecordToCommandItem,
} from "#lib/command-palette/default-items.ts";
import {
	absorbLensPrefix,
	buildSearchPlan,
	COMMAND_PALETTE_LENSES,
	type CommandPaletteLens,
	lensOf,
} from "#lib/command-palette/lens.ts";
import {
	commandLensLabel,
	commandLensPlaceholder,
} from "#lib/command-palette/lens-copy.ts";
import { searchLocalCommandItems } from "#lib/command-palette/local-search.ts";
import {
	commandItemKey,
	remoteToItem,
} from "#lib/command-palette/merge-results.ts";
import {
	type CommandPaletteHistoryEntry,
	type CommandPaletteIntent,
	OPEN_COMMAND_PALETTE_EVENT,
	type OpenCommandPaletteDetail,
} from "#lib/command-palette/open.ts";
import {
	getPaletteOverviewSnapshot,
	revalidatePaletteOverview,
	schedulePaletteOverviewRevalidate,
} from "#lib/command-palette/palette-overview.ts";
import { mergeLocalOverviewIntoSnapshot } from "#lib/command-palette/palette-overview-local.ts";
import { parseCommandPaletteQuery } from "#lib/command-palette/query.ts";
import {
	getRecentCommandItems,
	openCommandItem,
	rememberCommandItem,
} from "#lib/command-palette/recent.ts";
import {
	clearRecentQueries,
	getRecentQueries,
	type RecentQuery,
	rememberRecentQuery,
} from "#lib/command-palette/recent-queries.ts";
import { searchRemoteCommandItems } from "#lib/command-palette/remote-search.ts";
import { getRemoteResourceTypes } from "#lib/command-palette/scope.ts";
import {
	sortCommandItems,
	textMatchScore,
} from "#lib/command-palette/score.ts";
import type { CommandPaletteItem } from "#lib/command-palette/types.ts";
import CommandPaletteLensBar from "#lib/components/command-palette/CommandPaletteLensBar.svelte";
import CommandPaletteRecentQueries from "#lib/components/command-palette/CommandPaletteRecentQueries.svelte";
import CommandPaletteResultRow from "#lib/components/command-palette/CommandPaletteResultRow.svelte";
import FilterBar from "#lib/components/list-page/FilterBar.svelte";
import FilterChip from "#lib/components/list-page/FilterChip.svelte";
import ListRowSkeleton from "#lib/components/list-page/ListRowSkeleton.svelte";
import type { FixedListRowDensity } from "#lib/components/list-page/list-row.ts";
import SwipePager from "#lib/components/list-page/SwipePager.svelte";
import { SwipeTabs } from "#lib/components/list-page/swipe-tabs.svelte.ts";
import { settingsSectionLabel } from "#lib/components/settings-section.ts";
import ToolCallList from "#lib/components/ToolCallList.svelte";
import { getLocale } from "#lib/i18n/locale.svelte.ts";
import { isComposingKeyboardEvent, isKeyboardClaimed } from "#lib/keyboard.ts";
import { isSpaceIdSegment } from "#lib/library-routes.ts";
import { m } from "#lib/paraglide/messages.js";
import { sdk } from "#lib/sdk.ts";
import { StableResults } from "#lib/search/result-frame.svelte.ts";
import { pickTypedResults } from "#lib/search/result-frame.ts";
import { filterSpacePickerItems } from "#lib/space-picker-model.ts";
import { buildUserNewSessionRoute } from "#lib/space-routes.ts";
import { authStore } from "#lib/stores/auth.svelte.ts";
import { billingCatalogStore } from "#lib/stores/billing-catalog.svelte.ts";
import { getRecentSpaces } from "#lib/stores/recent-space.ts";
import { toSpaceIdPath } from "#lib/stores/space-address.ts";
import {
	getCachedSpaceFilterPref,
	type SpaceFilterPref,
	setCachedSpaceFilterPref,
} from "#lib/stores/space-picker-filter.ts";
import { toggleSpacePin } from "#lib/stores/space-pins.svelte.ts";
import { afterNavigate, goto } from "$app/navigation";
import { page } from "$app/state";

/** Immediately reflect pin state on rendered items after a toggle. */
function syncPinStateInItems(spaceId: string, isPinned: boolean) {
	const patch = <T extends { type: string; spaceId: string }>(
		result: { key: string; items: T[] } | null,
	) =>
		result && {
			...result,
			items: result.items.map((item) =>
				item.type === "space" && item.spaceId === spaceId
					? { ...item, isPinned }
					: item,
			),
		};
	defaultResult = patch(defaultResult);
	localResult = patch(localResult);
	remoteResult = patch(remoteResult);
	if (defaultResult) landingCache.set(defaultResult.key, defaultResult.items);
}

function togglePin(item: CommandPaletteItem) {
	const wasPinned = item.isPinned ?? false;
	syncPinStateInItems(item.spaceId, !wasPinned);
	void toggleSpacePin(item.spaceId).catch((error) => {
		console.warn("[command-palette] pin toggle failed", error);
		syncPinStateInItems(item.spaceId, wasPinned);
	});
}

const MIN_QUERY_LENGTH = 2;
const locale = $derived(getLocale());
const RESULT_LIMIT = 30;
const DEBOUNCE_MS = 180;
const REMOTE_GRACE_MS = 500;
const POINTER_HOVER_ARM_MS = 220;
const fullScreen = new MediaQuery("max-width: 640px");
const rowDensity = $derived<FixedListRowDensity>(
	fullScreen.current ? "comfortable" : "compact",
);

type KeyedItems = { key: string; items: CommandPaletteItem[] };

let open = $state(false);
let lens = $state<CommandPaletteLens>("all");
const lensSnapshots = new SvelteMap<string, CommandPaletteItem[]>();
let query = $state("");
let openIntent = $state<CommandPaletteIntent>("navigate");
let historyBacked = false;
let recentQueries = $state<RecentQuery[]>([]);
let inputEl = $state<HTMLInputElement | null>(null);
let resultsEl = $state<HTMLDivElement | null>(null);
let activeIndex = $state(0);
let suppressPointerHover = $state(false);
let pointerHoverTimer: number | null = null;
let defaultResult = $state.raw<KeyedItems | null>(null);
let localResult = $state.raw<KeyedItems | null>(null);
let remoteResult = $state.raw<{
	key: string;
	items: GlobalSearchResult[];
} | null>(null);
let fallbackKey = $state<string | null>(null);
let remoteError = $state<string | null>(null);
let archivedResult = $state.raw<{
	query: string;
	items: CommandPaletteItem[];
} | null>(null);
let archivedDone = $state(true);
let archivedToken = 0;
const results = new StableResults<CommandPaletteItem>(commandItemKey);
const landingCache = new Map<string, CommandPaletteItem[]>();
let debounceTimer: number | null = null;
let graceTimer: number | null = null;
let localController: AbortController | null = null;
let remoteController: AbortController | null = null;
let searchToken = 0;
let runMode = $state(false);
let runCommand = $state("");
let runTaskId = $state<string | null>(null);
let runProgress = $state<ContentBlock[] | null>(null);
let runResult = $state<ContentBlock[] | null>(null);
let runStatus = $state<"idle" | "queued" | "running" | "done" | "failed">(
	"idle",
);
let runError = $state("");
let runPollTimer: number | null = null;
let scheduledSearchKey: string | null = null;
let lastLandingScope: LandingScope | null = null;
let warmScheduled = false;
let queuedEnter = $state.raw<{ key: string; event: KeyboardEvent } | null>(
	null,
);

type SpaceFilter = SpaceFilterPref | "archived";
let spaceFilter = $state<SpaceFilter>("all");

// Pagination for Space Picker mode: load larger page sizes (e.g. 50 items per page)
// and dynamically render more as user scrolls.
const SPACE_PAGE_SIZE = 50;
let spaceDisplayLimit = $state(SPACE_PAGE_SIZE);

function handleResultsScroll(event: Event) {
	if (!isSpacePickerMode || runMode) return;
	const target = event.currentTarget as HTMLElement | null;
	if (!target) return;
	// When scrolled within 100px of bottom, reveal next page
	if (target.scrollTop + target.clientHeight >= target.scrollHeight - 100) {
		if (spaceDisplayLimit < results.items.length) {
			spaceDisplayLimit += SPACE_PAGE_SIZE;
		}
	}
}

// Space filter reset on change
$effect(() => {
	spaceFilter;
	lens;
	query;
	open;
	spaceDisplayLimit = SPACE_PAGE_SIZE;
});

const currentSpaceId = $derived.by(() => {
	const match = toSpaceIdPath(page.url.pathname).match(/^\/spaces\/([^/]+)/);
	const id = match?.[1] ?? null;
	return isSpaceIdSegment(id) ? id : null;
});
const searchPlan = $derived(buildSearchPlan(lens, query));
const activeLens = $derived(lensOf(searchPlan.resourceTypes));
const trimmedQuery = $derived(searchPlan.query.trim());
const hasLabelScope = $derived(
	Boolean(searchPlan.labelRef && searchPlan.resourceTypes?.includes("label")),
);
const typeLabel = $derived(
	searchPlan.resourceTypes?.length
		? searchPlan.resourceTypes
				.map((type) => commandLensLabel(type, locale))
				.join(" + ")
		: null,
);
const title = $derived(
	runMode
		? m.command_run_title({}, { locale })
		: openIntent === "new-chat"
			? m.chats_new_chat_in({}, { locale })
			: m.command_title({}, { locale }),
);
const placeholder = $derived(
	runMode
		? m.command_run_placeholder({}, { locale })
		: commandLensPlaceholder(activeLens ?? "all", locale),
);
const showLensBar = $derived(!runMode && openIntent !== "new-chat");
const isSpacePickerMode = $derived(
	openIntent === "new-chat" ||
		(searchPlan.resourceTypes?.length === 1 &&
			searchPlan.resourceTypes[0] === "space"),
);
const hasRecentQueries = $derived(
	!runMode && !query.trim() && recentQueries.length > 0,
);
const resultLimit = $derived(
	isSpacePickerMode ? SPACE_PAGE_SIZE : RESULT_LIMIT,
);
function recentItemsFor(plan: typeof searchPlan) {
	const items = getRecentCommandItems();
	if (!plan.resourceTypes) return items;
	return items.filter((item) => plan.resourceTypes?.includes(item.type));
}
function localizedCommandTitle(item: CommandPaletteItem) {
	if (item.id === "manage-spaces") return m.spaces_manage({}, { locale });
	if (item.id === "connections") return m.library_connections({}, { locale });
	if (item.id === "about") return m.about_title({}, { locale });
	const section = settingsCommandSection(item);
	return section ? settingsSectionLabel(section, locale) : null;
}

function localizedCommandExcerpt(item: CommandPaletteItem) {
	if (item.id === "manage-spaces")
		return m.spaces_search_placeholder({}, { locale });
	if (item.id === "connections") return m.nav_tab_library({}, { locale });
	if (item.id === "about") return m.about_excerpt({}, { locale });
	return settingsCommandSection(item) ? m.nav_settings({}, { locale }) : null;
}

const localCommands = $derived(
	resolveLocalCommandItems(searchPlan, localizedCommandTitle)
		.filter(
			(item) =>
				billingCatalogStore.available ||
				settingsCommandSection(item) !== "billing",
		)
		.map((item) => ({
			...item,
			title: localizedCommandTitle(item) ?? item.title,
			excerpt: localizedCommandExcerpt(item) ?? item.excerpt,
		})),
);
const myUserUuid = $derived(authStore.userUuid);
const filteredSpaceItems = $derived.by(() => {
	if (!isSpacePickerMode || spaceFilter === "archived") return null;
	const pickerFilter = spaceFilter;
	if (pickerFilter === "all" || pickerFilter === "recent") {
		return (items: CommandPaletteItem[]) =>
			items.filter((item) => item.type !== "space" || !item.isArchived);
	}
	return (items: CommandPaletteItem[]) =>
		items.filter(
			(item) =>
				item.type !== "space" ||
				filterSpacePickerItems(
					[
						{
							id: item.spaceId,
							name: item.spaceName,
							ownerUserUuid: item.ownerProfile?.userUuid,
							isPinned: item.isPinned,
							isArchived: item.isArchived,
						},
					],
					pickerFilter,
					"",
					myUserUuid,
				).length > 0,
		);
});
const isLongQuery = $derived(trimmedQuery.length >= 12);
const landingMode = $derived(
	trimmedQuery.length < MIN_QUERY_LENGTH && !hasLabelScope,
);
const archivedView = $derived(isSpacePickerMode && spaceFilter === "archived");
const remoteApplicable = $derived.by(() => {
	const types = getRemoteResourceTypes(searchPlan);
	return !types || types.length > 0;
});
const searchKey = $derived(
	searchKeyFor(openIntent, spaceFilter, searchPlan, currentSpaceId),
);
const frameKey = $derived(
	`${archivedView ? "archived" : searchKey}\n${trimmedQuery}`,
);
const remoteLanded = $derived(remoteResult?.key === searchKey);

function matchesLandingQuery(item: CommandPaletteItem, query: string) {
	return (
		textMatchScore(item.title, query) > 0 ||
		textMatchScore(item.spaceName, query) > 0
	);
}

function landingItems() {
	const list = defaultResult?.key === searchKey ? defaultResult.items : null;
	if (!list) return null;
	const narrowed = trimmedQuery
		? list.filter((item) => matchesLandingQuery(item, trimmedQuery))
		: list;
	return withLocalCommands(narrowed, localCommands, resultLimit);
}

function typedItems() {
	const local =
		localResult?.key === searchKey
			? sortCommandItems(localResult.items, isLongQuery)
			: null;
	const remote = remoteLanded ? remoteResult?.items.map(remoteToItem) : null;
	const picked = pickTypedResults({
		local,
		remote: remote ?? null,
		remoteApplicable,
		fallback: fallbackKey === searchKey,
		idOf: commandItemKey,
	});
	if (!picked) return null;
	const limit = fallbackKey === searchKey ? resultLimit * 2 : resultLimit;
	return insertLocalCommands(picked, localCommands, limit, isLongQuery);
}

const sourceItems = $derived.by((): CommandPaletteItem[] | null => {
	if (archivedView)
		return archivedResult?.query === trimmedQuery ? archivedResult.items : null;
	let items = landingMode ? landingItems() : typedItems();
	if (!items) return null;
	// New-chat intent is space-only: keep spaces + New Space, drop the rest.
	if (openIntent === "new-chat") {
		items = items.filter(
			(item) =>
				item.type === "space" ||
				(item.type === "command" && item.id === "new-space"),
		);
	}
	return filteredSpaceItems ? filteredSpaceItems(items) : items;
});
const renderedItems = $derived(
	isSpacePickerMode ? results.items.slice(0, spaceDisplayLimit) : results.items,
);
const holding = $derived(!results.settledFor(frameKey));
const isSearching = $derived(
	holding ||
		(archivedView
			? !archivedDone
			: !landingMode && remoteApplicable && !remoteLanded && !remoteError),
);
const swipeable = $derived(
	fullScreen.current && showLensBar && activeLens !== null,
);
const lensIndex = $derived(
	activeLens ? COMMAND_PALETTE_LENSES.indexOf(activeLens) : 0,
);
const lensTabs = new SwipeTabs(() => ({
	index: lensIndex,
	enabled: swipeable,
}));
const lensPosition = $derived(activeLens ? lensTabs.position : null);
const runBlocks = $derived(runResult ?? runProgress ?? []);
const statusText = $derived.by(() => {
	const label = typeLabel ?? m.command_type_default({}, { locale });
	if (landingMode) {
		return renderedItems.length > 0
			? m.command_status_filter({ label }, { locale })
			: m.command_status_search_initial(
					{ label: label.toLowerCase() },
					{ locale },
				);
	}
	if (holding) return m.command_status_searching({ label }, { locale });
	if (remoteError)
		return m.command_status_local({ label, error: remoteError }, { locale });
	if (isSearching)
		return m.command_status_server(
			{ label, count: renderedItems.length },
			{ locale },
		);
	const count = renderedItems.length;
	return count === 1
		? m.command_status_done({ label, count }, { locale })
		: m.command_status_done_many({ label, count }, { locale });
});

function armPointerHover() {
	suppressPointerHover = true;
	if (pointerHoverTimer != null) window.clearTimeout(pointerHoverTimer);
	pointerHoverTimer = window.setTimeout(() => {
		suppressPointerHover = false;
		pointerHoverTimer = null;
	}, POINTER_HOVER_ARM_MS);
}

function handleResultPointerMove(index: number) {
	if (suppressPointerHover) return;
	activeIndex = index;
}

function remoteSearchSpaceId(
	spaceId: string | null,
	remoteResourceTypes: ReturnType<typeof getRemoteResourceTypes>,
) {
	if (!spaceId) return undefined;
	if (!remoteResourceTypes || remoteResourceTypes.includes("space"))
		return undefined;
	return spaceId;
}

function handleCommandInput(event: Event) {
	const input = event.currentTarget as HTMLInputElement;
	const value = input.value;
	if (runMode) {
		runCommand = value;
		if (runStatus !== "running" && runStatus !== "queued") {
			runTaskId = null;
			runProgress = null;
			runResult = null;
			runError = "";
			runStatus = "idle";
		}
		return;
	}
	const next =
		openIntent === "new-chat"
			? { lens, input: value }
			: absorbLensPrefix(lens, value);
	// Set the DOM value directly: `query` may not change (`s:` → "").
	if (next.input !== value) input.value = next.input;
	query = next.input;
	if (next.lens !== lens) selectLens(next.lens);
	widenSpaceFilter();
}

function widenSpaceFilter() {
	if (query.trim() && isSpacePickerMode && spaceFilter !== "archived")
		spaceFilter = "all";
}

function selectLens(next: CommandPaletteLens) {
	const parsed = parseCommandPaletteQuery(query);
	if (parsed.explicitTypeFilter) query = parsed.query;
	if (next === "space" && lens !== "space")
		spaceFilter = getCachedSpaceFilterPref();
	const preview = next === activeLens ? null : (previewFor(next) ?? []);
	lens = next;
	if (preview) results.preview(frameKey, preview);
	activeIndex = 0;
	refocusInput();
}

function snapshotKey(target: CommandPaletteLens) {
	return `${target === "space" ? spaceFilter : ""}:${target}\n${query}`;
}

function previewFor(target: CommandPaletteLens) {
	const snapshot = lensSnapshots.get(snapshotKey(target));
	if (snapshot) return snapshot;
	if (activeLens !== "all" || target === "all") return null;
	if (target === "space" && spaceFilter !== "all") return null;
	return renderedItems.filter((item) => item.type === target);
}

function bindResults(node: HTMLDivElement) {
	resultsEl = node;
	return () => {
		if (resultsEl === node) resultsEl = null;
	};
}

function refocusInput() {
	if (!fullScreen.current) inputEl?.focus();
}

function clearInput() {
	if (runMode) runCommand = "";
	else query = "";
	activeIndex = 0;
	inputEl?.focus();
}

function pickRecentQuery(entry: RecentQuery) {
	selectLens(entry.lens);
	query = entry.query;
	widenSpaceFilter();
}

function forgetRecentQueries() {
	clearRecentQueries(getCacheUserKey());
	recentQueries = [];
	refocusInput();
}

function dismissKeyboard() {
	if (document.activeElement === inputEl) inputEl?.blur();
}

const SPACE_FILTER_KEYS: SpaceFilter[] = [
	"recent",
	"all",
	"mine",
	"pinned",
	"archived",
];

function selectSpaceFilter(next: SpaceFilter) {
	spaceFilter = next;
	if (next !== "archived") setCachedSpaceFilterPref(next);
	activeIndex = 0;
}

function spaceFilterLabel(key: SpaceFilter) {
	switch (key) {
		case "recent":
			return m.command_recent({}, { locale });
		case "all":
			return m.command_all({}, { locale });
		case "mine":
			return m.command_mine({}, { locale });
		case "pinned":
			return m.command_pinned({}, { locale });
		case "archived":
			return m.spaces_archived({}, { locale });
	}
}

function loadArchivedSpaces(searchQuery: string) {
	const token = ++archivedToken;
	archivedDone = false;
	const q = searchQuery.trim();
	const toItems = (spaces: SpaceRecord[]) =>
		spaces
			.filter((space) => space.isArchived)
			.map((space, rank) =>
				spaceRecordToCommandItem(space, rank, currentSpaceId),
			);
	void getCachedSpacePage("archived", q)
		.then((cached) => {
			if (token === archivedToken && cached)
				archivedResult = { query: q, items: toItems(cached.items) };
		})
		.catch(() => undefined);
	const timer = window.setTimeout(
		() => {
			if (token !== archivedToken) return;
			void sdk.spaces
				.list({ limit: SPACE_PAGE_SIZE, filter: "archived", query: q })
				.then((page) => {
					if (token !== archivedToken) return;
					archivedResult = { query: q, items: toItems(page.items) };
					void setCachedSpacePage("archived", q, page).catch(() => undefined);
				})
				.catch((error) => {
					if (token !== archivedToken) return;
					console.warn("[command-palette] archived spaces failed", error);
					if (archivedResult?.query !== q)
						archivedResult = { query: q, items: [] };
				})
				.finally(() => {
					if (token === archivedToken) archivedDone = true;
				});
		},
		q ? DEBOUNCE_MS : 0,
	);
	return () => window.clearTimeout(timer);
}

function handleSpaceFilterKeydown(event: KeyboardEvent, current: SpaceFilter) {
	const currentIndex = SPACE_FILTER_KEYS.indexOf(current);
	let nextIndex = -1;
	if (event.key === "ArrowRight")
		nextIndex = (currentIndex + 1) % SPACE_FILTER_KEYS.length;
	if (event.key === "ArrowLeft")
		nextIndex =
			(currentIndex - 1 + SPACE_FILTER_KEYS.length) % SPACE_FILTER_KEYS.length;
	if (event.key === "Home") nextIndex = 0;
	if (event.key === "End") nextIndex = SPACE_FILTER_KEYS.length - 1;
	if (nextIndex < 0) return;
	event.preventDefault();
	const next =
		SPACE_FILTER_KEYS[
			Math.min(Math.max(nextIndex, 0), SPACE_FILTER_KEYS.length - 1)
		];
	if (!next) return;
	selectSpaceFilter(next);
	void tick().then(() =>
		document.getElementById(`command-space-filter-${next}`)?.focus(),
	);
}

function resetRunState() {
	runMode = false;
	runCommand = "";
	runTaskId = null;
	runProgress = null;
	runResult = null;
	runStatus = "idle";
	runError = "";
	if (runPollTimer != null) window.clearInterval(runPollTimer);
	runPollTimer = null;
}

const SPACE_WARM_TTL_MS = 60_000;
let lastSpaceWarmAt = 0;

function warmSpacePickerCache() {
	const auth = authStore.userUuid;
	if (!auth) return;
	const now = Date.now();
	if (now - lastSpaceWarmAt < SPACE_WARM_TTL_MS) return;
	lastSpaceWarmAt = now;
	void sdk.spaces
		.list({
			limit: 50,
			filter: "all",
			recentSpaces: getRecentSpaces(auth).map((entry) => ({
				id: entry.spaceId,
				timestamp: entry.timestamp,
			})),
		})
		.then((page) => setCachedSpacePage("all", "", page))
		.catch(() => {
			lastSpaceWarmAt = 0;
		});
}

function openPalette(detail?: OpenCommandPaletteDetail, restored = false) {
	openIntent = detail?.intent ?? "navigate";
	const initial = absorbLensPrefix(detail?.lens ?? "all", detail?.query ?? "");
	lens = openIntent === "new-chat" ? "space" : initial.lens;
	query = initial.input;
	spaceFilter = getCachedSpaceFilterPref();
	widenSpaceFilter();
	recentQueries = getRecentQueries(getCacheUserKey());
	activeIndex = 0;
	armPointerHover();
	resetRunState();
	open = true;
	historyBacked = restored || fullScreen.current;
	if (historyBacked && !restored) writeHistoryEntry();
	if (!restored || !fullScreen.current)
		void tick().then(() => inputEl?.focus());
	warmSpacePickerCache();
}

function writeHistoryEntry() {
	const commandPalette: CommandPaletteHistoryEntry = {
		lens,
		query,
		intent: openIntent,
	};
	void goto("", {
		shallow: true,
		replace: Boolean(page.state.commandPalette),
		state: { ...page.state, commandPalette },
	});
}

function closePalette() {
	if (historyBacked && page.state.commandPalette) history.back();
	teardownPalette();
}

function teardownPalette() {
	open = false;
	historyBacked = false;
	lens = "all";
	query = "";
	openIntent = "navigate";
	spaceFilter = getCachedSpaceFilterPref();
	activeIndex = 0;
	results.reset();
	queuedEnter = null;
	defaultResult = null;
	localResult = null;
	remoteResult = null;
	fallbackKey = null;
	archivedResult = null;
	lensSnapshots.clear();
	warmWhenIdle();
	searchToken += 1;
	scheduledSearchKey = null;
	localController?.abort();
	remoteController?.abort();
	resetRunState();
}

async function leavePalette(navigate: () => Promise<unknown>) {
	if (openIntent === "navigate" && query.trim().length >= MIN_QUERY_LENGTH)
		recentQueries = rememberRecentQuery(getCacheUserKey(), { lens, query });
	if (historyBacked && page.state.commandPalette) writeHistoryEntry();
	await navigate();
	closePalette();
}

function openSpacesManager(event: MouseEvent) {
	if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey)
		return;
	event.preventDefault();
	void leavePalette(() => goto("/spaces"));
}

function resetSearch() {
	localController?.abort();
	remoteController?.abort();
	if (debounceTimer != null) window.clearTimeout(debounceTimer);
	if (graceTimer != null) window.clearTimeout(graceTimer);
	remoteError = null;
	activeIndex = 0;
}

function searchKeyFor(
	intent: CommandPaletteIntent,
	filter: SpaceFilter,
	plan: typeof searchPlan,
	spaceId: string | null,
) {
	const picker =
		intent === "new-chat" ||
		(plan.resourceTypes?.length === 1 && plan.resourceTypes[0] === "space");
	const q = plan.query.trim();
	const typed =
		q.length >= MIN_QUERY_LENGTH ||
		Boolean(plan.labelRef && plan.resourceTypes?.includes("label"));
	return [
		getCacheUserKey(),
		intent,
		picker ? filter : "",
		plan.resourceTypes?.join(",") ?? "",
		plan.labelRef ?? "",
		typed ? `${spaceId ?? ""}:${q}` : "",
	].join("|");
}

type LandingScope = {
	key: string;
	plan: typeof searchPlan;
	overview: boolean;
};

function landingScope(
	intent: CommandPaletteIntent,
	filter: SpaceFilter,
	plan: typeof searchPlan,
): LandingScope {
	const picker =
		intent === "new-chat" ||
		(plan.resourceTypes?.length === 1 && plan.resourceTypes[0] === "space");
	return {
		key: searchKeyFor(intent, filter, plan, null),
		plan,
		overview: picker && filter === "recent",
	};
}

function buildLandingItems(
	scope: LandingScope,
	overview: PaletteOverviewResponse | null,
	signal?: AbortSignal,
) {
	return getCommandPaletteDefaultItems({
		...scope.plan,
		currentSpaceId,
		signal,
		viewerUserUuid: myUserUuid,
		paletteOverview: overview,
	});
}

async function buildLanding(scope: LandingScope, signal?: AbortSignal) {
	if (!scope.overview) return buildLandingItems(scope, null, signal);
	const snapshot = getPaletteOverviewSnapshot().data;
	const local = await getLocalPaletteOverview({
		signal,
		viewerUserUuid: myUserUuid,
	});
	return buildLandingItems(
		scope,
		snapshot?.spaces.length
			? mergeLocalOverviewIntoSnapshot(snapshot, local)
			: local,
		signal,
	);
}

function loadLandingList(scope: LandingScope, token: number) {
	const { key } = scope;
	lastLandingScope = scope;
	const cached = landingCache.get(key);
	if (cached) defaultResult = { key, items: cached };
	localController = new AbortController();
	const signal = localController.signal;
	const land = (items: CommandPaletteItem[]) => {
		landingCache.set(key, items);
		if (token === searchToken) defaultResult = { key, items };
	};
	void buildLanding(scope, signal).then(land, (error: unknown) => {
		if ((error as Error)?.name === "AbortError") return;
		console.warn("[command-palette] landing list failed", error);
		if (token === searchToken && defaultResult?.key !== key)
			defaultResult = { key, items: recentItemsFor(scope.plan) };
	});
	if (!scope.overview) return;
	// Detached from the search signal so the refetch survives tab changes.
	void revalidatePaletteOverview()
		.then((fresh) =>
			fresh && token === searchToken
				? buildLandingItems(scope, fresh, signal)
				: null,
		)
		.then((items) => items && land(items))
		.catch(() => undefined);
}

function scheduleSearch(plan: typeof searchPlan, spaceId: string | null) {
	const key = searchKeyFor(openIntent, spaceFilter, plan, spaceId);
	if (scheduledSearchKey === key) return;
	scheduledSearchKey = key;
	resetSearch();
	const token = ++searchToken;
	const q = plan.query.trim();
	const isLabelScope = Boolean(
		plan.labelRef && plan.resourceTypes?.includes("label"),
	);
	if (q.length < MIN_QUERY_LENGTH && !isLabelScope) {
		loadLandingList(landingScope(openIntent, spaceFilter, plan), token);
		return;
	}

	localController = new AbortController();
	const localSignal = localController.signal;
	let standingIn = false;
	const standIn = () => {
		if (token !== searchToken || standingIn) return;
		standingIn = true;
		fallbackKey = key;
		void searchLocalCommandItems(q, {
			signal: localSignal,
			resourceTypes: plan.resourceTypes,
			labelRef: plan.labelRef,
			viewerUserUuid: myUserUuid,
		})
			.then((items) => {
				if (token === searchToken) localResult = { key, items };
			})
			.catch((error) => {
				if (error?.name === "AbortError") return;
				console.warn("[command-palette] local search failed", error);
				if (token === searchToken) localResult = { key, items: [] };
			});
	};

	const remoteResourceTypes = getRemoteResourceTypes(plan);
	if (remoteResourceTypes && remoteResourceTypes.length === 0) {
		localResult = { key, items: [] };
		return;
	}
	remoteController = new AbortController();
	debounceTimer = window.setTimeout(() => {
		graceTimer = window.setTimeout(standIn, REMOTE_GRACE_MS);
		void searchRemoteCommandItems(q, {
			signal: remoteController?.signal,
			limit: RESULT_LIMIT,
			types: remoteResourceTypes,
			spaceId: remoteSearchSpaceId(spaceId, remoteResourceTypes),
			labelRef: plan.labelRef,
		})
			.then(({ items, degraded }) => {
				if (token !== searchToken) return;
				remoteResult = { key, items };
				remoteError = null;
				if (degraded) standIn();
			})
			.catch((error) => {
				if (token !== searchToken || error?.name === "AbortError") return;
				remoteError =
					error instanceof Error ? error.message : "server unavailable";
				standIn();
			})
			.finally(() => {
				if (token === searchToken && graceTimer != null)
					window.clearTimeout(graceTimer);
			});
	}, DEBOUNCE_MS);
}

function openRunCommandMode() {
	runMode = true;
	runCommand = "";
	runTaskId = null;
	runProgress = null;
	runResult = null;
	runStatus = "idle";
	runError = "";
	activeIndex = 0;
	void tick().then(() => inputEl?.focus());
}

async function submitRunCommand() {
	if (!currentSpaceId) {
		runError = m.command_open_space({}, { locale });
		runStatus = "failed";
		return;
	}
	if (!runCommand.trim() || runStatus === "running" || runStatus === "queued")
		return;
	runError = "";
	runStatus = "queued";
	try {
		const { taskRunId } = await sdk.space(currentSpaceId).runCommand({
			command: runCommand.trim(),
		});
		runTaskId = taskRunId;
		runProgress = null;
		runResult = null;
		runStatus = "running";
		if (runPollTimer != null) window.clearInterval(runPollTimer);
		const poll = async () => {
			if (!runTaskId) return;
			try {
				const { run, progress } = await sdk.tasks.get(runTaskId);
				runProgress =
					(progress as { content?: ContentBlock[] } | null)?.content ?? null;
				if (run.status === "completed") {
					runStatus = "done";
					runResult =
						(run.result as { content?: ContentBlock[] } | null)?.content ??
						null;
					if (runPollTimer != null) window.clearInterval(runPollTimer);
					runPollTimer = null;
					return;
				}
				if (run.status === "failed") {
					runStatus = "failed";
					runError = run.errorMessage ?? m.command_failed({}, { locale });
					if (runPollTimer != null) window.clearInterval(runPollTimer);
					runPollTimer = null;
				}
			} catch (error) {
				console.warn("[command-palette] command polling failed", error);
			}
		};
		await poll();
		runPollTimer = window.setInterval(() => void poll(), 1000);
	} catch (error) {
		runStatus = "failed";
		runError =
			error instanceof Error
				? error.message
				: m.command_run_failed({}, { locale });
	}
}

function wantsNewTab(event: KeyboardEvent | MouseEvent) {
	return (
		event.metaKey ||
		event.ctrlKey ||
		(event instanceof MouseEvent && event.button === 1)
	);
}

function openInNewTab(item: CommandPaletteItem | undefined) {
	if (!item?.href || item.id === "run-command" || openIntent !== "navigate")
		return false;
	rememberCommandItem(item);
	window.open(item.href, "_blank", "noopener");
	closePalette();
	return true;
}

async function activate(
	item: CommandPaletteItem | undefined,
	event?: KeyboardEvent | MouseEvent,
) {
	if (!item) return;
	if (event && wantsNewTab(event) && openInNewTab(item)) return;
	if (item.id === "run-command") {
		// Not meaningful while picking a space for new chat.
		if (openIntent === "new-chat") return;
		openRunCommandMode();
		return;
	}
	if (item.id === "about") {
		if (openIntent !== "new-chat") await leavePalette(openAbout);
		return;
	}
	// New-chat intent: only space (or create-space) actions are valid.
	if (openIntent === "new-chat") {
		if (item.type === "space" && item.spaceId) {
			const spaceId = item.spaceId;
			rememberCommandItem(item);
			await leavePalette(() =>
				goto(buildUserNewSessionRoute(spaceId), {
					reset: false,
				}),
			);
			return;
		}
		if (item.type === "command" && item.id === "new-space") {
			await leavePalette(() => openCommandItem(item));
			return;
		}
		// Ignore chats and labels — keep the palette open for a real space pick.
		return;
	}
	await leavePalette(() => openCommandItem(item));
}

function moveActive(delta: number) {
	if (renderedItems.length === 0) {
		activeIndex = 0;
		return;
	}
	activeIndex = Math.min(
		Math.max(activeIndex + delta, 0),
		renderedItems.length - 1,
	);
}

async function scrollActiveIntoView() {
	if (!open) return;
	await tick();
	resultsEl
		?.querySelector<HTMLElement>(".command-result.active")
		?.scrollIntoView({ block: "nearest" });
}

function handlePaletteKeydown(event: KeyboardEvent) {
	if (event.key === "Escape") {
		event.preventDefault();
		if (runMode) {
			if (runStatus === "running" || runStatus === "queued") {
				closePalette();
				return;
			}
			if (runCommand.trim()) {
				runMode = false;
				runStatus = "idle";
				return;
			}
		}
		closePalette();
		return;
	}
	if (isComposingKeyboardEvent(event)) return;
	if ((event.target as HTMLElement | null)?.closest("button, a")) return;
	if (runMode) {
		if (event.key === "Enter") {
			event.preventDefault();
			void submitRunCommand();
		}
		return;
	}
	if (
		event.key === "ArrowDown" ||
		(event.ctrlKey && event.key.toLowerCase() === "n")
	) {
		event.preventDefault();
		moveActive(1);
		return;
	}
	if (
		event.key === "ArrowUp" ||
		(event.ctrlKey && event.key.toLowerCase() === "p")
	) {
		event.preventDefault();
		moveActive(-1);
		return;
	}
	if (event.key === "Enter") {
		event.preventDefault();
		if (holding) queuedEnter = { key: frameKey, event };
		else void activate(renderedItems[activeIndex], event);
	}
}

function handleGlobalKeydown(event: KeyboardEvent) {
	if (isComposingKeyboardEvent(event) || isKeyboardClaimed(event)) return;
	if (open && event.key === "Escape") {
		event.preventDefault();
		event.stopPropagation();
		closePalette();
		return;
	}

	if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "k") {
		event.preventDefault();
		open ? closePalette() : openPalette();
	}
}

function handleOpenPaletteEvent(event: Event) {
	openPalette((event as CustomEvent<OpenCommandPaletteDetail>).detail);
}

$effect(() => {
	if (!open || runMode) return;
	if (archivedView) return;
	scheduleSearch(searchPlan, currentSpaceId);
});

$effect(() => {
	if (!open || runMode || !isSpacePickerMode || spaceFilter !== "archived") {
		archivedToken += 1;
		if (!archivedDone) archivedDone = true;
		return;
	}
	return loadArchivedSpaces(searchPlan.query);
});

$effect.pre(() => {
	if (!open || runMode) return;
	results.present(frameKey, sourceItems);
});

$effect(() => {
	if (!queuedEnter || holding) return;
	const { key, event } = queuedEnter;
	queuedEnter = null;
	if (key === frameKey) void activate(renderedItems[activeIndex], event);
});

$effect(() => {
	if (!open || runMode || !activeLens || isSearching) return;
	lensSnapshots.set(snapshotKey(activeLens), [...results.items]);
});

$effect(() => {
	if (activeIndex >= renderedItems.length)
		activeIndex = Math.max(renderedItems.length - 1, 0);
});

$effect(() => {
	activeIndex;
	renderedItems.length;
	void scrollActiveIntoView();
});

$effect(() => {
	const entry = page.state.commandPalette;
	untrack(() => {
		if (entry && !open) openPalette(entry, true);
		else if (!entry && open && historyBacked) teardownPalette();
	});
});

afterNavigate(({ type }) => {
	if (type === "popstate" && open && !page.state.commandPalette)
		teardownPalette();
	warmWhenIdle();
});

function warmLandingLists() {
	warmScheduled = false;
	if (open) return;
	const scopes = [
		landingScope("navigate", spaceFilter, buildSearchPlan("all", "")),
	];
	if (lastLandingScope && lastLandingScope.key !== scopes[0]?.key)
		scopes.push(lastLandingScope);
	for (const scope of scopes) {
		void buildLanding(scope)
			.then((items) => landingCache.set(scope.key, items))
			.catch(() => undefined);
	}
}

function warmWhenIdle() {
	if (warmScheduled) return;
	warmScheduled = true;
	if (typeof requestIdleCallback === "function")
		requestIdleCallback(warmLandingLists, { timeout: 2000 });
	else window.setTimeout(warmLandingLists, 200);
}

onMount(() => {
	window.addEventListener("keydown", handleGlobalKeydown, { capture: true });
	window.addEventListener(OPEN_COMMAND_PALETTE_EVENT, handleOpenPaletteEvent);
	// Warm the overview when the app returns to the foreground, so the Recent
	// tab opens from cache instead of fetching. Cross-device activity is the
	// one signal the local caches cannot fold in at render time.
	const onVisibility = () => {
		if (document.visibilityState !== "visible") return;
		schedulePaletteOverviewRevalidate();
		warmWhenIdle();
	};
	const onFocus = () => {
		schedulePaletteOverviewRevalidate();
		warmWhenIdle();
	};
	warmWhenIdle();
	document.addEventListener("visibilitychange", onVisibility);
	window.addEventListener("focus", onFocus);
	return () => {
		document.removeEventListener("visibilitychange", onVisibility);
		window.removeEventListener("focus", onFocus);
		window.removeEventListener("keydown", handleGlobalKeydown, {
			capture: true,
		});
		window.removeEventListener(
			OPEN_COMMAND_PALETTE_EVENT,
			handleOpenPaletteEvent,
		);
		localController?.abort();
		remoteController?.abort();
		if (debounceTimer != null) window.clearTimeout(debounceTimer);
		if (pointerHoverTimer != null) window.clearTimeout(pointerHoverTimer);
	};
});
</script>

{#snippet spaceManageLink()}
	<a href="/spaces" class="space-manage-link" title={m.spaces_manage({}, { locale })} aria-label={m.spaces_manage({}, { locale })} onclick={openSpacesManager}>
		<Settings2 class="h-3.5 w-3.5" />
		<span>{m.spaces_manage({}, { locale })}</span>
	</a>
{/snippet}

{#snippet spaceFilterRow()}
	<FilterBar label={m.command_filter_spaces({}, { locale })} role="tablist" activeKey={spaceFilter} trailing={spaceManageLink}>
		{#each SPACE_FILTER_KEYS as key (key)}
			<FilterChip
				id={`command-space-filter-${key}`}
				tone="neutral"
				label={spaceFilterLabel(key)}
				active={spaceFilter === key}
				aria-controls="command-palette-results"
				tabindex={spaceFilter === key ? 0 : -1}
				onclick={() => selectSpaceFilter(key)}
				onkeydown={(event) => handleSpaceFilterKeydown(event, key)}
			/>
		{/each}
	</FilterBar>
{/snippet}

{#snippet emptyState(active: boolean)}
	{@const picker = active && isSpacePickerMode}
	{@const idle = trimmedQuery.length < MIN_QUERY_LENGTH && !hasLabelScope}
	<div class="command-empty">
		<div class="command-empty-mark"><CornerDownRight class="h-4 w-4" /></div>
		<div>
			<div class="text-[13px] font-medium text-text-secondary">
				{#if picker && spaceFilter === "recent"}
					{m.command_no_recent({}, { locale })}
				{:else if picker && spaceFilter === "pinned"}
					{m.command_no_pinned({}, { locale })}
				{:else if picker && spaceFilter === "mine"}
					{m.command_no_owned({}, { locale })}
				{:else if picker && spaceFilter === "archived"}
					{m.spaces_empty_archived({}, { locale })}
				{:else if idle}
					{m.command_lens_ready({}, { locale })}
				{:else}
					{m.command_no_matching({}, { locale })}
				{/if}
			</div>
			<div class="mt-1 text-[12px] text-text-tertiary">
				{#if picker && spaceFilter === "recent"}
					{m.command_recent_hint({}, { locale })}
				{:else if picker && spaceFilter === "pinned"}
					{m.command_pin_hint({}, { locale })}
				{:else if picker && spaceFilter === "archived"}
					{m.spaces_empty_archived_hint({}, { locale })}
				{:else if idle}
					{m.command_try_filters({}, { locale })}
				{:else}
					{m.command_try_other({}, { locale })}
				{/if}
			</div>
		</div>
	</div>
{/snippet}

{#if open}
	<div class="command-palette-root" role="presentation" onmousedown={(event) => { if (event.target === event.currentTarget) closePalette(); }}>
		<div class="command-palette" role="dialog" aria-modal="true" aria-label={title} tabindex="-1" onkeydown={handlePaletteKeydown}>
			<div class="command-header">
				<div class="command-input-row">
					<div class="command-field">
						{#if runMode}
							<TerminalSquare class="h-4 w-4 shrink-0 text-brand" />
						{:else}
							<Search class="h-4 w-4 shrink-0 text-text-tertiary" />
						{/if}
						<input
							bind:this={inputEl}
							value={runMode ? runCommand : query}
							class="command-input"
							{placeholder}
							autocomplete="off"
							spellcheck="false"
							enterkeyhint={runMode ? "go" : "search"}
							oninput={handleCommandInput}
						/>
						{#if runMode ? runCommand : query}
							<button type="button" class="command-clear" aria-label={m.command_clear_query({}, { locale })} title={m.command_clear_query({}, { locale })} onclick={clearInput}>
								<X class="h-3.5 w-3.5" />
							</button>
						{/if}
					</div>
					{#if runMode}
						<div class="command-shortcut">↵ {m.command_run({}, { locale })}</div>
					{:else}
						<div class="command-shortcut">⌘K</div>
					{/if}
					<button type="button" class="command-cancel" onclick={closePalette}>{m.common_cancel({}, { locale })}</button>
				</div>

				{#if showLensBar}
					<CommandPaletteLensBar lens={activeLens} position={lensPosition} glide={lensTabs.glide} onSelect={selectLens} />
				{/if}
			</div>

			{#if runMode}
				<div bind:this={resultsEl} class="command-results command-runner">
					{#if runError}
						<div class="command-empty">
							<div class="command-empty-mark"><CornerDownRight class="h-4 w-4" /></div>
							<div>
								<div class="text-[13px] font-medium text-text-secondary">{runStatus === "failed" ? m.command_failed({}, { locale }) : m.command_run_ready({}, { locale })}</div>
								<div class="mt-1 text-[12px] text-text-tertiary">{runError}</div>
							</div>
						</div>
					{:else if !currentSpaceId}
						<div class="command-empty">
							<div class="command-empty-mark"><CornerDownRight class="h-4 w-4" /></div>
							<div>
								<div class="text-[13px] font-medium text-text-secondary">{m.command_open_space({}, { locale })}</div>
								<div class="mt-1 text-[12px] text-text-tertiary">{m.command_run_needs_space({}, { locale })}</div>
							</div>
						</div>
					{:else if runBlocks.length === 0}
						<div class="command-empty">
							<div class="command-empty-mark"><CornerDownRight class="h-4 w-4" /></div>
							<div>
								<div class="text-[13px] font-medium text-text-secondary">{m.command_ready({}, { locale })}</div>
								<div class="mt-1 text-[12px] text-text-tertiary">{m.command_run_hint({}, { locale })}</div>
							</div>
						</div>
					{:else}
						<ToolCallList content={runBlocks} streaming={runStatus === "running" || runStatus === "queued"} defaultExpanded flush />
					{/if}
				</div>
			{:else}
				<SwipePager
					keys={COMMAND_PALETTE_LENSES}
					index={lensIndex}
					enabled={swipeable}
					onChange={(index) => selectLens(COMMAND_PALETTE_LENSES[index] ?? "all")}
					onPosition={lensTabs.track}
				>
					{#snippet page(index, active)}
						{@const pageLens = COMMAND_PALETTE_LENSES[index] ?? "all"}
						{@const items = active ? renderedItems : previewFor(pageLens)}
						<div
							class="command-results scrollbar-quiet"
							onscroll={active ? handleResultsScroll : undefined}
							{@attach active ? bindResults : undefined}
						>
							{#if swipeable ? pageLens === "space" : isSpacePickerMode}
								<div class="command-subbar">{@render spaceFilterRow()}</div>
							{:else if hasRecentQueries}
								<div class="command-subbar">
									<CommandPaletteRecentQueries queries={recentQueries} onPick={pickRecentQuery} onClear={forgetRecentQueries} />
								</div>
							{/if}
							<div
								class:searching={active && holding}
								class="command-list"
								id={active ? "command-palette-results" : undefined}
								role="listbox"
								tabindex="-1"
								aria-label={m.command_search_results({}, { locale })}
								ontouchmove={dismissKeyboard}
							>
								{#if !items || (active && items.length === 0 && isSearching)}
									<ListRowSkeleton density={rowDensity} rows={6} label={m.common_loading({}, { locale })} />
								{:else if items.length === 0}
									{@render emptyState(active)}
								{:else}
									{#each items as item, itemIndex (commandItemKey(item))}
										<CommandPaletteResultRow
											{item}
											density={rowDensity}
											active={active && itemIndex === activeIndex}
											pinnable={active && isSpacePickerMode && item.type === "space" && !item.isArchived}
											onActivate={(event) => void activate(item, event)}
											onHover={() => handleResultPointerMove(itemIndex)}
											onTogglePin={() => togglePin(item)}
										/>
									{/each}
									{#if active && isSpacePickerMode && results.items.length > spaceDisplayLimit}
										<div class="flex items-center justify-center py-2 text-[11px] text-text-tertiary">
											<span>{m.command_showing({ shown: spaceDisplayLimit, total: results.items.length }, { locale })}</span>
										</div>
									{/if}
								{/if}
							</div>
						</div>
					{/snippet}
				</SwipePager>
			{/if}

			<div class="command-footer">
				<div class:error={Boolean(runMode ? runError : remoteError)} class="command-status" role="status" aria-live="polite">
					{#if runMode}
						{#if runStatus === "queued" || runStatus === "running"}<Loader2 class="h-3 w-3 animate-spin text-brand" />{/if}
						<span>{runError || (runStatus === "done" ? m.command_done({ id: runTaskId ?? "" }, { locale }) : runStatus === "running" ? m.command_running({}, { locale }) : runStatus === "queued" ? m.command_queued({}, { locale }) : currentSpaceId ? m.command_press_run({}, { locale }) : m.command_open_space({}, { locale }))}</span>
					{:else}
						{#if isSearching}<Loader2 class="h-3 w-3 animate-spin text-brand" />{/if}
						<span>{statusText}</span>
					{/if}
				</div>
				<div class="command-keys">
					<span>↑↓</span><span>C-n/p</span><span>{m.command_navigate({}, { locale })}</span>
					<span>↵</span><span>{m.command_open_verb({}, { locale })}</span><span>esc</span><span>{m.command_close({}, { locale })}</span>
				</div>
			</div>
		</div>
	</div>
{/if}

<style>
	.command-palette-root {
		position: fixed;
		inset: 0;
		z-index: var(--z-fullscreen);
		display: flex;
		align-items: flex-start;
		justify-content: center;
		padding: clamp(48px, 10vh, 92px) 16px 24px;
		background: color-mix(in oklch, var(--bg-primary) 56%, transparent);
	}

	.command-palette {
		--palette-x: 16px;
		--list-gutter-x: calc(var(--palette-x) - var(--list-row-pad-x));
		--list-chip-inset: 0px;
		--palette-bg: color-mix(in oklch, var(--bg-surface) 94%, var(--brand-900) 6%);
		width: min(720px, calc(100vw - 32px));
		max-height: min(640px, calc(100vh - 96px));
		display: flex;
		flex-direction: column;
		overflow: hidden;
		border: 1px solid color-mix(in oklch, var(--border-primary) 72%, var(--brand) 8%);
		border-radius: 14px;
		background: var(--palette-bg);
		box-shadow: 0 24px 80px color-mix(in oklch, var(--neutral-100) 74%, transparent), 0 0 0 1px color-mix(in oklch, var(--neutral-0) 4%, transparent) inset;
	}

	.command-header {
		flex-shrink: 0;
		border-bottom: 1px solid var(--border-subtle);
		background: color-mix(in oklch, var(--bg-primary) 30%, transparent);
	}

	.command-input-row {
		display: flex;
		align-items: center;
		gap: 12px;
		padding: 14px var(--palette-x) 8px;
	}

	.command-field {
		display: flex;
		min-width: 0;
		flex: 1;
		align-items: center;
		gap: 12px;
	}

	.command-input {
		min-width: 0;
		flex: 1;
		border: 0;
		outline: 0;
		background: transparent;
		color: var(--text-primary);
		font-size: 15px;
		line-height: 1.4;
	}

	.command-input::placeholder { color: var(--text-placeholder); }

	.command-clear {
		display: grid;
		place-items: center;
		flex: 0 0 auto;
		width: 22px;
		height: 22px;
		border: 0;
		border-radius: 999px;
		background: var(--bg-hover);
		color: var(--text-tertiary);
		cursor: pointer;
		transition: color 90ms var(--ease-out);
	}

	.command-clear:hover { color: var(--text-primary); }

	.command-clear:focus-visible,
	.command-cancel:focus-visible,
	.space-manage-link:focus-visible {
		outline: 2px solid color-mix(in oklch, var(--brand) 42%, transparent);
		outline-offset: -2px;
	}

	.command-cancel {
		display: none;
		flex: 0 0 auto;
		align-items: center;
		min-height: 44px;
		border: 0;
		border-radius: 8px;
		background: transparent;
		padding: 0 6px;
		color: var(--text-secondary);
		font-size: 14px;
		font-weight: 500;
		cursor: pointer;
	}

	.command-cancel:active { color: var(--text-primary); }

	.command-shortcut,
	.command-footer {
		font-family: var(--font-mono);
		letter-spacing: 0.02em;
	}

	.command-shortcut {
		border: 1px solid var(--border-subtle);
		border-radius: 6px;
		padding: 2px 6px;
		color: var(--text-tertiary);
		font-size: 11px;
	}

	.command-results {
		flex: 1 1 auto;
		min-height: 0;
		overflow-y: auto;
		padding: 8px var(--list-gutter-x);
	}

	.command-subbar {
		position: sticky;
		top: -8px;
		z-index: 1;
		margin: -8px calc(-1 * var(--list-gutter-x)) 0;
		background: var(--palette-bg);
	}

	/* FilterBar height (h-11 / lg:h-9) */
	.command-results:has(> .command-subbar) {
		scroll-padding-top: 44px;
	}

	@media (min-width: 1024px) {
		.command-results:has(> .command-subbar) {
			scroll-padding-top: 36px;
		}
	}

	.command-list {
		transition: opacity 120ms var(--ease-out);
	}

	.command-list.searching {
		opacity: 0.72;
	}

	.command-empty {
		display: flex;
		align-items: center;
		gap: 12px;
		padding: 34px 22px;
	}

	.command-empty-mark {
		display: grid;
		place-items: center;
		width: 34px;
		height: 34px;
		border-radius: 9px;
		background: var(--bg-primary);
		color: var(--text-tertiary);
	}

	.command-footer {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 12px;
		border-top: 1px solid var(--border-subtle);
		padding: 8px 12px;
		color: var(--text-placeholder);
		font-size: 10px;
	}

	.command-keys {
		display: flex;
		flex-shrink: 0;
		align-items: center;
		gap: 8px;
	}

	.space-manage-link {
		display: inline-flex;
		align-items: center;
		gap: 4px;
		height: 28px;
		border-radius: 6px;
		padding: 0 var(--list-row-pad-x);
		color: var(--text-placeholder);
		font-size: 11px;
		transition: background-color 90ms, color 90ms;
	}

	.space-manage-link:hover {
		background: var(--bg-hover);
		color: var(--text-secondary);
	}

	.command-status {
		display: inline-flex;
		min-width: 0;
		align-items: center;
		gap: 6px;
	}

	.command-status span {
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}

	.command-status.error {
		color: var(--error-700);
	}

	@media (max-width: 640px) {
		.command-palette-root {
			align-items: stretch;
			padding: 0;
			background: var(--bg-primary);
		}

		.command-palette {
			--palette-x: 18px;
			--palette-bg: var(--bg-primary);
			width: 100%;
			max-height: none;
			padding-top: env(safe-area-inset-top, 0px);
			border: 0;
			border-radius: 0;
			box-shadow: none;
			animation: command-screen-enter 160ms var(--ease-out);
		}

		.command-header {
			background: transparent;
		}

		.command-input-row {
			gap: 4px;
			padding: 6px 6px 2px var(--list-gutter-x);
		}

		.command-field {
			height: 38px;
			gap: 8px;
			border-radius: 10px;
			background: var(--bg-surface);
			padding: 0 6px 0 var(--list-row-pad-x);
		}

		/* 16px keeps iOS from zooming into the focused field. */
		.command-input {
			font-size: 16px;
		}

		.command-clear {
			width: 28px;
			height: 28px;
			background: transparent;
		}

		.command-shortcut {
			display: none;
		}

		.command-cancel {
			display: inline-flex;
		}

		.command-results {
			flex: 1;
			overscroll-behavior: contain;
			padding-bottom: calc(8px + env(safe-area-inset-bottom, 0px));
		}

		.space-manage-link {
			width: 44px;
			height: 44px;
			justify-content: center;
			border-radius: 7px;
			padding: 0;
		}

		.space-manage-link span {
			display: none;
		}

		.command-footer {
			display: none;
			padding: 10px 14px calc(10px + env(safe-area-inset-bottom, 0px));
		}

		.command-footer:has(.command-status.error) {
			display: flex;
		}

		.command-keys {
			display: none;
		}
	}

	@keyframes command-screen-enter {
		from { opacity: 0; transform: translateY(8px); }
		to { opacity: 1; transform: translateY(0); }
	}

	@media (prefers-reduced-motion: reduce) {
		.command-palette,
		.command-list {
			animation: none;
			transition: none;
		}
	}
</style>
