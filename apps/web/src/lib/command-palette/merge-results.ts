import type { GlobalSearchResult } from "@neta-art/cohub";
import type { CommandPaletteItem } from "./types.ts";

type CommandItemKeySource = Pick<CommandPaletteItem, "type" | "id">;

export function commandItemKey(item: CommandItemKeySource) {
	return `${item.type}:${item.id}`;
}

export function remoteToItem(item: GlobalSearchResult): CommandPaletteItem {
	return {
		...item,
		excerpt: item.excerpt ?? null,
		spaceName: item.spaceName ?? null,
		viewerRelation: item.viewerRelation ?? null,
		viewerTier: item.effectiveTier ?? undefined,
		source: "remote",
		remoteScore: item.score,
	};
}
