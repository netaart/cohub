import { toSpaceIdPath } from "#lib/stores/space-address.ts";

export type SameSpaceSessionLink = {
	/** Null for the Space root, which opens a new chat. */
	sessionId: string | null;
	/** Turn sequence from `?turn=`, kept verbatim. */
	turn: string | null;
};

/**
 * Same-origin link to a session of `spaceId`, or to its bare root, in either
 * address form. Window state in the link is ignored; the caller keeps its own.
 */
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
