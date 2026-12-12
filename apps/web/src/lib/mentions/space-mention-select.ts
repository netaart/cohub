import { textMatchScore } from "#lib/command-palette/score.ts";
import type { CommandPaletteItem } from "#lib/command-palette/types.ts";
import { pickTypedResults } from "#lib/search/result-frame.ts";
import { normalizeSpacePublicProfile } from "#lib/space-profile.ts";
import {
	buildSpaceMentionHref,
	buildSpaceMentionUri,
	type SpaceMentionSuggestion,
} from "./space.ts";

function mentionSource(
	source: CommandPaletteItem["source"],
): SpaceMentionSuggestion["source"] {
	if (source === "remote" || source === "local+remote") return source;
	return "local";
}

export function commandSpaceToMentionSuggestion(
	item: CommandPaletteItem,
): SpaceMentionSuggestion | null {
	if (item.type !== "space") return null;
	return {
		type: "space",
		id: item.spaceId,
		spaceId: item.spaceId,
		name: item.spaceName || item.title,
		description: item.excerpt,
		ownerProfile: item.ownerProfile ?? null,
		spaceProfile: normalizeSpacePublicProfile(item.spaceProfile),
		href: item.href || buildSpaceMentionHref(item.spaceId),
		uri: buildSpaceMentionUri(item.spaceId),
		activityAt: item.updatedAt,
		source: mentionSource(item.source),
		score: item.score,
		textScore: item.textScore,
		recencyScore: item.recencyScore,
		typePriorityScore: item.typePriorityScore,
		viewerRelation: item.viewerRelation,
		viewerTier: item.viewerTier,
	};
}

function excludeCurrent(
	items: readonly SpaceMentionSuggestion[],
	currentSpaceId?: string | null,
) {
	return items.filter((item) => item.spaceId !== currentSpaceId);
}

function pinOfficial(
	items: SpaceMentionSuggestion[],
	official: SpaceMentionSuggestion | null | undefined,
	query: string,
	currentSpaceId: string | null | undefined,
) {
	if (!official || official.spaceId === currentSpaceId) return items;
	if (query && textMatchScore(official.name, query) <= 0) return items;
	return [
		official,
		...items.filter((item) => item.spaceId !== official.spaceId),
	];
}

export function mergeSpaceMentionSuggestions(input: {
	local: SpaceMentionSuggestion[] | null;
	remote: SpaceMentionSuggestion[] | null;
	fallback?: boolean;
	official?: SpaceMentionSuggestion | null;
	query?: string;
	currentSpaceId?: string | null;
	limit?: number;
}): SpaceMentionSuggestion[] | null {
	const query = input.query?.trim() ?? "";
	const picked =
		query.length < 2
			? input.local
			: pickTypedResults({
					local: input.local,
					remote: input.remote,
					remoteApplicable: true,
					fallback: input.fallback ?? false,
					idOf: (item) => item.spaceId,
				});
	if (!picked) return null;
	return pinOfficial(
		excludeCurrent(picked, input.currentSpaceId),
		input.official,
		query,
		input.currentSpaceId,
	).slice(0, input.limit ?? 50);
}
