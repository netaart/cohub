import type {
	GlobalSearchViewerRelation,
	SpacePublicProfile,
	UserProfile,
} from "@neta-art/cohub";
import {
	buildSpaceRootRoute,
	buildSpaceSessionRoute,
} from "#lib/space-routes.ts";
import {
	parseSpaceAddressPath,
	type SpaceAddress,
	spaceIdAt,
} from "#lib/stores/space-address.ts";
import {
	applyLinkReplacements,
	type LinkMatch,
	type LinkReplacement,
} from "./link-replace.ts";
import { COHUB_WEB_ORIGIN_SOURCE } from "./platform-origin.ts";

export type SpaceMention = {
	type: "space";
	spaceId: string;
	sessionId?: string;
	label: string;
	uri: string;
	href: string;
};

export type SpaceMentionSuggestion = {
	type: "space";
	id: string;
	spaceId: string;
	name: string;
	description: string | null;
	ownerProfile: Pick<
		UserProfile,
		"userUuid" | "displayName" | "avatarUrl"
	> | null;
	spaceProfile: SpacePublicProfile;
	href: string;
	uri: string;
	activityAt: string | null;
	source: "local" | "remote" | "local+remote";
	score: number;
	textScore: number;
	recencyScore: number;
	typePriorityScore: number;
	viewerRelation?: GlobalSearchViewerRelation | "unknown" | null;
	viewerTier?: number;
	official?: boolean;
};

export type SpaceMentionTextToken =
	| { type: "text"; text: string }
	| {
			type: "spaceMention";
			label: string;
			spaceId: string;
			sessionId?: string;
			raw: string;
			uri: string;
			href: string;
	  };

export type ParsedCohubSpaceLink = {
	raw: string;
	spaceId: string;
	sessionId?: string;
};

export type SessionSpaceLookup = (
	sessionId: string,
) => string | null | undefined;

const SPACE_URI_PREFIX = "cohub://spaces/";
const SPACE_MENTION_PATTERN =
	/@\[([^\]\n]+)\]\(cohub:\/\/spaces\/([^/\s)]+)(?:\/sessions\/([^/\s)]+))?\)/g;
const VALID_SPACE_MENTION_PREFIX_PATTERN = /[\s([{<:,;!?，。！？、；：]/;
const ID_PATTERN =
	"[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}";
const RESOURCE_PATH_END_PATTERN = "(?![a-zA-Z0-9_%/-]|\\.[a-zA-Z0-9])";
const LINK_SUFFIX_PATTERN = `(?:[?#][^\\s)\\]]*)?${RESOURCE_PATH_END_PATTERN}`;
const COHUB_SPACE_LINK_PATTERN = new RegExp(
	`${COHUB_WEB_ORIGIN_SOURCE}\\/spaces\\/(${ID_PATTERN})(?:\\/sessions\\/(${ID_PATTERN}))?${LINK_SUFFIX_PATTERN}|(^|[\\s([{<:,;!?，。！？、；：])\\/spaces\\/(${ID_PATTERN})(?:\\/sessions\\/(${ID_PATTERN}))?${LINK_SUFFIX_PATTERN}`,
	"g",
);

const COHUB_SESSION_LINK_PATTERN = new RegExp(
	`${COHUB_WEB_ORIGIN_SOURCE}\\/sessions\\/(${ID_PATTERN})${LINK_SUFFIX_PATTERN}`,
	"g",
);

/** `https://cohub.live/:username/:slug[/sessions/:id]`; the path is validated separately. */
const FRIENDLY_SPACE_LINK_PATTERN = new RegExp(
	`${COHUB_WEB_ORIGIN_SOURCE}(\\/[^/\\s?#)\\]]+\\/[^/\\s?#)\\]]+)(?:\\/sessions\\/(${ID_PATTERN}))?${LINK_SUFFIX_PATTERN}`,
	"g",
);

/** Friendly Space links in `value`, with the Space id when the address is confirmed. */
function friendlySpaceLinks(value: string) {
	const links: Array<{
		index: number;
		raw: string;
		address: SpaceAddress;
		spaceId: string | null;
		sessionId?: string;
	}> = [];
	for (const match of value.matchAll(FRIENDLY_SPACE_LINK_PATTERN)) {
		const address = parseSpaceAddressPath(match[1] ?? "")?.address;
		if (!address) continue;
		const hit = spaceIdAt(address);
		links.push({
			index: match.index ?? 0,
			raw: match[0],
			address,
			spaceId: hit?.confirmed ? hit.spaceId : null,
			sessionId: match[2] || undefined,
		});
	}
	return links;
}

function sessionLinks(value: string, sessionSpaceId?: SessionSpaceLookup) {
	const links: Array<{
		index: number;
		raw: string;
		sessionId: string;
		spaceId: string | null;
	}> = [];
	for (const match of value.matchAll(COHUB_SESSION_LINK_PATTERN)) {
		const sessionId = match[1];
		if (!sessionId) continue;
		links.push({
			index: match.index ?? 0,
			raw: match[0],
			sessionId,
			spaceId: sessionSpaceId?.(sessionId) || null,
		});
	}
	return links;
}

export function unresolvedCohubSessionIds(
	value: string,
	sessionSpaceId?: SessionSpaceLookup,
): string[] {
	return [
		...new Set(
			sessionLinks(value, sessionSpaceId)
				.filter((link) => !link.spaceId)
				.map((link) => link.sessionId),
		),
	];
}

/** Addresses of pasted friendly Space links that still need a server lookup. */
export function unresolvedCohubSpaceAddresses(value: string): SpaceAddress[] {
	return friendlySpaceLinks(value)
		.filter((link) => !link.spaceId)
		.map((link) => link.address);
}

function isSpaceMentionBoundary(text: string, index: number) {
	if (index <= 0) return true;
	return VALID_SPACE_MENTION_PREFIX_PATTERN.test(text[index - 1] ?? "");
}

function safeDecode(value: string) {
	try {
		return decodeURIComponent(value);
	} catch {
		return value;
	}
}

function escapeMentionLabel(label: string) {
	return label
		.replace(/[[\]\\]/g, "")
		.replace(/\s+/g, " ")
		.trim();
}

export function buildSpaceMentionUri(spaceId: string, sessionId?: string) {
	const base = `${SPACE_URI_PREFIX}${encodeURIComponent(spaceId)}`;
	return sessionId ? `${base}/sessions/${encodeURIComponent(sessionId)}` : base;
}

export function buildSpaceMentionHref(spaceId: string, sessionId?: string) {
	return sessionId
		? buildSpaceSessionRoute(spaceId, sessionId)
		: buildSpaceRootRoute(spaceId);
}

export function buildSpaceMentionMarkdown(input: {
	spaceId: string;
	label: string;
	sessionId?: string;
}) {
	const label =
		escapeMentionLabel(input.label) || `space:${input.spaceId.slice(0, 8)}`;
	return `@[${label}](${buildSpaceMentionUri(input.spaceId, input.sessionId)})`;
}

export function parseSpaceMentionUri(
	uri: string,
): { spaceId: string; sessionId?: string } | null {
	if (!uri.startsWith(SPACE_URI_PREFIX)) return null;
	const path = uri.slice(SPACE_URI_PREFIX.length).split("/");
	const spaceId = safeDecode(path[0] ?? "").trim();
	if (!spaceId) return null;
	if (path.length === 1) return { spaceId };
	if (path.length !== 3 || path[1] !== "sessions") return null;
	const sessionId = safeDecode(path[2] ?? "").trim();
	return sessionId ? { spaceId, sessionId } : null;
}

export function extractSpaceMentionsFromText(text: string): SpaceMention[] {
	const mentions: SpaceMention[] = [];
	const seen = new Set<string>();
	for (const token of tokenizeSpaceMentionText(text)) {
		if (token.type !== "spaceMention") continue;
		const key = token.sessionId
			? `${token.spaceId}/sessions/${token.sessionId}`
			: token.spaceId;
		if (seen.has(key)) continue;
		seen.add(key);
		mentions.push({
			type: "space",
			spaceId: token.spaceId,
			...(token.sessionId ? { sessionId: token.sessionId } : {}),
			label: token.label,
			uri: token.uri,
			href: token.href,
		});
	}
	return mentions;
}

export function tokenizeSpaceMentionText(
	text: string,
): SpaceMentionTextToken[] {
	if (!text) return [];
	const tokens: SpaceMentionTextToken[] = [];
	let cursor = 0;
	for (const match of text.matchAll(SPACE_MENTION_PATTERN)) {
		const raw = match[0] ?? "";
		const index = match.index ?? 0;
		if (!isSpaceMentionBoundary(text, index)) continue;
		if (index > cursor) {
			tokens.push({ type: "text", text: text.slice(cursor, index) });
		}

		const label = match[1]?.trim();
		const spaceId = safeDecode(match[2] ?? "").trim();
		const sessionId = safeDecode(match[3] ?? "").trim() || undefined;
		if (!raw || !label || !spaceId) {
			tokens.push({ type: "text", text: raw });
		} else {
			const token: SpaceMentionTextToken = {
				type: "spaceMention",
				label,
				spaceId,
				raw,
				uri: buildSpaceMentionUri(spaceId, sessionId),
				href: buildSpaceMentionHref(spaceId, sessionId),
			};
			if (sessionId && token.type === "spaceMention")
				token.sessionId = sessionId;
			tokens.push(token);
		}
		cursor = index + raw.length;
	}

	if (cursor < text.length) {
		tokens.push({ type: "text", text: text.slice(cursor) });
	}
	return tokens;
}

export function formatSpaceMentionTextForDisplay(text: string): string {
	return tokenizeSpaceMentionText(text)
		.map((token) => {
			if (token.type === "spaceMention") return `@${token.label}`;
			return token.text;
		})
		.join("");
}

export function getCohubSpaceLinkKey(link: {
	spaceId: string;
	sessionId?: string;
}) {
	return link.sessionId
		? `${link.spaceId}/sessions/${link.sessionId}`
		: link.spaceId;
}

function spaceLinkMatches(value: string, sessionSpaceId?: SessionSpaceLookup) {
	const matches: LinkMatch<ParsedCohubSpaceLink>[] = [];
	const add = (
		index: number,
		raw: string,
		spaceId: string | null | undefined,
		sessionId: string | undefined,
	) => {
		if (spaceId) matches.push({ index, link: { raw, spaceId, sessionId } });
	};
	for (const link of friendlySpaceLinks(value)) {
		add(link.index, link.raw, link.spaceId, link.sessionId);
	}
	for (const match of value.matchAll(COHUB_SPACE_LINK_PATTERN)) {
		const prefix = match[3] ?? "";
		add(
			(match.index ?? 0) + prefix.length,
			match[0].slice(prefix.length),
			match[1] ?? match[4],
			(match[2] ?? match[5]) || undefined,
		);
	}
	for (const link of sessionLinks(value, sessionSpaceId)) {
		add(link.index, link.raw, link.spaceId, link.sessionId);
	}
	return matches.sort((a, b) => a.index - b.index);
}

export function parseCohubSpaceUrls(
	value: string,
	options: { sessionSpaceId?: SessionSpaceLookup; maxMatches?: number } = {},
): ParsedCohubSpaceLink[] {
	const unique = new Map<string, ParsedCohubSpaceLink>();
	for (const { link } of spaceLinkMatches(value, options.sessionSpaceId)) {
		const key = getCohubSpaceLinkKey(link);
		if (!unique.has(key)) unique.set(key, link);
	}
	return [...unique.values()].slice(0, options.maxMatches ?? 20);
}

export function cohubSpaceLinkReplacements(
	value: string,
	resolveLabel: (link: ParsedCohubSpaceLink) => string | null | undefined,
	sessionSpaceId?: SessionSpaceLookup,
): LinkReplacement[] {
	return spaceLinkMatches(value, sessionSpaceId).map(({ index, link }) => {
		const label = resolveLabel(link);
		return {
			index,
			raw: link.raw,
			markup: label && buildSpaceMentionMarkdown({ ...link, label }),
		};
	});
}

export function replaceCohubSpaceUrls(
	value: string,
	resolveLabel: (link: ParsedCohubSpaceLink) => string | null | undefined,
	sessionSpaceId?: SessionSpaceLookup,
) {
	return applyLinkReplacements(
		value,
		cohubSpaceLinkReplacements(value, resolveLabel, sessionSpaceId),
	);
}
