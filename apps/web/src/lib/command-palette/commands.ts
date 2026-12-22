import {
	SETTINGS_SECTIONS,
	type SettingsSection,
	settingsSectionHref,
} from "#lib/settings-nav.ts";
import { commandItemKey } from "./merge-results.ts";
import { allowsResourceType, type CommandPaletteSearchPlan } from "./scope.ts";
import {
	compareCommandItems,
	sortCommandItems,
	textMatchScore,
} from "./score.ts";
import type { CommandPaletteItem } from "./types.ts";

const COMMANDS: CommandPaletteItem[] = [
	{
		type: "command",
		id: "run-command",
		spaceId: "",
		sessionId: null,
		title: "Run Command",
		excerpt: "Execute bash in the current space",
		spaceName: null,
		matchedField: "command",
		href: "#",
		score: 0.96,
		textScore: 0.96,
		recencyScore: 0.62,
		typePriorityScore: 0.9,
		updatedAt: null,
		source: "default",
	},
	{
		type: "command",
		id: "new-space",
		spaceId: "",
		sessionId: null,
		title: "New Space",
		excerpt: "Create a new space",
		spaceName: null,
		matchedField: "command",
		href: "/spaces/new",
		score: 0.94,
		textScore: 0.94,
		recencyScore: 0.6,
		typePriorityScore: 0.8,
		updatedAt: null,
		source: "default",
	},
	{
		type: "command",
		id: "manage-spaces",
		spaceId: "",
		sessionId: null,
		title: "Manage Spaces",
		excerpt: "Browse, organize, and archive spaces",
		spaceName: null,
		matchedField: "command",
		href: "/spaces",
		score: 0.92,
		textScore: 0.92,
		recencyScore: 0.58,
		typePriorityScore: 0.76,
		updatedAt: null,
		source: "default",
	},
	{
		type: "command",
		id: "connections",
		spaceId: "",
		sessionId: null,
		title: "Connections",
		excerpt: "Library",
		spaceName: null,
		matchedField: "command",
		href: "/spaces/connections",
		score: 0.91,
		textScore: 0.91,
		recencyScore: 0.5,
		typePriorityScore: 0.6,
		updatedAt: null,
		source: "default",
	},
	{
		type: "command",
		id: "machines",
		spaceId: "",
		sessionId: null,
		title: "Machines",
		excerpt: "Library",
		spaceName: null,
		matchedField: "command",
		href: "/machines",
		score: 0.905,
		textScore: 0.905,
		recencyScore: 0.5,
		typePriorityScore: 0.6,
		updatedAt: null,
		source: "default",
	},
	{
		type: "command",
		id: "open-changelog",
		spaceId: "",
		sessionId: null,
		title: "Changelog",
		excerpt: "What's new in Cohub",
		spaceName: null,
		matchedField: "command",
		href: "/changelog",
		score: 0.9,
		textScore: 0.9,
		recencyScore: 0.45,
		typePriorityScore: 0.55,
		updatedAt: null,
		source: "default",
	},
	{
		type: "command",
		id: "about",
		spaceId: "",
		sessionId: null,
		title: "About Cohub",
		excerpt: "Versions, source code, and license",
		spaceName: null,
		matchedField: "command",
		href: "#",
		score: 0.88,
		textScore: 0.88,
		recencyScore: 0.4,
		typePriorityScore: 0.5,
		updatedAt: null,
		source: "default",
	},
];

const SETTINGS_COMMAND_PREFIX = "settings:";

const SETTINGS_ALIASES: Record<SettingsSection, string[]> = {
	general: ["general", "preferences", "profile", "language", "theme"],
	notifications: ["notifications", "inbox", "push", "email", "mentions"],
	activity: ["activity", "usage"],
	referrals: ["referrals", "invite", "referral"],
	billing: ["billing", "plan", "subscription", "balance", "credits"],
	rules: ["rules", "user rules", "instructions"],
	byok: ["byok", "providers", "codex", "chatgpt"],
};

const SETTINGS_COMMANDS: CommandPaletteItem[] = SETTINGS_SECTIONS.map(
	(section, index) => ({
		type: "command",
		id: `${SETTINGS_COMMAND_PREFIX}${section}`,
		spaceId: "",
		sessionId: null,
		title: section,
		excerpt: "Settings",
		spaceName: null,
		matchedField: "command",
		href: settingsSectionHref(section),
		score: 0.8 - index * 0.01,
		textScore: 0.8 - index * 0.01,
		recencyScore: 0.4,
		typePriorityScore: 0.5,
		updatedAt: null,
		source: "default",
	}),
);

export function settingsCommandSection(
	item: Pick<CommandPaletteItem, "type" | "id">,
): SettingsSection | null {
	if (item.type !== "command" || !item.id.startsWith(SETTINGS_COMMAND_PREFIX))
		return null;
	const section = item.id.slice(SETTINGS_COMMAND_PREFIX.length);
	return (SETTINGS_SECTIONS as readonly string[]).includes(section)
		? (section as SettingsSection)
		: null;
}

function commandAliases(item: CommandPaletteItem) {
	const section = settingsCommandSection(item);
	if (section) return [...SETTINGS_ALIASES[section], `${section} settings`];
	if (item.id === "run-command")
		return ["run command", "run bash", "shell", "terminal", "command"];
	if (item.id === "new-space")
		return ["new space", "create space", "space new"];
	if (item.id === "manage-spaces")
		return ["manage spaces", "space management", "organize spaces"];
	if (item.id === "connections")
		return [
			"connections",
			"channels",
			"integrations",
			"bots",
			"feishu",
			"discord",
			"wechat",
			"qq",
			"telegram",
			"dingtalk",
			"slack",
			"github",
			"钉钉",
		];
	if (item.id === "machines") return ["machines", "computers", "pair", "local"];
	if (item.id === "open-changelog")
		return [
			"changelog",
			"what's new",
			"whats new",
			"release notes",
			"updates",
			"version",
		];
	if (item.id === "about")
		return ["about", "version", "license", "source code", "github"];
	return [item.title];
}

function isSpaceOnlyDefault(plan: CommandPaletteSearchPlan) {
	return (
		!plan.query.trim() &&
		plan.resourceTypes?.length === 1 &&
		plan.resourceTypes[0] === "space"
	);
}

export type CommandTitleLocalizer = (item: CommandPaletteItem) => string | null;

/** Always synchronous — never waits on network or IndexedDB. */
export function resolveLocalCommandItems(
	plan: CommandPaletteSearchPlan,
	localize?: CommandTitleLocalizer,
): CommandPaletteItem[] {
	if (allowsResourceType(plan, "command"))
		return searchCommandItems(plan, localize);

	// Space lens still surfaces New Space as a local action.
	if (!isSpaceOnlyDefault(plan)) return [];
	const item = COMMANDS.find((command) => command.id === "new-space");
	return item ? [{ ...item, score: 1, textScore: 1, source: "default" }] : [];
}

function isCommandOnly(plan: CommandPaletteSearchPlan) {
	return (
		plan.resourceTypes?.length === 1 && plan.resourceTypes[0] === "command"
	);
}

export function searchCommandItems(
	plan: CommandPaletteSearchPlan,
	localize?: CommandTitleLocalizer,
) {
	if (!allowsResourceType(plan, "command")) return [];
	const query = plan.query.trim();
	if (!query) {
		if (isCommandOnly(plan))
			return [...COMMANDS, ...SETTINGS_COMMANDS].map((item) => ({
				...item,
				source: "default" as const,
			}));
		return COMMANDS.filter(
			(item) =>
				![
					"open-changelog",
					"manage-spaces",
					"connections",
					"machines",
					"about",
				].includes(item.id),
		).map((item) => ({ ...item, source: "default" as const }));
	}
	const items: CommandPaletteItem[] = [];
	for (const item of [...COMMANDS, ...SETTINGS_COMMANDS]) {
		const localizedTitle = localize?.(item);
		const textScore = Math.max(
			textMatchScore(item.title, query),
			localizedTitle ? textMatchScore(localizedTitle, query) : 0,
			...commandAliases(item).map((alias) => textMatchScore(alias, query)),
		);
		if (textScore <= 0) continue;
		const score = textScore * 0.86 + item.typePriorityScore * 0.14;
		items.push({ ...item, score, textScore, source: "local" });
	}
	return items;
}

/**
 * Merge resource results with local commands.
 * Commands always get reserved slots so they cannot be pushed out by limit
 * or delayed by remote/IndexedDB work.
 */
export function withLocalCommands(
	items: CommandPaletteItem[],
	commands: CommandPaletteItem[],
	limit = 30,
	longQuery = false,
): CommandPaletteItem[] {
	if (commands.length === 0)
		return sortCommandItems(items, longQuery).slice(0, limit);

	const commandKeys = new Set(commands.map((item) => commandItemKey(item)));
	const rest = items.filter((item) => !commandKeys.has(commandItemKey(item)));
	const room = Math.max(0, limit - commands.length);
	const topRest = sortCommandItems(rest, longQuery).slice(0, room);

	if (isNewSpaceFirst(commands)) {
		return [...commands, ...topRest].slice(0, limit);
	}
	return sortCommandItems([...commands, ...topRest], longQuery).slice(0, limit);
}

export function insertLocalCommands(
	ranked: readonly CommandPaletteItem[],
	commands: CommandPaletteItem[],
	limit = 30,
	longQuery = false,
): CommandPaletteItem[] {
	const commandKeys = new Set(commands.map((item) => commandItemKey(item)));
	const rest = ranked
		.filter((item) => !commandKeys.has(commandItemKey(item)))
		.slice(0, Math.max(0, limit - commands.length));
	if (isNewSpaceFirst(commands)) return [...commands, ...rest].slice(0, limit);
	const pending = sortCommandItems(commands, longQuery);
	const merged: CommandPaletteItem[] = [];
	for (const item of rest) {
		while (pending[0] && compareCommandItems(pending[0], item, longQuery) < 0)
			merged.push(pending.shift() as CommandPaletteItem);
		merged.push(item);
	}
	return [...merged, ...pending].slice(0, limit);
}

function isNewSpaceFirst(commands: CommandPaletteItem[]) {
	return (
		commands.length === 1 &&
		commands[0]?.type === "command" &&
		commands[0]?.id === "new-space" &&
		commands[0]?.score >= 1
	);
}
