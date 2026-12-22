import { USER_MENTION_URI_PREFIX } from "@cohub/protocol";
import {
	buildAppMentionHref,
	buildAppMentionUri,
	cohubAppLinkReplacements,
	type ParsedCohubAppLink,
	parseAppMentionUri,
} from "./app.ts";
import { parseConnectionMentionUri } from "./connection.ts";
import { applyLinkReplacements } from "./link-replace.ts";
import { parseMachineMentionUri } from "./machine.ts";
import {
	buildSpaceMentionHref,
	buildSpaceMentionUri,
	cohubSpaceLinkReplacements,
	type ParsedCohubSpaceLink,
	parseSpaceMentionUri,
	type SessionSpaceLookup,
} from "./space.ts";

export type ResourceMentionTextToken =
	| { type: "text"; text: string }
	| {
			type: "spaceMention";
			label: string;
			spaceId: string;
			sessionId?: string;
			raw: string;
			uri: string;
			href: string;
	  }
	| {
			type: "userMention";
			label: string;
			userUuid: string;
			raw: string;
			uri: string;
	  }
	| {
			type: "connectionMention";
			label: string;
			connectionId: string;
			raw: string;
			uri: string;
	  }
	| {
			type: "machineMention";
			label: string;
			address: string;
			raw: string;
			uri: string;
	  }
	| {
			type: "appMention";
			label: string;
			username: string;
			spaceSlug: string;
			appSlug: string;
			launchSuffix: string;
			raw: string;
			uri: string;
			href: string;
	  };

const RESOURCE_MENTION_PATTERN =
	/@\[([^\]\n]+)\]\((cohub:\/\/(?:spaces|apps|users|connections|machines)\/[^\s)]+)\)/g;
const VALID_MENTION_PREFIX_PATTERN = /[\s([{<:,;!?，。！？、；：]/;

function isMentionBoundary(text: string, index: number) {
	return index <= 0 || VALID_MENTION_PREFIX_PATTERN.test(text[index - 1] ?? "");
}

export function tokenizeResourceMentionText(
	text: string,
): ResourceMentionTextToken[] {
	if (!text) return [];
	const tokens: ResourceMentionTextToken[] = [];
	let cursor = 0;
	for (const match of text.matchAll(RESOURCE_MENTION_PATTERN)) {
		const raw = match[0] ?? "";
		const index = match.index ?? 0;
		if (!isMentionBoundary(text, index)) continue;
		if (index > cursor)
			tokens.push({ type: "text", text: text.slice(cursor, index) });

		const label = match[1]?.trim() ?? "";
		const uri = match[2] ?? "";
		const space = parseSpaceMentionUri(uri);
		const app = parseAppMentionUri(uri);
		const userUuid = parseUserMentionUri(uri);
		const connectionId = parseConnectionMentionUri(uri);
		const address = parseMachineMentionUri(uri);
		if (
			!raw ||
			!label ||
			(!space && !app && !userUuid && !connectionId && !address)
		) {
			tokens.push({ type: "text", text: raw });
		} else if (space) {
			tokens.push({
				type: "spaceMention",
				label,
				spaceId: space.spaceId,
				...(space.sessionId ? { sessionId: space.sessionId } : {}),
				raw,
				uri: buildSpaceMentionUri(space.spaceId, space.sessionId),
				href: buildSpaceMentionHref(space.spaceId, space.sessionId),
			});
		} else if (userUuid) {
			tokens.push({ type: "userMention", label, userUuid, raw, uri });
		} else if (connectionId) {
			tokens.push({ type: "connectionMention", label, connectionId, raw, uri });
		} else if (address) {
			tokens.push({ type: "machineMention", label, address, raw, uri });
		} else if (app) {
			tokens.push({
				type: "appMention",
				label,
				...app,
				raw,
				uri: buildAppMentionUri(app),
				href: buildAppMentionHref(app),
			});
		}
		cursor = index + raw.length;
	}
	if (cursor < text.length)
		tokens.push({ type: "text", text: text.slice(cursor) });
	return tokens;
}

export function parseUserMentionUri(uri: string): string | null {
	if (!uri.startsWith(USER_MENTION_URI_PREFIX)) return null;
	const id = uri.slice(USER_MENTION_URI_PREFIX.length);
	return /^[A-Za-z0-9_-]{1,128}$/.test(id) ? id : null;
}

export function formatResourceMentionTextForDisplay(text: string) {
	return tokenizeResourceMentionText(text)
		.map((token) => (token.type === "text" ? token.text : `@${token.label}`))
		.join("");
}

export function replaceCohubResourceUrls(
	text: string,
	resolve: {
		space: (link: ParsedCohubSpaceLink) => string | null | undefined;
		app: (link: ParsedCohubAppLink) => string | null | undefined;
		sessionSpaceId?: SessionSpaceLookup;
	},
) {
	return applyLinkReplacements(text, [
		...cohubSpaceLinkReplacements(text, resolve.space, resolve.sessionSpaceId),
		...cohubAppLinkReplacements(text, resolve.app),
	]);
}
