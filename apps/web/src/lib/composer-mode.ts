export type ComposerMode = "agent" | "chat" | "generate" | "note";

export const COMPOSER_MODES: readonly ComposerMode[] = [
	"agent",
	"chat",
	"generate",
	"note",
];

type ModeLabels = Readonly<Record<ComposerMode, string>>;

const MODE_COMMAND_PATTERN = /^\s*[:：](\S{0,32})$/;

function modeCommandQuery(value: string): string | null {
	const match = MODE_COMMAND_PATTERN.exec(value);
	return match ? (match[1] ?? "").toLowerCase() : null;
}

export function parseComposerModeCommand(
	value: string,
	labels: ModeLabels,
): ComposerMode | null {
	const query = modeCommandQuery(value.trimEnd());
	if (!query) return null;
	return (
		COMPOSER_MODES.find(
			(mode) => mode === query || labels[mode].toLowerCase() === query,
		) ?? null
	);
}

export function matchComposerModeCommand(
	value: string,
	labels: ModeLabels,
): ComposerMode[] | null {
	const query = modeCommandQuery(value);
	if (query === null) return null;
	return COMPOSER_MODES.filter(
		(mode) =>
			mode.startsWith(query) || labels[mode].toLowerCase().startsWith(query),
	);
}
