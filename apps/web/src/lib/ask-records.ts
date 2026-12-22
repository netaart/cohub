import type { AskAnswer, AskQuestion } from "@neta-art/cohub";

export type AskPick = string | number | boolean;
/** A multiple-choice question keeps its picks in the order made. */
export type AskPicks = AskPick | string[];

export type AskDraftFields = {
	picks: Record<string, AskPicks>;
	texts: Record<string, string>;
	writing: Record<string, boolean>;
};

/**
 * Reads an own field from an ask record. Question keys are arbitrary strings,
 * so names inherited from Object.prototype (`toString`, `constructor`, ...)
 * must not leak into drafts, answers or option details.
 */
export function askRecordValue<T>(
	record: Record<string, T> | null | undefined,
	key: string,
): T | undefined {
	if (!record) return undefined;
	const value = record[key];
	return Object.hasOwn(record, key) ? value : undefined;
}

export function askDraftComplete(
	keys: readonly string[],
	draft: AskDraftFields,
): boolean {
	return keys.every(
		(key) =>
			askRecordValue(draft.picks, key) !== undefined ||
			Boolean(askRecordValue(draft.texts, key)?.trim()),
	);
}

export function askDraftAnswer(
	question: AskQuestion,
	key: string,
	draft: Pick<AskDraftFields, "picks" | "texts">,
): AskAnswer | null {
	const text = askRecordValue(draft.texts, key)?.trim() || undefined;
	const pick = askRecordValue(draft.picks, key);
	if (pick === undefined) return text ? { type: "text", text } : null;
	const note = text ? { text } : {};
	if (Array.isArray(pick)) return { type: "choices", choices: pick, ...note };
	if (question.type === "noul")
		return { type: "noul", noul: pick as boolean, ...note };
	if (question.type === "choice")
		return { type: "choice", choice: pick as string, ...note };
	return { type: "score", score: pick as number, ...note };
}

/** Opens the free-text input; materializes its draft so `bind:value` never reads a prototype member. */
export function openAskWriting(
	draft: Pick<AskDraftFields, "texts" | "writing">,
	key: string,
): void {
	if (askRecordValue(draft.texts, key) === undefined) draft.texts[key] = "";
	draft.writing[key] = true;
}
