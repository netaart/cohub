import {
	MAX_SYSTEM_PROMPT_CHARS,
	readSystemPrompt,
	type SessionTurnRecord,
	SYSTEM_PROMPT_EXTENSIONS,
	type SystemPromptInput,
	systemPromptClientMessageId,
} from "@cohub/protocol/model";

export type ComposerSystemPromptDraft =
	| { kind: "path"; path: string }
	| { kind: "text"; text: string; name: string };

export type ComposerSystemPromptView = { name: string | null; draft: boolean };

export type SessionSystemPrompt = { filename: string | null } | null;

export const SYSTEM_PROMPT_ACCEPT = SYSTEM_PROMPT_EXTENSIONS.join(",");

export function isSystemPromptFileName(name: string) {
	const dot = name.lastIndexOf(".");
	return (
		dot > 0 &&
		(SYSTEM_PROMPT_EXTENSIONS as readonly string[]).includes(
			name.slice(dot).toLowerCase(),
		)
	);
}

export function systemPromptTextDraft(
	name: string,
	text: string,
): ComposerSystemPromptDraft | "too_large" {
	return text.length > MAX_SYSTEM_PROMPT_CHARS
		? "too_large"
		: { kind: "text", text, name };
}

export function systemPromptRequest(
	draft: ComposerSystemPromptDraft,
): SystemPromptInput {
	return draft.kind === "path"
		? { path: draft.path }
		: { text: draft.text, filename: draft.name };
}

export function optimisticSystemPromptTurn(input: {
	draft: ComposerSystemPromptDraft;
	id: string;
	sessionId: string;
	sequence: number;
	clientMessageId: string;
	user: { uuid: string | null; profile: SessionTurnRecord["authorProfile"] };
}): SessionTurnRecord {
	const { draft } = input;
	const now = new Date().toISOString();
	return {
		id: input.id,
		sessionId: input.sessionId,
		userUuid: input.user.uuid,
		sequence: input.sequence,
		executionKind: "system_prompt",
		status: "completed",
		intent: "followup",
		userContent:
			draft.kind === "text" ? [{ type: "text", text: draft.text }] : [],
		userText: null,
		assistantContent: null,
		assistantText: null,
		provider: null,
		model: null,
		stopReason: null,
		errorMessage: null,
		finalUsage: null,
		totalUsage: null,
		summary: null,
		intermediateIndex: null,
		intermediateSummary: null,
		meta: {
			optimistic: true,
			userId: input.user.uuid,
			filename: draft.kind === "path" ? draft.path : draft.name,
			clientMessageId: systemPromptClientMessageId(input.clientMessageId),
		},
		authorProfile: input.user.profile,
		startedAt: now,
		completedAt: now,
		durationMs: 0,
		createdAt: now,
		updatedAt: now,
	};
}

type SystemPromptTurnSource = {
	executionKind?: string;
	systemPrompt?: { filename: string | null };
	userContent?: Parameters<typeof readSystemPrompt>[0];
	meta?: Record<string, unknown> | null;
};

function readTurnSystemPrompt(turn: SystemPromptTurnSource): {
	filename: string | null;
} {
	if (turn.systemPrompt) return turn.systemPrompt;
	const filename =
		readSystemPrompt(turn.userContent, turn.meta)?.filename ??
		turn.meta?.filename;
	return {
		filename: typeof filename === "string" && filename ? filename : null,
	};
}

export function resolveSessionSystemPrompt(
	turns: readonly SystemPromptTurnSource[],
): SessionSystemPrompt {
	for (let index = turns.length - 1; index >= 0; index -= 1) {
		const turn = turns[index];
		if (turn?.executionKind === "system_prompt")
			return readTurnSystemPrompt(turn);
	}
	return null;
}

export function composerSystemPromptView(
	draft: ComposerSystemPromptDraft | undefined,
	session: SessionSystemPrompt,
): ComposerSystemPromptView | null {
	if (draft)
		return {
			name: draft.kind === "path" ? draft.path : draft.name,
			draft: true,
		};
	return session ? { name: session.filename, draft: false } : null;
}
