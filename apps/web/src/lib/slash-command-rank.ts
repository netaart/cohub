import type { HarnessCommand } from "@cohub/protocol/runtime";
import type {
	PromptTemplateCatalogEntry,
	SkillCatalogEntry,
} from "@neta-art/cohub";

export type SlashCommandKind = "prompt" | "skill" | "harness";

export type SlashCommand = {
	kind: SlashCommandKind;
	name: string;
	insert?: string;
	description: string;
	scope?: SkillCatalogEntry["scope"];
	source?: SkillCatalogEntry["source"];
	argumentHint?: string;
	category?: string;
	group: string;
};

export type MatchRange = readonly [start: number, end: number];

export type RankedSlashCommand = SlashCommand & {
	ranges: readonly MatchRange[];
};

type IndexedCommand = {
	command: SlashCommand;
	name: string;
	wordStarts: number[];
	groupTerm: string;
	description: string;
};

export type SlashCommandIndex = readonly IndexedCommand[];

const SKILL_NAMESPACE = "skill:";
const collator = new Intl.Collator();
const KIND_RANK: Record<SlashCommandKind, number> = {
	prompt: 0,
	skill: 1,
	harness: 2,
};
const SCOPE_RANK: Record<SkillCatalogEntry["scope"], number> = {
	project: 0,
	user: 1,
	mod: 2,
	platform: 3,
};

const Tier = {
	exact: 7,
	prefix: 6,
	wordPrefix: 5,
	substring: 4,
	fuzzy: 3,
	group: 2,
	description: 1,
} as const;
const TIER_COUNT = Tier.exact + 1;

export function slashCommandLabel(
	command: Pick<SlashCommand, "kind" | "name">,
) {
	return command.kind === "skill"
		? `${SKILL_NAMESPACE}${command.name}`
		: command.name;
}

export function buildSlashCommandIndex(input: {
	prompts: readonly PromptTemplateCatalogEntry[];
	skills: readonly SkillCatalogEntry[];
	harnessCommands: readonly HarnessCommand[];
	harnessLabel: string;
}): SlashCommandIndex {
	const commands: SlashCommand[] = [];
	for (const item of input.prompts) {
		commands.push({
			kind: "prompt",
			name: item.name,
			description: item.description,
			scope: item.scope,
			argumentHint: item.argumentHint,
			category: item.category,
			group: `prompt:${item.category || item.scope}`,
		});
	}
	for (const item of input.skills) {
		commands.push({
			kind: "skill",
			name: item.name,
			description: item.description,
			scope: item.scope,
			source: item.source,
			group: item.source
				? `skill:mod:${item.source.mountSlug}`
				: `skill:${item.scope}`,
		});
	}
	const taken = new Set(commands.map((c) => `/${slashCommandLabel(c)}`));
	for (const item of input.harnessCommands) {
		if (taken.has(item.insert)) continue;
		taken.add(item.insert);
		commands.push({
			kind: "harness",
			name: item.name,
			insert: item.insert,
			description: item.description ?? "",
			argumentHint: item.argumentHint,
			category: input.harnessLabel,
			group: "harness",
		});
	}

	const groupScope = new Map<string, number>();
	for (const command of commands) {
		const rank = command.scope ? SCOPE_RANK[command.scope] : 0;
		groupScope.set(
			command.group,
			Math.min(groupScope.get(command.group) ?? rank, rank),
		);
	}
	commands.sort(
		(a, b) =>
			KIND_RANK[a.kind] - KIND_RANK[b.kind] ||
			(groupScope.get(a.group) ?? 0) - (groupScope.get(b.group) ?? 0) ||
			collator.compare(a.group, b.group) ||
			collator.compare(a.name, b.name),
	);

	return commands.map((command) => ({
		command,
		name: command.name.toLowerCase(),
		wordStarts: wordStarts(command.name),
		groupTerm: groupTerm(command),
		description: command.description.toLowerCase(),
	}));
}

export function rankSlashCommands(
	index: SlashCommandIndex,
	rawQuery: string,
): RankedSlashCommand[] {
	const query = rawQuery.toLowerCase();
	if (!query) return index.map((entry) => ({ ...entry.command, ranges: [] }));

	const buckets: RankedSlashCommand[][] = Array.from(
		{ length: TIER_COUNT },
		() => [],
	);
	const skillQuery = query.startsWith(SKILL_NAMESPACE)
		? query.slice(SKILL_NAMESPACE.length)
		: null;
	const typingNamespace =
		skillQuery === null &&
		query.length >= 2 &&
		SKILL_NAMESPACE.startsWith(query);

	for (const entry of index) {
		const isSkill = entry.command.kind === "skill";
		const match =
			skillQuery === null || !isSkill
				? matchEntry(entry, query)
				: skillQuery
					? matchEntry(entry, skillQuery)
					: { tier: Tier.prefix, ranges: [] };
		if (isSkill && typingNamespace && (!match || match.tier < Tier.group)) {
			buckets[Tier.group].push({
				...entry.command,
				ranges: [[0, query.length]],
			});
			continue;
		}
		if (!match) continue;
		const offset = isSkill ? SKILL_NAMESPACE.length : 0;
		const ranges: MatchRange[] = match.ranges.map(([s, e]) => [
			s + offset,
			e + offset,
		]);
		if (isSkill && skillQuery !== null) ranges.unshift([0, offset]);
		buckets[match.tier].push({ ...entry.command, ranges });
	}

	return buckets.reverse().flat();
}

type Match = { tier: number; ranges: MatchRange[] };

function matchEntry(entry: IndexedCommand, query: string): Match | null {
	const named = matchName(entry, query);
	if (named) return named;
	if (isSingleLetter(query)) return null;
	const fuzzy = fuzzyRanges(entry, query);
	if (fuzzy) return { tier: Tier.fuzzy, ranges: fuzzy };
	if (entry.groupTerm && hasWordPrefix(entry.groupTerm, query)) {
		return { tier: Tier.group, ranges: [] };
	}
	if (hasWordPrefix(entry.description, query)) {
		return { tier: Tier.description, ranges: [] };
	}
	return null;
}

function matchName(entry: IndexedCommand, query: string): Match | null {
	const { name } = entry;
	const whole: MatchRange[] = [[0, query.length]];
	if (name === query) return { tier: Tier.exact, ranges: whole };
	if (name.startsWith(query)) return { tier: Tier.prefix, ranges: whole };
	for (const start of entry.wordStarts) {
		if (start > 0 && name.startsWith(query, start)) {
			return {
				tier: Tier.wordPrefix,
				ranges: [[start, start + query.length]],
			};
		}
	}
	const at = isSingleLetter(query) ? -1 : name.indexOf(query);
	if (at !== -1) {
		return { tier: Tier.substring, ranges: [[at, at + query.length]] };
	}
	return null;
}

function fuzzyRanges(entry: IndexedCommand, query: string) {
	const { name } = entry;
	for (const start of entry.wordStarts) {
		if (name[start] !== query[0]) continue;
		const ranges: [number, number][] = [];
		let qi = 0;
		for (let i = start; i < name.length && qi < query.length; i += 1) {
			if (name[i] !== query[qi]) continue;
			const last = ranges.at(-1);
			if (last && last[1] === i) last[1] = i + 1;
			else ranges.push([i, i + 1]);
			qi += 1;
		}
		if (qi === query.length) return ranges;
	}
	return null;
}

function hasWordPrefix(text: string, query: string) {
	for (
		let at = text.indexOf(query);
		at !== -1;
		at = text.indexOf(query, at + 1)
	) {
		if (at === 0 || !isWordChar(text[at - 1])) return true;
	}
	return false;
}

function wordStarts(name: string) {
	const starts: number[] = [];
	for (let i = 0; i < name.length; i += 1) {
		const prev = name[i - 1];
		const char = name[i];
		if (!isWordChar(char.toLowerCase())) continue;
		if (
			i === 0 ||
			!isWordChar(prev.toLowerCase()) ||
			(prev === prev.toLowerCase() &&
				char !== char.toLowerCase() &&
				prev !== prev.toUpperCase())
		) {
			starts.push(i);
		}
	}
	return starts;
}

function isWordChar(char: string) {
	return (char >= "a" && char <= "z") || (char >= "0" && char <= "9");
}

function isSingleLetter(query: string) {
	return query.length < 2 && isWordChar(query);
}

function groupTerm(command: SlashCommand) {
	const term =
		command.kind === "prompt"
			? command.category
			: command.kind === "skill"
				? command.source?.mountSlug
				: undefined;
	return term?.toLowerCase() ?? "";
}
