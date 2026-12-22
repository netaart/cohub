import type { AskPicks } from "#lib/ask-records.ts";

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
