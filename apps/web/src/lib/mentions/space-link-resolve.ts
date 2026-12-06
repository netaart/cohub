import type { SessionRecord, SpaceRecord } from "@neta-art/cohub";
import { sdk } from "#lib/sdk.ts";
import { sessionStore } from "#lib/stores/session-store.ts";
import type { ParsedCohubSpaceLink } from "./space.ts";

const LINK_RESOLVE_LIMIT = 20;
const SESSION_LABEL_LIMIT = 72;

function compactText(
	value: string | null | undefined,
	fallback: string,
	limit = 48,
) {
	const text = (value ?? "").replace(/\s+/g, " ").trim() || fallback;
	return text.length > limit
		? `${text.slice(0, Math.max(0, limit - 1))}…`
		: text;
}

function buildSessionMentionLabel(input: {
	space: SpaceRecord;
	session: SessionRecord;
}) {
	const spaceLabel = compactText(
		input.space.name ?? input.space.title,
		`space:${input.space.id.slice(0, 8)}`,
		32,
	);
	const sessionLabel = compactText(
		input.session.title,
		`session:${input.session.id.slice(0, 8)}`,
		48,
	);
	const label = `${spaceLabel}/${sessionLabel}`;
	return label.length > SESSION_LABEL_LIMIT
		? `${label.slice(0, SESSION_LABEL_LIMIT - 1)}…`
		: label;
}

function linkKey(link: Pick<ParsedCohubSpaceLink, "spaceId" | "sessionId">) {
	return link.sessionId
		? `${link.spaceId}/sessions/${link.sessionId}`
		: link.spaceId;
}

function abortable(signal?: AbortSignal) {
	return (input: RequestInfo | URL, init?: RequestInit) =>
		fetch(input, { ...init, signal });
}

async function fetchSessionMention(sessionId: string, signal?: AbortSignal) {
	const { space, session } = await sdk.user.getSession(
		sessionId,
		abortable(signal),
	);
	sessionStore.merge(session);
	return {
		key: linkKey({ spaceId: space.id, sessionId }),
		label: buildSessionMentionLabel({ space, session }),
	};
}

export function knownSessionSpaceId(sessionId: string) {
	return sessionStore.get(sessionId)?.spaceId;
}

export async function confirmCohubSessionLinks(
	sessionIds: string[],
	options?: { signal?: AbortSignal },
): Promise<Map<string, string>> {
	const labels = new Map<string, string>();
	await Promise.all(
		sessionIds.slice(0, LINK_RESOLVE_LIMIT).map(async (sessionId) => {
			try {
				const { key, label } = await fetchSessionMention(
					sessionId,
					options?.signal,
				);
				labels.set(key, label);
			} catch {
				// Inaccessible or deleted Sessions stay plain text.
			}
		}),
	);
	return labels;
}

export async function resolveCohubLinkMentionLabels(
	links: ParsedCohubSpaceLink[],
	options?: { signal?: AbortSignal; limit?: number },
): Promise<Map<string, string>> {
	const unique = [
		...new Map(links.map((link) => [linkKey(link), link])).values(),
	]
		.filter((link) => link.spaceId)
		.slice(0, options?.limit ?? LINK_RESOLVE_LIMIT);
	const resolved = new Map<string, string>();

	await Promise.all(
		unique.map(async (link) => {
			try {
				if (link.sessionId) {
					const { key, label } = await fetchSessionMention(
						link.sessionId,
						options?.signal,
					);
					if (key === linkKey(link)) resolved.set(key, label);
					return;
				}
				const space = await sdk
					.space(link.spaceId)
					.get(abortable(options?.signal));
				const name = space.name ?? space.title;
				if (name) resolved.set(linkKey(link), name);
			} catch {
				// Keep unresolved links as plain text. This intentionally covers missing
				// permissions, deleted sessions, and transient network errors.
			}
		}),
	);

	return resolved;
}

export { linkKey as getCohubLinkMentionKey };
