import assert from "node:assert/strict";
import { test } from "node:test";
import {
	buildGenerationRequestMessage,
	buildGenerationResultMessage,
} from "@cohub/protocol/generation";
import type { SessionTurnRecord } from "@cohub/protocol/model";
import { generationTurnView } from "../lib/generation/generation-turn.ts";
import { createTurnTimelineBuilder } from "../lib/session-turn-render.ts";

function turn(overrides: Partial<SessionTurnRecord> = {}): SessionTurnRecord {
	return {
		id: "t1",
		sessionId: "s1",
		userUuid: null,
		sequence: 1,
		status: "completed",
		intent: "followup",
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

const IMAGE = "https://cdn.example.com/out.png";
const REFERENCE = "https://cdn.example.com/ref.png";

function generation(
	id: string,
	sequence: number,
	result: Parameters<typeof buildGenerationResultMessage>[0] | null,
	overrides: Partial<SessionTurnRecord> = {},
) {
	const request = buildGenerationRequestMessage({
		taskId: `task-${id}`,
		model: "image-model",
		parameters: { aspect_ratio: "16:9" },
		content: [
			{ type: "text", text: `prompt ${id}` },
			{
				type: "image",
				source: { type: "url", url: REFERENCE },
				meta: { role: "style" },
			},
		],
	});
	return turn({
		id,
		sequence,
		executionKind: "direct_generation",
		model: "image-model",
		userContent: request.content,
		assistantContent: result
			? buildGenerationResultMessage(result).content
			: null,
		meta: { generationTaskId: `task-${id}` },
		...overrides,
	});
}

function completed(id: string, sequence: number) {
	return generation(id, sequence, {
		taskId: `task-${id}`,
		model: "image-model",
		status: "completed",
		result: [{ type: "image", source: { type: "url", url: IMAGE } }],
	});
}

test("consecutive generation turns render as one gallery between other turns", () => {
	const build = createTurnTimelineBuilder();
	const agent = turn({ id: "a1", sequence: 1 });
	const queued = generation("g2", 3, null, { status: "queued" });
	const items = build({
		sessionId: "s1",
		turns: [
			agent,
			completed("g1", 2),
			queued,
			turn({ id: "a2", sequence: 4 }),
			completed("g3", 5),
		],
	});
	const galleries = items.filter((item) => item.kind === "generation");
	assert.deepEqual(
		galleries.map((item) => [item.id, item.turns.map((t) => t.id)]),
		[
			["generation:turn:a1", ["g1", "g2"]],
			["generation:turn:a2", ["g3"]],
		],
	);
	assert.ok(
		!items.some(
			(item) =>
				item.kind === "message" &&
				item.message.meta?.turn?.executionKind === "direct_generation",
		),
	);
});

test("generation turns project to task views with the request to reuse", () => {
	const done = generationTurnView(completed("g1", 1));
	assert.equal(done.taskId, "task-g1");
	assert.equal(done.task.status, "completed");
	assert.deepEqual(
		done.task.outputs.map((output) => [output.type, output.url]),
		[["image", IMAGE]],
	);
	assert.equal(done.task.prompt, "prompt g1");
	const { content, ...request } = done.request;
	assert.deepEqual(
		content.map((block) => block.type),
		["text", "image"],
	);
	assert.deepEqual(request, {
		model: "image-model",
		prompt: "prompt g1",
		references: [
			{
				id: "g1:1",
				type: "image",
				url: REFERENCE,
				label: "ref.png",
				role: "style",
			},
		],
		parameters: { aspect_ratio: "16:9" },
	});

	const placeholder = generationTurnView(
		generation(
			"g2",
			2,
			{ taskId: "task-g2", model: "image-model", status: "queued" },
			{ status: "queued" },
		),
	);
	assert.equal(placeholder.task.status, "pending");

	const running = generationTurnView(
		generation("g3", 3, null, { status: "running" }),
	);
	assert.equal(running.task.status, "running");

	const video = generationTurnView(
		generation("g4", 4, {
			taskId: "task-g4",
			model: "video-model",
			status: "completed",
			result: [
				{
					type: "video",
					source: { type: "url", url: "https://cdn.example.com/out.mp4" },
				},
			],
		}),
	);
	assert.equal(video.task.outputs[0]?.type, "video");
});
