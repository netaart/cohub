import {
	type AskAnswer,
	type AskQuestionSet,
	askAnswersError,
} from "@neta-art/cohub";

export type AskPick = string | number | boolean;
/** A multiple-choice question keeps its picks in the order made. */
export type AskPicks = AskPick | string[];

class AskDraft {
	afterAnswer?: () => void;
	picks = $state<Record<string, AskPicks>>({});
	texts = $state<Record<string, string>>({});
	writing = $state<Record<string, boolean>>({});
	update = $state.raw<AskQuestionSet | null>(null);
	constructor(
		readonly sessionId: string,
		defaults?: AskQuestionSet["defaults"],
	) {
		for (const [key, answer] of Object.entries(defaults ?? {}))
			this.preset(key, answer);
	}

	private readonly cleared = new Set<string>();

	clearPick(key: string) {
		this.cleared.add(key);
		delete this.picks[key];
	}

	apply(result: AskQuestionSet, sent: Record<string, AskAnswer>) {
		for (const [key, answer] of Object.entries(sent)) {
			if (!askAnswersError(result.questions, { [key]: answer }, true)) continue;
			delete this.picks[key];
			if (!Object.hasOwn(result.questions, key)) {
				delete this.texts[key];
				delete this.writing[key];
			}
		}
		for (const [key, preset] of Object.entries(result.defaults ?? {})) {
			if (
				!(key in this.picks) &&
				!this.writing[key] &&
				!this.cleared.has(key)
			) {
				this.preset(key, preset);
			}
		}
		this.update = result;
	}

	private preset(key: string, answer: AskAnswer) {
		if (answer.text) {
			this.writing[key] = true;
			this.texts[key] = answer.text;
		}
		if (answer.type === "choice") this.picks[key] = answer.choice;
		if (answer.type === "choices") this.picks[key] = [...answer.choices];
		if (answer.type === "score") this.picks[key] = answer.score;
		if (answer.type === "noul") this.picks[key] = answer.noul;
	}
}

const drafts = new Map<string, AskDraft>();

export function askDraft(ask: {
	id: string;
	sessionId: string;
	defaults?: AskQuestionSet["defaults"];
}): AskDraft {
	const existing = drafts.get(ask.id);
	if (existing) return existing;
	const draft = new AskDraft(ask.sessionId, ask.defaults);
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
