import type { ContentBlock } from "@cohub/protocol/core";
import type {
	SessionTurnIntermediateSummary,
	SessionTurnRecord,
	StoredIntermediateMessage,
} from "@cohub/protocol/model";
import { hasSentTurns } from "./sent-turns.ts";
import { createStreamingIntermediateMessage } from "./session-streaming-message.ts";
import type {
	ChatMessage,
	TimelineItem,
	TurnFooterPhase,
} from "./session-tree.ts";
import { reuseUnchangedItems } from "./structural-sharing.ts";

function getTurnContextWindow(turn: SessionTurnRecord) {
	const raw = turn.meta?.contextWindow;
	return typeof raw === "number" && raw > 0 ? raw : null;
}

type TurnIdentity = { id: string; meta?: SessionTurnRecord["meta"] };

function getTurnClientMessageId(turn: Pick<TurnIdentity, "meta">) {
	const value = turn.meta?.clientMessageId;
	return typeof value === "string" && value.trim() ? value.trim() : null;
}

export function getTurnRenderKey(turn: TurnIdentity) {
	const clientMessageId = getTurnClientMessageId(turn);
	return clientMessageId ? `client:${clientMessageId}` : `turn:${turn.id}`;
}

function isOptimisticTurn(turn: Pick<SessionTurnRecord, "meta">) {
	return turn.meta?.optimistic === true;
}

function isTerminalTurn(turn: SessionTurnRecord) {
	return (
		turn.status === "completed" ||
		turn.status === "failed" ||
		turn.status === "interrupted" ||
		turn.status === "merged" ||
		turn.status === "cancelled"
	);
}

function parseTurnUpdatedAt(turn: SessionTurnRecord) {
	const value = Date.parse(turn.updatedAt);
	return Number.isFinite(value) ? value : 0;
}

function shouldPreferRenderableTurn(
	current: SessionTurnRecord,
	incoming: SessionTurnRecord,
) {
	if (isOptimisticTurn(current) && !isOptimisticTurn(incoming)) return true;
	if (!isOptimisticTurn(current) && isOptimisticTurn(incoming)) return false;
	if (!isTerminalTurn(current) && isTerminalTurn(incoming)) return true;
	if (isTerminalTurn(current) && !isTerminalTurn(incoming)) return false;
	return parseTurnUpdatedAt(incoming) >= parseTurnUpdatedAt(current);
}

function dedupeRenderableTurnsByClientMessageId(turns: SessionTurnRecord[]) {
	const byClientMessageId = new Map<string, SessionTurnRecord>();
	const withoutClientMessageId: SessionTurnRecord[] = [];
	for (const turn of turns) {
		const clientMessageId = getTurnClientMessageId(turn);
		if (!clientMessageId) {
			withoutClientMessageId.push(turn);
			continue;
		}
		const current = byClientMessageId.get(clientMessageId);
		if (!current || shouldPreferRenderableTurn(current, turn)) {
			byClientMessageId.set(clientMessageId, turn);
		}
	}
	return [...withoutClientMessageId, ...byClientMessageId.values()].sort(
		(a, b) => a.sequence - b.sequence || a.createdAt.localeCompare(b.createdAt),
	);
}

function getFinalMessageDurationMs(turn: SessionTurnRecord) {
	const raw = turn.meta?.finalMessageDurationMs;
	return typeof raw === "number" && raw > 0 ? raw : null;
}

export function turnToSystemPromptMessage(
	turn: SessionTurnRecord,
): ChatMessage {
	return {
		id: `${getTurnRenderKey(turn)}:system_prompt`,
		sourceId: turn.id,
		role: "system",
		content: turn.userContent,
		text: "",
		sequence: turn.sequence * 10,
		createdAt: turn.startedAt ?? turn.createdAt,
		meta: { messageKind: "system_prompt", turnId: turn.id, turn },
	};
}

const systemPromptMessages = new WeakMap<SessionTurnRecord, ChatMessage>();

export function turnToUserMessage(turn: SessionTurnRecord): ChatMessage {
	const meta = turn.meta ?? {};
	const renderKey = getTurnRenderKey(turn);
	return {
		id: `${renderKey}:user`,
		sourceId: turn.id,
		role: "user",
		content: turn.userContent,
		text: turn.userText ?? "",
		sequence: turn.sequence * 10,
		blocks: [...turn.userContent],
		authorUuid: (meta.userId as string | undefined) ?? turn.userUuid,
		authorProfile: turn.authorProfile ?? null,
		createdAt: turn.startedAt ?? turn.createdAt,
		meta: {
			messageKind: "turn_user",
			turnId: turn.id,
			turn,
		},
	};
}

export function turnToAssistantMessage(
	turn: SessionTurnRecord,
): ChatMessage | null {
	const isAborted = turn.stopReason === "aborted";
	if (
		!turn.assistantContent &&
		!turn.errorMessage &&
		!turn.assistantText &&
		!isAborted
	)
		return null;
	const content =
		turn.assistantContent ??
		(turn.assistantText
			? [{ type: "text", text: turn.assistantText } satisfies ContentBlock]
			: []);
	return {
		id: `${getTurnRenderKey(turn)}:assistant`,
		sourceId: turn.id,
		role: "assistant",
		content,
		text: isAborted
			? (turn.assistantText ?? "")
			: (turn.assistantText ?? turn.errorMessage ?? ""),
		sequence: turn.sequence * 10 + 2,
		blocks: [...content],
		createdAt: turn.completedAt ?? turn.updatedAt,
		meta: {
			messageKind:
				turn.status === "failed"
					? "assistant_error"
					: turn.status === "interrupted"
						? "assistant_interrupted"
						: "assistant_final",
			turnId: turn.id,
			turn,
			model: turn.model,
			provider: turn.provider,
			contextWindow: getTurnContextWindow(turn),
			usage: turn.finalUsage,
			durationMs: getFinalMessageDurationMs(turn),
			stopReason: turn.stopReason,
			errorMessage: isAborted ? null : turn.errorMessage,
		},
	};
}

export function buildStreamingPreviewBlocks(
	content: ContentBlock[],
	options?: { truncatedStart?: boolean },
) {
	if (content.length === 0) return [];

	let appliedTruncatedPrefix = false;
	return content.flatMap((block): ContentBlock[] => {
		if (block.type === "text") {
			if (!block.text.trim()) return [];
			const prefix = options?.truncatedStart && !appliedTruncatedPrefix;
			appliedTruncatedPrefix = true;
			return [
				prefix ? { ...block, text: `…${block.text.trimStart()}` } : block,
			];
		}
		if (block.type === "thinking") return block.thinking.trim() ? [block] : [];
		return [block];
	});
}

/**
 * Queued follow-ups and steers live in the queue until they start. Generation
 * turns queue as tasks and show as pending tiles instead.
 */
export function isQueuedMessageTurn(
	turn: Pick<SessionTurnRecord, "status" | "intent" | "executionKind">,
) {
	return (
		turn.status === "queued" &&
		turn.executionKind !== "direct_generation" &&
		(turn.intent === "followup" || turn.intent === "steer")
	);
}

function countToolUses(messages: StoredIntermediateMessage[]) {
	return messages.reduce(
		(count, message) =>
			count +
			message.content.filter((block) => block.type === "tool_use").length,
		0,
	);
}

function hasLiveAssistantPreview(blocks: ContentBlock[]) {
	return blocks.some((block) => {
		if (block.type === "text") return block.text.trim().length > 0;
		if (block.type === "thinking") return block.thinking.trim().length > 0;
		return false;
	});
}

function resolveTurnFooterPhase(streaming: {
	status?: string;
	resumed?: boolean;
	contentBlocks: ContentBlock[];
	intermediateMessages?: StoredIntermediateMessage[];
	runtimePhase?: "llm_call_started" | null;
}): TurnFooterPhase | null {
	// Fresh thinking/text is the status itself.
	if (hasLiveAssistantPreview(streaming.contentBlocks)) return null;

	// Authoritative signal from the agent: next LLM call is in flight.
	// Allow residual tool-only blocks — those are previous-round leftovers,
	// not the next assistant answer.
	if (streaming.runtimePhase === "llm_call_started") return "waiting_model";

	// Only show starting while the active turn has nothing to render yet.
	if (
		streaming.status === "pending" &&
		!streaming.resumed &&
		(streaming.intermediateMessages?.length ?? 0) === 0
	) {
		return "starting";
	}

	// Between tool rounds after intermediate archive: process history exists,
	// live preview is empty, generation still active. Show waiting even before
	// the next llm_call_started lifecycle event. Require empty contentBlocks so
	// actively streaming tools in the current round don't look like waiting.
	if (
		(streaming.status === "streaming" || streaming.status === "pending") &&
		streaming.contentBlocks.length === 0 &&
		(streaming.intermediateMessages?.length ?? 0) > 0
	) {
		return "waiting_model";
	}

	if (
		streaming.status === "streaming" &&
		streaming.contentBlocks.length > 0 &&
		streaming.contentBlocks.every((block) => block.type === "thinking")
	) {
		return "thinking";
	}

	return null;
}

/**
 * Resolve the `createdAt` for the live streaming preview.
 *
 * The timeline is rebuilt on every stream chunk, so stamping the preview with
 * `new Date()` at render time makes its displayed time keep advancing with the
 * client clock even when the stream has stalled. Prefer the server-side emit
 * time of the latest chunk: it advances with the stream yet freezes between
 * chunks, reflecting when the agent last produced content. Fall back to the
 * generation start time, then render time as a last resort.
 */
function resolveStreamingPreviewCreatedAt(
	streaming:
		| { lastPatchAt?: number | null; startedAt?: number | null }
		| null
		| undefined,
	fallback: string,
): string {
	const time = streaming?.lastPatchAt ?? streaming?.startedAt;
	if (typeof time === "number" && Number.isFinite(time)) {
		return new Date(time).toISOString();
	}
	return fallback;
}

function sentItem(turn: SessionTurnRecord, streaming = false): TimelineItem {
	return {
		id: `${getTurnRenderKey(turn)}:sent`,
		kind: "sent",
		turnId: turn.id,
		...(streaming ? { streaming } : {}),
	};
}

type TurnTimelineInput = {
	sessionId: string | null;
	turns: SessionTurnRecord[];
	streaming?: {
		sessionId: string;
		turnId?: string | null;
		messageOrdinal?: number | null;
		contentBlocks: ContentBlock[];
		intermediateMessages?: StoredIntermediateMessage[];
		executionKind?: SessionTurnRecord["executionKind"];
		truncatedStart?: boolean;
		status?: string;
		resumed?: boolean;
		runtimePhase?: "llm_call_started" | null;
		runtimeProvider?: string | null;
		runtimeModel?: string | null;
		lastPatchAt?: number | null;
		lastEventAt?: number | null;
		startedAt?: number | null;
	} | null;
};

type TurnMessages = {
	user: ChatMessage;
	assistant: ChatMessage | null;
};

type TimelineCache = {
	orderedTurns: WeakMap<SessionTurnRecord[], SessionTurnRecord[]>;
	messages: WeakMap<SessionTurnRecord, TurnMessages>;
	generationRuns: Map<string, SessionTurnRecord[]>;
};

/** Scoped to a chat host; workspace turns and their arrays are immutable snapshots. */
export function createTurnTimelineBuilder() {
	const cache: TimelineCache = {
		orderedTurns: new WeakMap(),
		messages: new WeakMap(),
		generationRuns: new Map(),
	};
	let previous: TimelineItem[] = [];
	return (input: TurnTimelineInput) =>
		(previous = reuseUnchangedItems(
			previous,
			renderTurnTimelineItems(input, cache),
		));
}

export function buildTurnTimelineItems(
	input: TurnTimelineInput,
): TimelineItem[] {
	return renderTurnTimelineItems(input);
}

type ProcessMessage = Pick<
	StoredIntermediateMessage,
	"id" | "meta" | "content" | "stopReason"
>;

export function hasStepText(message: Pick<ProcessMessage, "content">) {
	return message.content.some(
		(block) => block.type === "text" && block.text.trim().length > 0,
	);
}

export type ProcessEntry<T> =
	| { kind: "step"; key: string; message: T; live: boolean }
	| { kind: "run"; key: string; messages: T[] };

// Ordinal keys let the live message settle in place; collisions fall back to unique id keys.
export function buildProcessEntries<T extends ProcessMessage>(
	settled: readonly T[],
	live: T | null,
): ProcessEntry<T>[] {
	const used = new Set<string>();
	const keyOf = (message: T) => {
		const ordinal = message.meta?.messageOrdinal;
		let key =
			typeof ordinal === "number" && !used.has(`o:${ordinal}`)
				? `o:${ordinal}`
				: `id:${message.id}`;
		for (let n = 1; used.has(key); n += 1) key = `id:${message.id}:${n}`;
		used.add(key);
		return key;
	};
	const entries: ProcessEntry<T>[] = [];
	for (const message of settled) {
		const key = keyOf(message);
		const last = entries.at(-1);
		if (
			hasStepText(message) ||
			message.stopReason === "error" ||
			message.meta?.messageKind === "compacted"
		)
			entries.push({ kind: "step", key, message, live: false });
		else if (last?.kind === "run") last.messages.push(message);
		else entries.push({ kind: "run", key: `run:${key}`, messages: [message] });
	}
	if (live)
		entries.push({ kind: "step", key: keyOf(live), message: live, live: true });
	return entries;
}

function buildLiveMessage(
	streaming: NonNullable<TurnTimelineInput["streaming"]>,
	renderCreatedAt: string,
): StoredIntermediateMessage | null {
	const blocks = buildStreamingPreviewBlocks(streaming.contentBlocks, {
		truncatedStart: streaming.truncatedStart,
	});
	return createStreamingIntermediateMessage({
		sessionId: streaming.sessionId,
		turnId: streaming.turnId,
		messageOrdinal: streaming.messageOrdinal ?? null,
		contentBlocks: blocks,
		createdAt: resolveStreamingPreviewCreatedAt(streaming, renderCreatedAt),
	});
}

export function isCompactionMessage(
	message: Pick<StoredIntermediateMessage, "meta">,
) {
	return message.meta?.messageKind === "compacted";
}

export function getTurnCompactionCount(
	turn: Pick<SessionTurnRecord, "intermediateSummary">,
) {
	return turn.intermediateSummary?.compaction?.count ?? 0;
}

function buildProcessItem(input: {
	turn: SessionTurnRecord;
	summary?: SessionTurnIntermediateSummary | null;
	intermediateMessages?: StoredIntermediateMessage[];
	live?: StoredIntermediateMessage | null;
	streaming?: boolean;
	running?: boolean;
}): TimelineItem | null {
	const messages = input.intermediateMessages ?? [];
	const persistedCount = input.summary?.messageCount ?? 0;
	if (!input.streaming) {
		return persistedCount > 0 && input.summary
			? {
					id: `${getTurnRenderKey(input.turn)}:process`,
					kind: "process",
					turn: input.turn,
					summary: input.summary,
				}
			: null;
	}
	if (messages.length === 0 && persistedCount === 0 && !input.live) return null;
	return {
		id: `${getTurnRenderKey(input.turn)}:process`,
		kind: "process",
		turn: input.turn,
		summary: {
			...(input.summary ?? {}),
			messageCount: Math.max(persistedCount, messages.length),
			toolCallCount: Math.max(
				input.summary?.toolCallCount ?? 0,
				countToolUses(messages),
			),
		},
		intermediateMessages: messages.length > 0 ? messages : undefined,
		live: input.live ?? null,
		streaming: true,
		running: input.running ?? false,
	};
}

function stabilizeGenerationRuns(
	items: TimelineItem[],
	runs: Map<string, SessionTurnRecord[]>,
	cache: TimelineCache,
) {
	const previous = cache.generationRuns;
	cache.generationRuns = runs;
	for (const [index, item] of items.entries()) {
		if (item.kind !== "generation") continue;
		const prior = previous.get(item.id);
		if (
			prior &&
			prior.length === item.turns.length &&
			prior.every((turn, turnIndex) => turn === item.turns[turnIndex])
		) {
			items[index] = { ...item, turns: prior };
			runs.set(item.id, prior);
		}
	}
}

function renderTurnTimelineItems(
	input: TurnTimelineInput,
	cache?: TimelineCache,
): TimelineItem[] {
	const renderCreatedAt = new Date().toISOString();
	const items: TimelineItem[] = [];
	const streamingTurnId = input.streaming?.turnId ?? null;
	const hasStreamingState = Boolean(
		input.streaming &&
			(input.streaming.status === "pending" ||
				input.streaming.status === "streaming"),
	);
	const liveIntermediateMessages = input.streaming?.intermediateMessages ?? [];
	const liveMessage =
		hasStreamingState && input.streaming
			? buildLiveMessage(input.streaming, renderCreatedAt)
			: null;
	let streamingProcessInserted = false;
	let streamingSentTurn: SessionTurnRecord | null = null;
	let turns = cache?.orderedTurns.get(input.turns);
	if (!turns) {
		turns = dedupeRenderableTurnsByClientMessageId(input.turns);
		cache?.orderedTurns.set(input.turns, turns);
	}
	const adoptingTurnId =
		hasStreamingState && !streamingTurnId
			? (turns.findLast(
					(turn) =>
						!isQueuedMessageTurn(turn) &&
						turn.intent !== "compact" &&
						turn.executionKind !== "direct_generation",
				)?.id ?? null)
			: null;
	const generationRuns = new Map<string, SessionTurnRecord[]>();
	let generationRun: SessionTurnRecord[] | null = null;
	let lastTurnKey: string | null = null;
	for (const turn of turns) {
		const turnRenderKey = getTurnRenderKey(turn);
		if (turn.executionKind === "direct_generation") {
			if (!generationRun) {
				// Keyed by the turn before the run, so appends keep it mounted.
				const id = `generation:${lastTurnKey ?? "head"}`;
				generationRun = [];
				generationRuns.set(id, generationRun);
				items.push({ id, kind: "generation", turns: generationRun });
			}
			generationRun.push(turn);
			continue;
		}
		// Queued follow-ups render in the follow-up queue; the active one stays
		// visible while its server record reconciles with the optimistic one.
		if (isQueuedMessageTurn(turn) && turn.id !== streamingTurnId) continue;
		generationRun = null;
		lastTurnKey = turnRenderKey;
		if (turn.intent === "compact") {
			items.push({
				id: `${turnRenderKey}:compact`,
				kind: "compact",
				turn,
			});
			continue;
		}
		if (turn.executionKind === "system_prompt") {
			let message = systemPromptMessages.get(turn);
			if (!message) {
				message = turnToSystemPromptMessage(turn);
				systemPromptMessages.set(turn, message);
			}
			items.push({
				id: `${turnRenderKey}:system_prompt`,
				kind: "message",
				message,
			});
			continue;
		}
		let messages = cache?.messages.get(turn);
		if (!messages) {
			messages = {
				user: turnToUserMessage(turn),
				assistant: turnToAssistantMessage(turn),
			};
			cache?.messages.set(turn, messages);
		}
		items.push({
			id: `${turnRenderKey}:user`,
			kind: "message",
			message: messages.user,
		});
		const adoptsStream =
			streamingTurnId === turn.id ||
			(turn.id === adoptingTurnId &&
				!(turn.intermediateSummary?.messageCount ?? 0));
		if (adoptsStream) streamingProcessInserted = true;
		const process = buildProcessItem({
			turn,
			summary: turn.intermediateSummary,
			...(adoptsStream
				? {
						intermediateMessages: liveIntermediateMessages,
						live: liveMessage,
						streaming: true,
						running: hasStreamingState,
					}
				: {}),
		});
		if (process) items.push(process);
		const isLiveTurn = hasStreamingState && streamingTurnId === turn.id;
		const assistant = messages.assistant;
		// Keep the live message as the visual source of truth until generation is
		// terminal. Finalized / reconciled turn patches can arrive before the full
		// persisted turn is available, and temporarily swapping to those partial
		// records makes blocks such as thinking vanish and then reappear.
		if (assistant && !isLiveTurn) {
			items.push({
				id: `${turnRenderKey}:assistant`,
				kind: "message",
				message: assistant,
			});
		} else {
			// Without a final message the notice closes the Turn on its own.
			const liveCompactions = adoptsStream
				? liveIntermediateMessages.filter(isCompactionMessage)
				: [];
			if (liveCompactions.length > 0 || getTurnCompactionCount(turn) > 0)
				items.push({
					id: `${turnRenderKey}:compaction`,
					kind: "turn_compaction",
					turn,
					...(liveCompactions.length > 0 ? { messages: liveCompactions } : {}),
				});
		}
		if (hasSentTurns(turn)) {
			if (isLiveTurn) streamingSentTurn = turn;
			else items.push(sentItem(turn));
		}
	}
	if (cache) stabilizeGenerationRuns(items, generationRuns, cache);
	const generationStream =
		input.streaming?.executionKind === "direct_generation";
	if (hasStreamingState && !streamingProcessInserted && !generationStream) {
		const fallbackSequence = (input.turns.at(-1)?.sequence ?? 0) + 1;
		const fallbackTurn = input.turns.at(-1);
		const sessionId = input.streaming?.sessionId ?? input.sessionId ?? "active";
		// Neither a queued follow-up nor a generation turn is the agent's live
		// turn; never clone one as running before that record loads.
		const turn =
			fallbackTurn &&
			!isQueuedMessageTurn(fallbackTurn) &&
			fallbackTurn.executionKind !== "direct_generation"
				? { ...fallbackTurn, status: "running" as const }
				: ({
						id: input.streaming?.turnId ?? `streaming:${sessionId}`,
						sessionId,
						userUuid: null,
						sequence: fallbackSequence,
						status: "running",
						intent: "steer",
						userContent: [],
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
						meta: null,
						startedAt: null,
						completedAt: null,
						durationMs: null,
						createdAt: renderCreatedAt,
						updatedAt: renderCreatedAt,
					} satisfies SessionTurnRecord);
		const process = buildProcessItem({
			turn,
			intermediateMessages: liveIntermediateMessages,
			live: liveMessage,
			streaming: true,
			running: true,
		});
		if (process) items.push({ ...process, id: `${process.id}:pending` });
	}
	if (streamingSentTurn) items.push(sentItem(streamingSentTurn, true));
	// Turn footer sits at the very end of the active turn — a tail status for
	// "still waiting / starting", not a mid-timeline process card.
	if (hasStreamingState && input.streaming && !generationStream) {
		const footerPhase = resolveTurnFooterPhase(input.streaming);
		if (footerPhase) {
			const streamingTurn =
				input.turns.find((turn) => turn.id === streamingTurnId) ?? null;
			const footerTurn = streamingTurn ?? input.turns.at(-1) ?? null;
			const footerKey = footerTurn
				? getTurnRenderKey(footerTurn)
				: `streaming:${input.streaming.sessionId ?? input.sessionId ?? "active"}`;
			items.push({
				id: `${footerKey}:footer`,
				kind: "turn_footer",
				phase: footerPhase,
				runtimeProvider: input.streaming.runtimeModel
					? (input.streaming.runtimeProvider ?? null)
					: (streamingTurn?.provider ?? null),
				runtimeModel:
					input.streaming.runtimeModel ?? streamingTurn?.model ?? null,
				since: input.streaming.lastEventAt ?? input.streaming.startedAt ?? null,
			});
		}
	}
	return items;
}
