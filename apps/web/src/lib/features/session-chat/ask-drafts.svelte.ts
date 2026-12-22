export type AskPick = string | number | boolean;
/** A multiple-choice question keeps its picks in the order made. */
export type AskPicks = AskPick | string[];

class AskDraft {
	picks = $state<Record<string, AskPicks>>({});
	texts = $state<Record<string, string>>({});
	writing = $state<Record<string, boolean>>({});
	constructor(readonly sessionId: string) {}
}

const drafts = new Map<string, AskDraft>();

export function askDraft(ask: { id: string; sessionId: string }): AskDraft {
	const existing = drafts.get(ask.id);
	if (existing) return existing;
	const draft = new AskDraft(ask.sessionId);
	drafts.set(ask.id, draft);
	return draft;
}

export function clearAskDraft(askId: string) {
	drafts.delete(askId);
}

export function keepAskDrafts(sessionId: string, askIds: readonly string[]) {
	const open = new Set(askIds);
	for (const [id, draft] of drafts) {
		if (draft.sessionId === sessionId && !open.has(id)) drafts.delete(id);
	}
}
