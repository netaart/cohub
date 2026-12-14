import {
	resolveShellChrome,
	type ShellChrome,
	type SpaceAccessLevel,
} from "./shell-chrome.ts";

type Viewer = { isAuthenticated: boolean; userUuid: string | null };

const HINT_LIMIT = 50;

let spaceAccess = $state<{ spaceId: string; level: SpaceAccessLevel } | null>(
	null,
);

let hintUser: string | null = null;
let hintedSpaces: string[] = [];

function hintKey(userUuid: string) {
	return `cohub:reader-spaces:${userUuid}:v1`;
}

function loadHints(userUuid: string) {
	if (hintUser === userUuid) return hintedSpaces;
	hintUser = userUuid;
	try {
		const parsed: unknown = JSON.parse(
			localStorage.getItem(hintKey(userUuid)) ?? "[]",
		);
		hintedSpaces = Array.isArray(parsed)
			? parsed.filter((id): id is string => typeof id === "string")
			: [];
	} catch {
		hintedSpaces = [];
	}
	return hintedSpaces;
}

function rememberLevel(
	userUuid: string,
	spaceId: string,
	level: SpaceAccessLevel,
) {
	const current = loadHints(userUuid);
	if ((level === "minimal") === current.includes(spaceId)) return;
	hintedSpaces =
		level === "minimal"
			? [spaceId, ...current].slice(0, HINT_LIMIT)
			: current.filter((id) => id !== spaceId);
	try {
		localStorage.setItem(hintKey(userUuid), JSON.stringify(hintedSpaces));
	} catch {}
}

export function publishSpaceAccess(
	spaceId: string,
	level: SpaceAccessLevel | null,
	userUuid: string | null,
) {
	if (level) {
		if (userUuid && typeof localStorage !== "undefined")
			rememberLevel(userUuid, spaceId, level);
		if (spaceAccess?.spaceId !== spaceId || spaceAccess.level !== level)
			spaceAccess = { spaceId, level };
	} else if (spaceAccess?.spaceId === spaceId) {
		spaceAccess = null;
	}
}

export function readShellChrome(
	route: { spaceId: string | null; sessionId: string | null },
	viewer: Viewer,
	known: SpaceAccessLevel | null = null,
): ShellChrome {
	const live =
		known && route.spaceId
			? { spaceId: route.spaceId, level: known }
			: spaceAccess?.spaceId === route.spaceId
				? spaceAccess
				: null;
	const hinted =
		!live &&
		route.spaceId &&
		viewer.userUuid &&
		typeof localStorage !== "undefined" &&
		loadHints(viewer.userUuid).includes(route.spaceId)
			? { spaceId: route.spaceId, level: "minimal" as const }
			: null;
	return resolveShellChrome({
		...route,
		isAuthenticated: viewer.isAuthenticated,
		access: live ?? hinted,
	});
}

export function readSpaceAccessLevel(spaceId: string): SpaceAccessLevel | null {
	return spaceAccess?.spaceId === spaceId ? spaceAccess.level : null;
}
