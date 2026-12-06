export type LinkMatch<T extends { raw: string }> = { index: number; link: T };

export type LinkReplacement = {
	index: number;
	raw: string;
	markup: string | null | undefined;
};

/** One pass over the original text, so inserted markup is never matched again. */
export function applyLinkReplacements(
	value: string,
	replacements: readonly LinkReplacement[],
) {
	let result = "";
	let cursor = 0;
	for (const { index, raw, markup } of [...replacements].sort(
		(a, b) => a.index - b.index,
	)) {
		if (index < cursor || !markup) continue;
		result += value.slice(cursor, index) + markup;
		cursor = index + raw.length;
	}
	return result + value.slice(cursor);
}
