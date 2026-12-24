import type {
	GlobalSearchResult,
	PaletteOverviewResponse,
} from "@neta-art/cohub";
import { getCacheUserKey } from "#lib/cache/keys.ts";
import {
	type LocalSpaceSignals,
	loadLocalSpaceSignals,
	personalSpaceActivity,
	rankOverviewSpaceItems,
} from "#lib/command-palette/default-items.ts";
import { searchLocalSpaceItems } from "#lib/command-palette/local-search.ts";
import { getPaletteOverviewSnapshot } from "#lib/command-palette/palette-overview.ts";
import {
	buildLocalPaletteOverview,
	mergeLocalOverviewIntoSnapshot,
} from "#lib/command-palette/palette-overview-local.ts";
import { searchRemoteCommandItems } from "#lib/command-palette/remote-search.ts";
import { textMatchScore } from "#lib/command-palette/score.ts";
import type { CommandPaletteItem } from "#lib/command-palette/types.ts";
import { sdk } from "#lib/sdk.ts";
import { getCachedSpaceList } from "#lib/stores/space-list-cache.ts";
import { cacheSpaceRecordSoon } from "#lib/stores/space-record-cache.ts";
import type { SpaceMentionSuggestion } from "./space.ts";
import { commandSpaceToMentionSuggestion } from "./space-mention-select.ts";

export { mergeSpaceMentionSuggestions } from "./space-mention-select.ts";

const SPACE_LINK_RESOLVE_LIMIT = 20;
const REMOTE_LIMIT = 30;
const CORPUS_FRESH_MS = 30_000;

/** `loaded` is false for the localStorage-only seed used before IndexedDB lands. */
export type SpaceMentionCorpus = LocalSpaceSignals & {
	userKey: string;
	overview: PaletteOverviewResponse | null;
	loaded: boolean;
};

type StoredCorpus = Omit<SpaceMentionCorpus, "overview"> & { loadedAt: number };

let corpus: StoredCorpus | null = null;
let inflight: { key: string; promise: Promise<SpaceMentionCorpus> } | null =
	null;

function corpusKey(userKey: string, viewerUserUuid: string | null) {
	return `${userKey}:${viewerUserUuid ?? ""}`;
}

function withOverview(base: Omit<SpaceMentionCorpus, "overview">) {
	return { ...base, overview: getPaletteOverviewSnapshot().data };
}

function cachedCorpus(viewerUserUuid: string | null) {
	const userKey = getCacheUserKey();
	return corpus &&
		corpusKey(corpus.userKey, corpus.viewerUserUuid) ===
			corpusKey(userKey, viewerUserUuid)
		? corpus
		: null;
}

export function peekSpaceMentionCorpus(
	viewerUserUuid: string | null,
): SpaceMentionCorpus {
	return withOverview(
		cachedCorpus(viewerUserUuid) ?? {
			userKey: getCacheUserKey(),
			spaces: getCachedSpaceList() ?? [],
			viewerActivityBySpace: new Map(),
			viewerUserUuid,
			loaded: false,
		},
	);
}

export function loadSpaceMentionCorpus(
	viewerUserUuid: string | null,
	maxAgeMs = 0,
): Promise<SpaceMentionCorpus> {
	const cached = cachedCorpus(viewerUserUuid);
	if (cached && Date.now() - cached.loadedAt < maxAgeMs)
		return Promise.resolve(withOverview(cached));
	const userKey = getCacheUserKey();
	const key = corpusKey(userKey, viewerUserUuid);
	if (inflight?.key !== key) {
		const promise = loadLocalSpaceSignals({ viewerUserUuid })
			.then((signals) => {
				// Drop reads that straddle an account switch.
				if (getCacheUserKey() !== userKey)
					throw new DOMException("Cache user changed", "AbortError");
				const loaded = {
					...signals,
					userKey,
					loaded: true,
					loadedAt: Date.now(),
				};
				corpus = loaded;
				return withOverview(loaded);
			})
			.finally(() => {
				if (inflight?.promise === promise) inflight = null;
			});
		inflight = { key, promise };
	}
	return inflight.promise;
}

export function prewarmSpaceMentionCorpus(viewerUserUuid: string | null) {
	const run = () => {
		loadSpaceMentionCorpus(viewerUserUuid, CORPUS_FRESH_MS).catch(
			() => undefined,
		);
	};
	if (typeof requestIdleCallback === "function")
		requestIdleCallback(run, { timeout: 500 });
	else setTimeout(run, 0);
}

function toMentionSuggestions(
	items: CommandPaletteItem[],
	currentSpaceId?: string | null,
) {
	return items
		.map(commandSpaceToMentionSuggestion)
		.filter(isMentionSuggestion)
		.filter((item) => item.spaceId !== currentSpaceId);
}

function isMentionSuggestion(
	item: SpaceMentionSuggestion | null,
): item is SpaceMentionSuggestion {
	return item !== null;
}

function remoteSearchToSuggestion(
	item: GlobalSearchResult,
): SpaceMentionSuggestion | null {
	if (item.type !== "space") return null;
	return commandSpaceToMentionSuggestion({
		...item,
		excerpt: item.excerpt ?? null,
		spaceName: item.spaceName ?? null,
		viewerRelation: item.viewerRelation ?? null,
		viewerTier: item.effectiveTier ?? undefined,
		source: "remote",
	});
}

function recentSpaceItems(corpus: SpaceMentionCorpus) {
	const local = buildLocalPaletteOverview(corpus);
	const overview = corpus.overview?.spaces.length
		? mergeLocalOverviewIntoSnapshot(corpus.overview, local)
		: local;
	return rankOverviewSpaceItems(overview, corpus.viewerActivityBySpace);
}

export function searchLocalSpaceMentions(
	corpus: SpaceMentionCorpus,
	query: string,
	currentSpaceId?: string | null,
): SpaceMentionSuggestion[] {
	const normalized = query.trim();
	const items =
		normalized.length < 2
			? recentSpaceItems(corpus).filter(
					(item) => !normalized || textMatchScore(item.title, normalized) > 0,
				)
			: searchLocalSpaceItems(
					corpus.spaces,
					normalized,
					corpus.viewerUserUuid,
					personalSpaceActivity(corpus.viewerActivityBySpace),
				);
	return toMentionSuggestions(items, currentSpaceId);
}

export async function resolveSpaceMentionLabels(
	spaceIds: string[],
	options?: { signal?: AbortSignal; limit?: number },
): Promise<Map<string, string>> {
	const unique = [...new Set(spaceIds.filter(Boolean))].slice(
		0,
		options?.limit ?? SPACE_LINK_RESOLVE_LIMIT,
	);
	const resolved = new Map<string, string>();
	await Promise.all(
		unique.map(async (spaceId) => {
			try {
				const space = await sdk
					.space(spaceId)
					.get((input, init) =>
						fetch(input, { ...init, signal: options?.signal }),
					);
				cacheSpaceRecordSoon(space);
				const name = space.name ?? space.title;
				if (name) resolved.set(spaceId, name);
			} catch (error) {
				if ((error as { name?: string })?.name === "AbortError") return;
				// Detail endpoint intentionally returns minimal public/session-accessible
				// data when possible. If a space is unavailable, keep the fallback label.
			}
		}),
	);
	return resolved;
}

export async function searchRemoteSpaceMentions(
	query: string,
	options?: {
		signal?: AbortSignal;
		currentSpaceId?: string | null;
		limit?: number;
	},
): Promise<{ items: SpaceMentionSuggestion[]; degraded: boolean }> {
	const q = query.trim();
	if (q.length < 2) return { items: [], degraded: false };
	const { items, degraded } = await searchRemoteCommandItems(q, {
		signal: options?.signal,
		limit: options?.limit ?? REMOTE_LIMIT,
		types: ["space"],
	});
	return {
		items: items
			.map(remoteSearchToSuggestion)
			.filter(isMentionSuggestion)
			.filter((item) => item.spaceId !== options?.currentSpaceId),
		degraded,
	};
}
