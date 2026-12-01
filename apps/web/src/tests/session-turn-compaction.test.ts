import assert from "node:assert/strict";
import { test } from "node:test";
import type {
	SessionTurnRecord,
	StoredIntermediateMessage,
} from "@cohub/protocol/model";
import { buildTurnTimelineItems } from "../lib/session-turn-render.ts";

const compactionSummary = {
	messageCount: 1,
	toolCallCount: 0,
	compaction: {
		count: 1,
		summarizedMessageCountTotal: 4,
		attemptCountTotal: 1,
		usage: null,
		durationMsTotal: 1000,
		last: null,
	},
};

function turn(
	id: string,
	sequence: number,
	patch: Partial<SessionTurnRecord>,
): SessionTurnRecord {
	return {
		id,
		sessionId: "s1",
		userUuid: null,
		sequence,
		status: "completed",
		intent: "steer",
		userContent: [{ type: "text", text: id }],
		userText: id,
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
		durationMs: null,
		completedAt: null,
		createdAt: "2026-01-01T00:00:00.000Z",
		updatedAt: "2026-01-01T00:00:00.000Z",
		...patch,
	};
}

const compacted: StoredIntermediateMessage = {
	id: "c1",
	sessionId: "s1",
	role: "system",
	content: [{ type: "system_note", note_type: "compacted", text: "summary" }],
	text: null,
	provider: null,
	model: null,
	stopReason: null,
	errorMessage: null,
	usage: null,
	durationMs: null,
	toolCallsObjectKey: null,
	meta: { messageKind: "compacted" },
	createdAt: "2026-01-01T00:00:00.000Z",
};

const kinds = (items: ReturnType<typeof buildTurnTimelineItems>) =>
	items.map((item) =>
		item.kind === "message" ? `${item.message.role}` : item.kind,
	);

test("a compaction stays a process step and also closes the Turn it is stored in", () => {
	const items = buildTurnTimelineItems({
		sessionId: "s1",
		turns: [
			turn("answered", 1, {
				assistantText: "done",
				intermediateSummary: compactionSummary,
			}),
			turn("unanswered", 2, {
				status: "interrupted",
				intermediateSummary: compactionSummary,
			}),
		],
	});

	// The answered Turn shows it inside the final message, above the meta bar.
	assert.deepEqual(kinds(items), [
		"user",
		"process",
		"assistant",
		"user",
		"process",
		"turn_compaction",
	]);
});

test("a live compaction also closes the running Turn until its final message arrives", () => {
	const items = buildTurnTimelineItems({
		sessionId: "s1",
		turns: [turn("live", 1, { status: "running" })],
		streaming: {
			sessionId: "s1",
			turnId: "live",
			contentBlocks: [],
			intermediateMessages: [compacted],
			status: "streaming",
		},
	});

	const compaction = items.find((item) => item.kind === "turn_compaction");
	assert.deepEqual(
		compaction?.kind === "turn_compaction"
			? compaction.messages?.map((message) => message.id)
			: null,
		["c1"],
	);
	assert.deepEqual(kinds(items), [
		"user",
		"process",
		"turn_compaction",
		"turn_footer",
	]);
});
