import {
	isUuid,
	type ResourceAppTarget,
	readResourceAppTarget,
	writeResourceAppTarget,
} from "@cohub/protocol";
import type { ReadonlyURL } from "$app/state";

export const LIBRARY_ENTITIES = [
	"spaces",
	"apps",
	"scheduled",
	"inbox",
	"connections",
	"machines",
] as const;
export type LibraryEntity = (typeof LIBRARY_ENTITIES)[number];
const LIBRARY_PAGES = ["spaces", "inbox", "connections", "machines"] as const;
export type LibraryItemEntity = Exclude<
	LibraryEntity,
	(typeof LIBRARY_PAGES)[number]
>;

const isLibraryPage = (
	entity: LibraryEntity,
): entity is (typeof LIBRARY_PAGES)[number] =>
	(LIBRARY_PAGES as readonly string[]).includes(entity);

const RESERVED_SPACE_SEGMENTS = new Set([
	"new",
	"apps",
	"scheduled",
	"inbox",
	"connections",
]);

export function isSpaceIdSegment(segment: string | null | undefined) {
	return Boolean(segment) && !RESERVED_SPACE_SEGMENTS.has(segment as string);
}

const ITEM_RESOURCE = {
	apps: "app",
	scheduled: "cronjob",
} as const satisfies Record<LibraryItemEntity, ResourceAppTarget["kind"]>;

const LIBRARY_PATHS: Record<LibraryEntity, string> = {
	spaces: "/spaces",
	apps: "/spaces/apps",
	scheduled: "/spaces/scheduled",
	inbox: "/spaces/inbox",
	connections: "/spaces/connections",
	machines: "/machines",
};

export function libraryHref(entity: LibraryEntity) {
	return LIBRARY_PATHS[entity];
}

export function libraryEntityAt(pathname: string): LibraryEntity | null {
	const path = pathname.replace(/\/$/, "");
	return (
		LIBRARY_ENTITIES.find((entity) => LIBRARY_PATHS[entity] === path) ?? null
	);
}

export type LibrarySelection = {
	spaceId: string;
	target: ResourceAppTarget;
};

export function libraryItemHref(
	entity: LibraryItemEntity,
	spaceId: string,
	itemId: string,
) {
	const params = new URLSearchParams({ space: spaceId });
	writeResourceAppTarget(params, { kind: ITEM_RESOURCE[entity], id: itemId });
	return `${libraryHref(entity)}?${params}`;
}

export function librarySelectionAt(url: ReadonlyURL): LibrarySelection | null {
	const entity = libraryEntityAt(url.pathname);
	if (!entity || isLibraryPage(entity)) return null;
	const spaceId = url.searchParams.get("space");
	const target = readResourceAppTarget(url.searchParams);
	if (!spaceId || !isUuid(spaceId) || target?.kind !== ITEM_RESOURCE[entity])
		return null;
	return { spaceId, target };
}

export function librarySpaceAt(url: ReadonlyURL) {
	const entity = libraryEntityAt(url.pathname);
	if (!entity || isLibraryPage(entity)) return null;
	const spaceId = url.searchParams.get("space");
	return spaceId && isUuid(spaceId) ? spaceId : null;
}
