import type {
	PaletteOverviewResponse,
	PaletteOverviewSpace,
	SessionRecord,
	SpaceRecord,
} from "@neta-art/cohub";
import {
	idbGetAllByIndex,
	idbGetSomeByIndex,
	type SessionListCacheRecord,
	type SessionTurnsCacheRecord,
	type SpaceRecordCacheRecord,
} from "#lib/cache/db.ts";
import { getCacheUserKey } from "#lib/cache/keys.ts";
import { getSpacePublicProfile } from "#lib/space-profile.ts";
import { buildSpaceLandingRoute } from "#lib/space-routes.ts";
import { getRecentSpaces } from "#lib/stores/recent-space.ts";
import { getCachedSpaceList } from "#lib/stores/space-list-cache.ts";
import { chatHref, chatTitle } from "./chat-items.ts";
import { commandItemKey } from "./merge-results.ts";
import { buildLocalPaletteOverview } from "./palette-overview-local.ts";
import { getViewerTurnActivityBySpace } from "./personal-activity.ts";
import { allowsResourceType, type CommandPaletteSearchPlan } from "./scope.ts";
import { recencyScore } from "./score.ts";
import type { CommandPaletteItem } from "./types.ts";

const DEFAULT_LIMIT = 30;
const SPACE_DEFAULT_LIMIT = 50;
const DEFAULT_SESSION_LIST_SCAN_LIMIT = 120;
const DEFAULT_TURN_RECORD_SCAN_LIMIT = 80;

function compactText(value: string | null | undefined, limit: number) {
	const text = (value ?? "").replace(/\s+/g, " ").trim();
	if (!text) return null;
	return text.length > limit
		? `${text.slice(0, Math.max(0, limit - 1))}…`
		: text;
}

function timeValue(value: string | null | undefined) {
	const time = new Date(value ?? 0).getTime();
	return Number.isFinite(time) ? time : 0;
}

function timestampValue(value: number | null | undefined) {
	return typeof value === "number" && Number.isFinite(value) ? value : 0;
}

function isoTimestampValue(value: string | null | undefined) {
	if (!value) return 0;
	const time = new Date(value).getTime();
	return Number.isFinite(time) ? time : 0;
}

function isoFromTimestamp(value: number) {
	return value > 0 ? new Date(value).toISOString() : null;
}

function sessionActivityAt(session: SessionRecord) {
	return (
		session.lastMessageAt ?? session.updatedAt ?? session.createdAt ?? null
	);
}

function spaceActivityAt(space: SpaceRecord) {
	return space.lastActivityAt ?? space.updatedAt ?? space.createdAt ?? null;
}

function newerTime(
	current: string | null | undefined,
	candidate: string | null | undefined,
): string | null {
	return timeValue(candidate) > timeValue(current)
		? (candidate ?? null)
		: (current ?? null);
}

function getSessionActivityBySpace(records: SessionListCacheRecord[]) {
	const activityBySpace = new Map<string, string | null>();
	for (const record of records) {
		let activityAt = record.watermark;
		for (const session of record.sessions) {
			activityAt = newerTime(activityAt, sessionActivityAt(session));
		}
		const current = activityBySpace.get(record.spaceId);
		activityBySpace.set(record.spaceId, newerTime(current, activityAt));
	}
	return activityBySpace;
}

async function getRecentTurnRecords(
	userKey: string,
	options?: { signal?: AbortSignal },
) {
	const records = await idbGetSomeByIndex<SessionTurnsCacheRecord>(
		"session_turns",
		"by_last_accessed",
		IDBKeyRange.lowerBound(0),
		{
			limit: DEFAULT_TURN_RECORD_SCAN_LIMIT,
			direction: "prev",
			filter: (record) => record.userKey === userKey,
		},
	);
	shouldAbort(options?.signal);
	return records.filter((record) => record.userKey === userKey);
}

async function getUserSessionLists(
	userKey: string,
	options?: { signal?: AbortSignal },
) {
	const records = await idbGetSomeByIndex<SessionListCacheRecord>(
		"session_lists",
		"by_updated_at",
		IDBKeyRange.lowerBound(0),
		{
			limit: DEFAULT_SESSION_LIST_SCAN_LIMIT,
			direction: "prev",
			filter: (record) => record.userKey === userKey,
		},
	);
	shouldAbort(options?.signal);
	return records;
}

export async function getLocalSpaces(
	userKey: string,
	options?: { signal?: AbortSignal },
) {
	const cachedList = getCachedSpaceList() ?? [];
	const records = await idbGetAllByIndex<SpaceRecordCacheRecord>(
		"space_records",
		"by_updated_at",
		IDBKeyRange.lowerBound(0),
	);
	shouldAbort(options?.signal);
	// Per-space records are refreshed from server reads; the legacy list is not,
	// so it only fills gaps and must never shadow a record (e.g. after a rename).
	const spacesById = new Map<string, SpaceRecord>();
	for (const space of cachedList) spacesById.set(space.id, space);
	for (const record of records) {
		if (record.userKey === userKey)
			spacesById.set(record.spaceId, record.space);
	}
	return [...spacesById.values()];
}

export type LocalSpaceSignals = {
	spaces: SpaceRecord[];
	viewerActivityBySpace: Map<string, string>;
	viewerUserUuid: string | null;
};

async function getViewerActivityBySpace(
	userKey: string,
	viewerUserUuid: string | null,
	options?: { signal?: AbortSignal },
) {
	if (!viewerUserUuid) return new Map<string, string>();
	return getViewerTurnActivityBySpace(
		await getRecentTurnRecords(userKey, options),
		viewerUserUuid,
	);
}

export async function loadLocalSpaceSignals(options?: {
	signal?: AbortSignal;
	viewerUserUuid?: string | null;
}): Promise<LocalSpaceSignals> {
	const userKey = getCacheUserKey();
	const viewerUserUuid = options?.viewerUserUuid ?? null;
	const [spaces, viewerActivityBySpace] = await Promise.all([
		getLocalSpaces(userKey, options),
		getViewerActivityBySpace(userKey, viewerUserUuid, options),
	]);
	shouldAbort(options?.signal);
	return { spaces, viewerActivityBySpace, viewerUserUuid };
}

export function personalSpaceActivity(
	viewerActivityBySpace: ReadonlyMap<string, string>,
): Map<string, string> {
	const activity = new Map(viewerActivityBySpace);
	for (const visit of getRecentSpaces(getCacheUserKey())) {
		const at = isoFromTimestamp(visit.timestamp);
		if (
			at &&
			isoTimestampValue(at) > isoTimestampValue(activity.get(visit.spaceId))
		)
			activity.set(visit.spaceId, at);
	}
	return activity;
}

/** Overview-shaped synthesis from local caches, used before the server payload lands. */
export async function getLocalPaletteOverview(options?: {
	signal?: AbortSignal;
	viewerUserUuid?: string | null;
}): Promise<PaletteOverviewResponse> {
	return buildLocalPaletteOverview(await loadLocalSpaceSignals(options));
}

function defaultItemsLimit(
	plan: Pick<CommandPaletteSearchPlan, "resourceTypes">,
) {
	return plan.resourceTypes?.length === 1 && plan.resourceTypes[0] === "space"
		? SPACE_DEFAULT_LIMIT
		: DEFAULT_LIMIT;
}

function defaultScore(rank: number, updatedAt: string | null | undefined) {
	const fresh = recencyScore(updatedAt);
	return {
		score: Math.max(0.2, 0.92 - rank * 0.012) * 0.72 + fresh * 0.28,
		textScore: 0,
		recencyScore: fresh,
	};
}

function overviewSpaceToItem(
	space: PaletteOverviewSpace,
	rank: number,
	personalActivityAt?: string | null,
): CommandPaletteItem {
	const displayUpdatedAt =
		personalActivityAt ?? space.lastParticipatedAt ?? space.updatedAt;
	const score = defaultScore(rank, displayUpdatedAt);
	return {
		type: "space",
		id: space.id,
		spaceId: space.id,
		sessionId: null,
		title: space.name ?? "Untitled space",
		excerpt: compactText(space.description, 220),
		spaceName: space.name ?? null,
		ownerProfile: space.ownerProfile ?? null,
		spaceProfile: space.spaceProfile ?? null,
		matchedField: "name",
		href: buildSpaceLandingRoute(space.id),
		updatedAt: displayUpdatedAt,
		source: "default",
		localScore: score.score,
		isPinned: space.isPinned,
		isArchived: space.isArchived,
		typePriorityScore: 0.88,
		...score,
	};
}

export function spaceRecordToCommandItem(
	space: SpaceRecord,
	rank: number,
	currentSpaceId?: string | null,
	activityAt?: string | null,
): CommandPaletteItem {
	const updatedAt = activityAt ?? spaceActivityAt(space);
	const score = defaultScore(rank, updatedAt);
	return {
		type: "space",
		id: space.id,
		spaceId: space.id,
		sessionId: null,
		title: space.name ?? "Untitled space",
		excerpt: compactText(space.description, 220),
		spaceName: space.name ?? null,
		ownerProfile: space.ownerProfile ?? null,
		spaceProfile: getSpacePublicProfile(space),
		matchedField: "name",
		href: buildSpaceLandingRoute(space.id),
		updatedAt,
		source: "default",
		localScore: score.score,
		isPinned: space.isPinned ?? false,
		isArchived: space.isArchived ?? false,
		typePriorityScore: currentSpaceId === space.id ? 0.93 : 0.88,
		...score,
	};
}

function sessionToDefaultItem(
	session: SessionRecord,
	space: SpaceRecord | undefined,
	rank: number,
): CommandPaletteItem {
	const updatedAt = sessionActivityAt(session);
	const score = defaultScore(rank, updatedAt);
	return {
		type: "chat",
		id: session.id,
		spaceId: session.spaceId,
		sessionId: session.id,
		title: chatTitle(session),
		excerpt: null,
		spaceName: space?.name ?? null,
		spaceProfile: space ? getSpacePublicProfile(space) : null,
		matchedField: "title",
		href: chatHref(session.spaceId, session.id),
		updatedAt,
		source: "default",
		localScore: score.score,
		typePriorityScore: 0.74,
		...score,
	};
}

function shouldAbort(signal?: AbortSignal) {
	if (signal?.aborted)
		throw new DOMException("Default items aborted", "AbortError");
}

async function yieldToUi() {
	await new Promise<void>((resolve) => window.setTimeout(resolve, 0));
}

export function rankOverviewSpaceItems(
	overview: PaletteOverviewResponse,
	viewerActivityBySpace: ReadonlyMap<string, string>,
	limit = SPACE_DEFAULT_LIMIT,
): CommandPaletteItem[] {
	const recentActivityBySpace = new Map(
		getRecentSpaces(getCacheUserKey()).map((entry) => [
			entry.spaceId,
			entry.timestamp,
		]),
	);
	const personalActivityMs = (space: PaletteOverviewSpace) =>
		Math.max(
			isoTimestampValue(space.lastParticipatedAt),
			timestampValue(recentActivityBySpace.get(space.id)),
			isoTimestampValue(viewerActivityBySpace.get(space.id)),
		);
	return [...overview.spaces]
		.sort((a, b) => personalActivityMs(b) - personalActivityMs(a))
		.slice(0, limit)
		.map((space, index) =>
			overviewSpaceToItem(
				space,
				index,
				isoFromTimestamp(personalActivityMs(space)),
			),
		);
}

async function buildOverviewDefaultItems(
	plan: CommandPaletteSearchPlan & {
		signal?: AbortSignal;
		viewerUserUuid?: string | null;
	},
	overview: PaletteOverviewResponse,
): Promise<CommandPaletteItem[]> {
	shouldAbort(plan.signal);
	if (!allowsResourceType(plan, "space")) return [];
	const viewerActivityBySpace = await getViewerActivityBySpace(
		getCacheUserKey(),
		plan.viewerUserUuid ?? null,
		{ signal: plan.signal },
	);
	return rankOverviewSpaceItems(
		overview,
		viewerActivityBySpace,
		defaultItemsLimit(plan),
	);
}

export async function getCommandPaletteDefaultItems(
	plan: CommandPaletteSearchPlan & {
		currentSpaceId?: string | null;
		signal?: AbortSignal;
		viewerUserUuid?: string | null;
		paletteOverview?: PaletteOverviewResponse | null;
	},
): Promise<CommandPaletteItem[]> {
	shouldAbort(plan.signal);
	if (plan.paletteOverview) {
		return buildOverviewDefaultItems(plan, plan.paletteOverview);
	}
	const userKey = getCacheUserKey();
	const [localSpaces, sessionListRecords] = await Promise.all([
		getLocalSpaces(userKey, { signal: plan.signal }),
		getUserSessionLists(userKey, { signal: plan.signal }),
	]);
	shouldAbort(plan.signal);
	const spacesById = new Map(localSpaces.map((space) => [space.id, space]));

	const items: CommandPaletteItem[] = [];

	if (allowsResourceType(plan, "space")) {
		shouldAbort(plan.signal);
		const recentSpaces = getRecentSpaces(userKey);
		const recentRankBySpace = new Map(
			recentSpaces.map((entry, index) => [entry.spaceId, index]),
		);
		const recentActivityBySpace = new Map(
			recentSpaces.map((entry) => [entry.spaceId, entry.timestamp]),
		);
		const activityBySpace = getSessionActivityBySpace(sessionListRecords);
		const effectiveActivityTime = (space: SpaceRecord) =>
			Math.max(
				timeValue(activityBySpace.get(space.id) ?? null),
				timestampValue(recentActivityBySpace.get(space.id)),
				timeValue(spaceActivityAt(space)),
			);
		const orderedSpaces = [...spacesById.values()].sort((a, b) => {
			const activityDelta = effectiveActivityTime(b) - effectiveActivityTime(a);
			if (activityDelta !== 0) return activityDelta;
			if (a.id === plan.currentSpaceId && b.id !== plan.currentSpaceId)
				return -1;
			if (b.id === plan.currentSpaceId && a.id !== plan.currentSpaceId)
				return 1;
			const recentDelta =
				(recentRankBySpace.get(a.id) ?? Number.MAX_SAFE_INTEGER) -
				(recentRankBySpace.get(b.id) ?? Number.MAX_SAFE_INTEGER);
			if (recentDelta !== 0) return recentDelta;
			return timeValue(spaceActivityAt(b)) - timeValue(spaceActivityAt(a));
		});
		orderedSpaces.forEach((space, rank) => {
			const effectiveActivityAt = isoFromTimestamp(
				effectiveActivityTime(space),
			);
			items.push(
				spaceRecordToCommandItem(
					space,
					rank,
					plan.currentSpaceId,
					effectiveActivityAt,
				),
			);
		});
	}

	if (allowsResourceType(plan, "chat")) {
		await yieldToUi();
		shouldAbort(plan.signal);
		const sessionsById = new Map<string, SessionRecord>();
		for (const record of sessionListRecords) {
			for (const session of record.sessions)
				if (!session.archivedAt) sessionsById.set(session.id, session);
		}
		[...sessionsById.values()]
			.sort(
				(a, b) =>
					timeValue(sessionActivityAt(b)) - timeValue(sessionActivityAt(a)),
			)
			.slice(0, DEFAULT_LIMIT)
			.forEach((session, rank) => {
				items.push(
					sessionToDefaultItem(session, spacesById.get(session.spaceId), rank),
				);
			});
	}

	// Local commands are injected synchronously by the palette UI so they never
	// wait on IndexedDB / network. Keep this path resource-only.
	const byKey = new Map<string, CommandPaletteItem>();
	for (const item of items) {
		const key = commandItemKey(item);
		if (!byKey.has(key)) byKey.set(key, item);
	}
	return [...byKey.values()]
		.sort((a, b) => b.score - a.score)
		.slice(0, defaultItemsLimit(plan));
}
