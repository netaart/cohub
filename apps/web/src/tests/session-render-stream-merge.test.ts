import assert from "node:assert/strict";
import { test } from "node:test";
import type { ContentBlock } from "@cohub/protocol/core";
import type {
	SessionTurnRecord,
	StoredIntermediateMessage,
} from "@cohub/protocol/model";
import { mergeStreamingDeltaBlocks } from "../lib/session-streaming.ts";
import type { TimelineItem, TurnFooterPhase } from "../lib/session-tree.ts";
import {
	buildProcessEntries,
	createTurnTimelineBuilder,
} from "../lib/session-turn-render.ts";

const buildTurnTimelineItems = createTurnTimelineBuilder();

type Streaming = NonNullable<
	Parameters<typeof buildTurnTimelineItems>[0]["streaming"]
>;

function turn(overrides: Partial<SessionTurnRecord> = {}): SessionTurnRecord {
	return {
		id: "t1",
		sessionId: "s1",
		userUuid: null,
		sequence: 1,
		status: "running",
		intent: "steer",
		userContent: [{ type: "text", text: "hi" }],
		userText: "hi",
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
		...overrides,
	};
}

function message(
	content: ContentBlock[],
	text = "",
): StoredIntermediateMessage {
	return {
		id: "m1",
		sessionId: "s1",
		role: "assistant",
		content,
		text,
		provider: null,
		model: null,
		stopReason: null,
		errorMessage: null,
		usage: null,
		durationMs: null,
		toolCallsObjectKey: null,
		meta: null,
		createdAt: "2026-01-01T00:00:00.000Z",
	};
}

function toolUse(): ContentBlock {
	return {
		type: "tool_use",
		id: "tool-1",
		name: "bash",
		input: { command: "pwd" },
	};
}

function liveBlockTypes(items: TimelineItem[]) {
	const process = items.find((item) => item.kind === "process");
	return process?.kind === "process"
		? (process.live?.content.map((block) => block.type) ?? [])
		: [];
}

test("mergeStreamingDeltaBlocks appends text deltas by stream index", () => {
	const existing: ContentBlock[] = [
		{ type: "text", text: "before", _meta: { streamIndex: 0 } },
		{
			type: "tool_use",
			id: "t1",
			name: "bash",
			input: { command: "pwd" },
			_meta: { streamIndex: 1, toolStatus: "done" },
		},
		{
			type: "tool_result",
			tool_use_id: "t1",
			content: "/workspace",
			_meta: { streamIndex: 1, toolStatus: "done" },
		},
		{ type: "text", text: "af", _meta: { streamIndex: 2 } },
	];

	const delta: ContentBlock[] = [
		{ type: "text", text: "ter", _meta: { streamIndex: 2 } },
	];

	const merged = mergeStreamingDeltaBlocks(existing, delta);
	const textBlocks = merged.filter(
		(block): block is Extract<ContentBlock, { type: "text" }> =>
			block.type === "text",
	);

	assert.equal(textBlocks[0]?.text, "before");
	assert.equal(textBlocks[1]?.text, "after");

	const delta2: ContentBlock[] = [
		{ type: "text", text: "!", _meta: { streamIndex: 0 } },
	];
	const merged2 = mergeStreamingDeltaBlocks(merged, delta2);
	const textBlocks2 = merged2.filter(
		(block): block is Extract<ContentBlock, { type: "text" }> =>
			block.type === "text",
	);
	assert.equal(textBlocks2[0]?.text, "before!");
	assert.equal(textBlocks2[1]?.text, "after");
});
test("buildTurnTimelineItems renders settled steps and the live message in one process", () => {
	const items = buildTurnTimelineItems({
		sessionId: "s1",
		turns: [turn()],
		streaming: {
			sessionId: "s1",
			turnId: "t1",
			contentBlocks: [
				{
					type: "thinking",
					thinking: "still thinking",
					_meta: { streamIndex: 0 },
				},
			],
			intermediateMessages: [
				message(
					[
						{
							type: "text",
							text: "previous answer",
							_meta: { streamIndex: 1 },
						},
					],
					"previous answer",
				),
			],
			status: "streaming",
		},
	});

	const process = items.find((item) => item.kind === "process");
	assert.equal(process?.id, "turn:t1:process");
	assert.equal(
		process?.kind === "process"
			? process.intermediateMessages?.[0]?.text
			: null,
		"previous answer",
	);
	assert.deepEqual(liveBlockTypes(items), ["thinking"]);
});

test("buildTurnTimelineItems keeps the live message as the only answer while a partial assistant patch exists", () => {
	const items = buildTurnTimelineItems({
		sessionId: "s1",
		turns: [
			turn({
				assistantContent: [{ type: "text", text: "partial final patch" }],
				assistantText: "partial final patch",
				updatedAt: "2026-01-01T00:00:01.000Z",
			}),
		],
		streaming: {
			sessionId: "s1",
			turnId: "t1",
			contentBlocks: [
				{ type: "thinking", thinking: "thinking", _meta: { streamIndex: 0 } },
				{ type: "text", text: "answer", _meta: { streamIndex: 1 } },
			],
			status: "streaming",
		},
	});

	assert.equal(
		items.some(
			(item) => item.kind === "message" && item.message.role === "assistant",
		),
		false,
	);
	assert.deepEqual(liveBlockTypes(items), ["thinking", "text"]);
});

test("buildTurnTimelineItems keeps completed handoff process details while persisted index catches up", () => {
	const items = buildTurnTimelineItems({
		sessionId: "s1",
		turns: [
			turn({
				status: "completed",
				assistantContent: [{ type: "text", text: "final" }],
				assistantText: "final",
				stopReason: "end_turn",
				intermediateSummary: { messageCount: 1, toolCallCount: 0 },
				completedAt: "2026-01-01T00:00:01.000Z",
				updatedAt: "2026-01-01T00:00:01.000Z",
			}),
		],
		streaming: {
			sessionId: "s1",
			turnId: "t1",
			contentBlocks: [],
			intermediateMessages: [
				message([{ type: "text", text: "previous answer" }], "previous answer"),
			],
			status: "completed",
		},
	});

	const process = items.find(
		(item) => item.kind === "process" && item.streaming,
	);
	assert.equal(process?.kind, "process");
	assert.equal(
		process?.kind === "process"
			? process.intermediateMessages?.[0]?.text
			: null,
		"previous answer",
	);
});

test("buildTurnTimelineItems places waiting status in turn footer at the end", () => {
	const items = buildTurnTimelineItems({
		sessionId: "s1",
		turns: [turn()],
		streaming: {
			sessionId: "s1",
			turnId: "t1",
			contentBlocks: [],
			intermediateMessages: [message([toolUse()])],
			status: "streaming",
			runtimePhase: "llm_call_started",
			runtimeProvider: "openai",
			runtimeModel: "gpt-5",
		},
	});

	// Waiting status must not live on the process card.
	const processItem = items.find((item) => item.kind === "process");
	assert.equal(processItem?.kind, "process");
	assert.equal(
		processItem && "runtimePhase" in processItem
			? processItem.runtimePhase
			: undefined,
		undefined,
	);
	const processIndex = items.findIndex((item) => item.kind === "process");
	const footerIndex = items.findIndex((item) => item.kind === "turn_footer");
	assert.ok(processIndex >= 0);
	assert.ok(footerIndex > processIndex);
	assert.equal(footerIndex, items.length - 1);
	assert.equal(
		items[footerIndex]?.kind === "turn_footer"
			? items[footerIndex].phase
			: null,
		"waiting_model",
	);
	assert.equal(
		items[footerIndex]?.kind === "turn_footer"
			? items[footerIndex].runtimeModel
			: null,
		"gpt-5",
	);
});

test("buildTurnTimelineItems shows the turn footer only while no live content streams", () => {
	const cases: Array<[Partial<Streaming>, TurnFooterPhase | null]> = [
		[
			{ executionKind: "direct_generation", status: "pending" },
			"starting_generation",
		],
		[
			{ contentBlocks: [{ type: "text", text: "hello" }], runtimePhase: null },
			null,
		],
		[
			{
				contentBlocks: [{ type: "thinking", thinking: "still thinking" }],
				runtimePhase: "llm_call_started",
			},
			null,
		],
		[
			{ intermediateMessages: [message([toolUse()])], runtimePhase: null },
			"waiting_model",
		],
		[
			{ contentBlocks: [toolUse()], runtimePhase: "llm_call_started" },
			"waiting_model",
		],
	];
	for (const [streaming, phase] of cases) {
		const items = buildTurnTimelineItems({
			sessionId: "s1",
			turns: [turn()],
			streaming: {
				sessionId: "s1",
				turnId: "t1",
				contentBlocks: [],
				status: "streaming",
				...streaming,
			},
		});
		const footer = items.find((item) => item.kind === "turn_footer");
		assert.equal(footer?.kind === "turn_footer" ? footer.phase : null, phase);
		if (phase) assert.equal(items.at(-1)?.kind, "turn_footer");
	}
});

test("buildTurnTimelineItems shows the final message duration, or total duration and cost for direct generation", () => {
	const completed = {
		status: "completed",
		assistantContent: [{ type: "text", text: "final" }],
		assistantText: "final",
		startedAt: "2026-01-01T00:00:00.000Z",
		completedAt: "2026-01-01T00:00:08.000Z",
		durationMs: 8000,
		updatedAt: "2026-01-01T00:00:08.000Z",
	} satisfies Partial<SessionTurnRecord>;
	const assistantMeta = (record: SessionTurnRecord) => {
		const assistant = buildTurnTimelineItems({
			sessionId: "s1",
			turns: [record],
		}).find(
			(item) => item.kind === "message" && item.message.role === "assistant",
		);
		return assistant?.kind === "message" ? assistant.message.meta : null;
	};

	assert.equal(
		assistantMeta(
			turn({
				...completed,
				stopReason: "end_turn",
				meta: { finalMessageDurationMs: 1523 },
			}),
		)?.durationMs,
		1523,
	);
	const generation = assistantMeta(
		turn({
			...completed,
			id: "t-create",
			executionKind: "direct_generation",
			intent: "followup",
			provider: "generation",
			model: "image-model",
			finalUsage: { cost: { total: 0.012 } },
			totalUsage: { cost: { total: 0.012 } },
		}),
	);
	assert.equal(generation?.durationMs, 8000);
	assert.deepEqual(generation?.usage, { cost: { total: 0.012 } });
});

test("buildTurnTimelineItems never renders a queued follow-up as the streaming turn", () => {
	const items = buildTurnTimelineItems({
		sessionId: "s1",
		// The live turn record is not loaded yet; only a queued follow-up is.
		turns: [
			turn({
				id: "turn-queued",
				sequence: 2,
				status: "queued",
				intent: "followup",
				userContent: [{ type: "text", text: "queued follow-up" }],
				userText: "queued follow-up",
			}),
		],
		streaming: {
			sessionId: "s1",
			turnId: "turn-running",
			contentBlocks: [],
			intermediateMessages: [
				message([{ type: "text", text: "working" }], "working"),
			],
			status: "streaming",
		},
	});

	// The queued follow-up is owned by the queue UI, not the timeline.
	assert.equal(
		items.some((item) => "turn" in item && item.turn.id === "turn-queued"),
		false,
	);
	// The live process still renders, anchored to the real streaming turn.
	const process = items.find((item) => item.kind === "process");
	assert.equal(process?.kind, "process");
	assert.equal(
		process?.kind === "process" ? process.turn.id : null,
		"turn-running",
	);
});

test("restoring a running Turn never invents a starting footer or thinking block", () => {
	const streaming = {
		sessionId: "s",
		turnId: "t",
		status: "pending",
		contentBlocks: [],
	};
	for (const contentBlocks of [
		[],
		[{ type: "thinking" as const, thinking: "" }],
	]) {
		const resumed = buildTurnTimelineItems({
			sessionId: "s",
			turns: [],
			streaming: { ...streaming, resumed: true, contentBlocks },
		});
		assert.equal(
			resumed.some(
				(item) => item.kind === "turn_footer" || item.kind === "message",
			),
			false,
		);
	}
	const fresh = buildTurnTimelineItems({
		sessionId: "s",
		turns: [],
		streaming,
	});
	assert.equal(
		fresh.some(
			(item) => item.kind === "turn_footer" && item.phase === "starting",
		),
		true,
	);
	const waiting = buildTurnTimelineItems({
		sessionId: "s",
		turns: [],
		streaming: {
			...streaming,
			resumed: true,
			runtimePhase: "llm_call_started",
		},
	});
	assert.equal(
		waiting.some(
			(item) => item.kind === "turn_footer" && item.phase === "waiting_model",
		),
		true,
	);
});
test("buildProcessEntries settles the live message in place and folds silent steps", () => {
	const step = (id: string, ordinal: number | null, text = id) => ({
		id,
		meta: { messageOrdinal: ordinal },
		content: text ? [{ type: "text" as const, text }] : [],
		stopReason: null,
	});
	const live = buildProcessEntries([step("a", 0)], step("live", 1));
	const settled = buildProcessEntries([step("a", 0), step("b", 1)], null);
	assert.equal(live[1]?.key, settled[1]?.key);
	const entries = buildProcessEntries(
		[step("a", 0), step("a", 0), step("b", null, ""), step("c", 2, "")],
		step("d", 0),
	);
	assert.deepEqual(
		entries.map((entry) => entry.kind),
		["step", "step", "run", "step"],
	);
	const keys = entries.map((entry) => entry.key);
	assert.equal(new Set(keys).size, keys.length);
});
