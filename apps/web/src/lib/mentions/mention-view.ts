import type { ConnectionMentionSuggestion } from "./connection.ts";
import type { SpaceMentionSuggestion } from "./space.ts";
import type { UserMentionSuggestion } from "./user.ts";

export type MentionSuggestion =
	| SpaceMentionSuggestion
	| ConnectionMentionSuggestion
	| UserMentionSuggestion;

export type MentionKind = MentionSuggestion["type"];
export type MentionTab = "all" | MentionKind;

export const MENTION_KINDS = [
	"space",
	"connection",
	"user",
] as const satisfies readonly MentionKind[];
export const MENTION_TABS = [
	"all",
	...MENTION_KINDS,
] as const satisfies readonly MentionTab[];

const ALL_TAB_LIMIT: Record<MentionKind, number> = {
	space: 4,
	connection: 3,
	user: 3,
};

export type MentionView = {
	items: MentionSuggestion[];
	filled: ReadonlySet<MentionKind>;
};

function groupByKind(items: Iterable<MentionSuggestion>) {
	const byKind = new Map<MentionKind, MentionSuggestion[]>(
		MENTION_KINDS.map((kind) => [kind, []]),
	);
	for (const item of items) byKind.get(item.type)?.push(item);
	return byKind;
}

/** Rows arriving after a lower section has rows stay out of "all" so nothing below them moves. */
function* settledRows(items: readonly MentionSuggestion[]) {
	let deepest = 0;
	for (const item of items) {
		const rank = MENTION_KINDS.indexOf(item.type);
		if (rank < deepest) continue;
		deepest = rank;
		yield item;
	}
}

export function buildMentionView(
	items: readonly MentionSuggestion[],
	tab: MentionTab,
): MentionView {
	const byKind = groupByKind(items);
	const filled = new Set(
		MENTION_KINDS.filter((kind) => byKind.get(kind)?.length),
	);
	if (tab !== "all") return { items: byKind.get(tab) ?? [], filled };
	const settled = groupByKind(settledRows(items));
	return {
		items: MENTION_KINDS.flatMap((kind) =>
			(settled.get(kind) ?? []).slice(0, ALL_TAB_LIMIT[kind]),
		),
		filled,
	};
}

export function nextMentionTab(
	tab: MentionTab,
	filled: ReadonlySet<MentionKind>,
): MentionTab {
	const start = MENTION_TABS.indexOf(tab);
	for (let step = 1; step <= MENTION_TABS.length; step += 1) {
		const next = MENTION_TABS[(start + step) % MENTION_TABS.length] ?? "all";
		if (next === "all" || filled.has(next)) return next;
	}
	return "all";
}
