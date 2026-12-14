import { toSpaceIdPath } from "#lib/stores/space-address.ts";

export type SameSpaceSessionLink = {
	sessionId: string | null;
	turn: string | null;
};

/** Same-origin link to `spaceId` or one of its sessions; the link's window is ignored. */
export function sameSpaceSessionLink(
	href: string,
	base: Pick<URL, "href" | "origin">,
	spaceId: string,
): SameSpaceSessionLink | null {
	let url: URL;
	try {
		url = new URL(href, base.href);
	} catch {
		return null;
	}
	if (url.origin !== base.origin || url.hash) return null;
	const match = /^\/spaces\/([^/]+)(?:\/sessions\/([^/]+))?\/?$/.exec(
		toSpaceIdPath(url.pathname),
	);
	if (!match) return null;
	const sessionId = match[2] ?? null;
	// A root link with a query targets a window or resource, not a new chat.
	if (!sessionId && url.search) return null;
	try {
		if (decodeURIComponent(match[1]) !== spaceId) return null;
		if (sessionId) decodeURIComponent(sessionId);
	} catch {
		return null;
	}
	return { sessionId, turn: url.searchParams.get("turn") };
}
