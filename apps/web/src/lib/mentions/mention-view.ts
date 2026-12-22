import type { ComposerMode } from "#lib/composer-mode.ts";
import type { ConnectionMentionSuggestion } from "./connection.ts";
import type { MachineMentionSuggestion } from "./machine.ts";
import type { SpaceMentionSuggestion } from "./space.ts";
import type { UserMentionSuggestion } from "./user.ts";

export type MentionSuggestion =
	| SpaceMentionSuggestion
	| ConnectionMentionSuggestion
	| MachineMentionSuggestion
	| UserMentionSuggestion;

export type MentionKind = MentionSuggestion["type"];
export type MentionTab = "all" | MentionKind;
export type MentionOrder = readonly MentionKind[];

const AGENT_ORDER: MentionOrder = ["space", "connection", "machine", "user"];
const CHAT_ORDER: MentionOrder = ["user", "space", "connection", "machine"];

export const mentionOrder = (mode: ComposerMode): MentionOrder =>
	mode === "chat" ? CHAT_ORDER : AGENT_ORDER;

export const mentionTabs = (order: MentionOrder): MentionTab[] => [
	"all",
	...order,
];

const allTabLimit = (rank: number) => (rank === 0 ? 4 : 3);

export type MentionView = {
	items: MentionSuggestion[];
	filled: ReadonlySet<MentionKind>;
};

function groupByKind(items: Iterable<MentionSuggestion>, order: MentionOrder) {
	const byKind = new Map<MentionKind, MentionSuggestion[]>(
		order.map((kind) => [kind, []]),
	);
	for (const item of items) byKind.get(item.type)?.push(item);
	return byKind;
}

/** Rows arriving after a lower section has rows stay out of "all" so nothing below them moves. */
function* settledRows(
	items: readonly MentionSuggestion[],
	order: MentionOrder,
) {
	let deepest = 0;
	for (const item of items) {
		const rank = order.indexOf(item.type);
		if (rank < deepest) continue;
		deepest = rank;
		yield item;
	}
}

export function buildMentionView(
	items: readonly MentionSuggestion[],
	tab: MentionTab,
	order: MentionOrder,
): MentionView {
	const byKind = groupByKind(items, order);
	const filled = new Set(order.filter((kind) => byKind.get(kind)?.length));
	if (tab !== "all") return { items: byKind.get(tab) ?? [], filled };
	const settled = groupByKind(settledRows(items, order), order);
	return {
		items: order.flatMap((kind, rank) =>
			(settled.get(kind) ?? []).slice(0, allTabLimit(rank)),
		),
		filled,
	};
}

export function nextMentionTab(
	tab: MentionTab,
	filled: ReadonlySet<MentionKind>,
	order: MentionOrder,
): MentionTab {
	const tabs = mentionTabs(order);
	const start = tabs.indexOf(tab);
	for (let step = 1; step <= tabs.length; step += 1) {
		const next = tabs[(start + step) % tabs.length] ?? "all";
		if (next === "all" || filled.has(next)) return next;
	}
	return "all";
}
