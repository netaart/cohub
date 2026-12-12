import type { ContentBlock } from "@cohub/protocol/core";
import type {
	GenerationContentBlock,
	PublicGenerationDeclaration,
} from "@cohub/protocol/generation";
import type { SessionTurnRecord } from "@cohub/protocol/model";
import type { TaskRunRecord } from "@neta-art/cohub";
import {
	type GenerationTaskView,
	toGenerationTaskView,
} from "@neta-art/cohub/generation-task";
import type { GenerationReference } from "./generation-input.ts";
import { requestedGenerationParameterLabels } from "./generation-parameters.ts";

export type GenerationTurnRequest = {
	model: string | null;
	content: GenerationContentBlock[];
	prompt: string;
	references: GenerationReference[];
	parameters: Record<string, unknown>;
};

export type ChatGenerationActions = {
	reuse: (view: GenerationTurnView) => void;
	useAsReference: (urls: string[]) => void;
	retry: (view: GenerationTurnView) => void;
	openTask: (taskRunId: string) => void;
};

export type GenerationTurnView = {
	turn: SessionTurnRecord;
	taskId: string | null;
	task: GenerationTaskView;
	request: GenerationTurnRequest;
	resultText: string | null;
};

type GenerationMessage = {
	taskId?: unknown;
	status?: unknown;
	model?: unknown;
	parameters?: unknown;
	content?: unknown;
	result?: unknown;
	error?: unknown;
};

function record(value: unknown): Record<string, unknown> | null {
	return value && typeof value === "object" && !Array.isArray(value)
		? (value as Record<string, unknown>)
		: null;
}

function text(value: unknown) {
	return typeof value === "string" && value.trim() ? value : null;
}

function readGenerationMessage(
	content: readonly ContentBlock[] | null | undefined,
	attachmentKind: "generation-input" | "generation-output",
): GenerationMessage | null {
	const block = content?.find(
		(candidate) =>
			candidate.type === "text" &&
			candidate._meta?.attachmentKind === attachmentKind,
	);
	if (block?.type !== "text") return null;
	try {
		return record(JSON.parse(block.text)) as GenerationMessage | null;
	} catch {
		return null;
	}
}

function readRequest(
	message: GenerationMessage | null,
	turn: SessionTurnRecord,
): GenerationTurnRequest {
	const prompt: string[] = [];
	const references: GenerationReference[] = [];
	const content = Array.isArray(message?.content) ? message.content : [];
	for (const [index, item] of content.entries()) {
		const block = record(item);
		if (block?.type === "text" && typeof block.text === "string") {
			if (block.text.trim()) prompt.push(block.text);
			continue;
		}
		const type = block?.type;
		const url = record(block?.source)?.url;
		if (
			(type !== "image" && type !== "video" && type !== "audio") ||
			typeof url !== "string"
		)
			continue;
		const role = text(record(block?.meta)?.role);
		references.push({
			id: `${turn.id}:${index}`,
			type,
			url,
			label: url.split("/").pop()?.split("?")[0] || type,
			...(role ? { role } : {}),
		});
	}
	return {
		model: text(message?.model) ?? turn.model,
		content: content as GenerationContentBlock[],
		prompt: prompt.join("\n\n"),
		references,
		parameters: record(message?.parameters) ?? {},
	};
}

function runStatus(
	turn: SessionTurnRecord,
	result: GenerationMessage | null,
): TaskRunRecord["status"] {
	if (turn.status === "completed") return "completed";
	if (
		turn.status === "failed" ||
		turn.status === "interrupted" ||
		turn.status === "cancelled"
	)
		return "failed";
	return turn.status === "running" || result?.status === "running"
		? "running"
		: "pending";
}

function firstOutputText(output: unknown) {
	if (!Array.isArray(output)) return null;
	for (const item of output) {
		const block = record(item);
		if (block?.type === "text") {
			const value = text(block.text);
			if (value) return value;
		}
	}
	return null;
}

function turnAsTaskRun(
	turn: SessionTurnRecord,
	request: GenerationMessage | null,
	result: GenerationMessage | null,
	taskId: string | null,
): TaskRunRecord {
	const status = runStatus(turn, result);
	const error = record(result?.error);
	return {
		id: taskId ?? turn.id,
		jobId: taskId ?? turn.id,
		cronJobId: null,
		taskType: "generation",
		status,
		payload: {
			data: {
				model: text(request?.model) ?? turn.model,
				content: request?.content ?? [],
			},
		},
		result:
			status === "completed"
				? { model: result?.model ?? turn.model, output: result?.result ?? [] }
				: null,
		errorMessage:
			status === "failed"
				? (turn.errorMessage ?? text(error?.message) ?? null)
				: null,
		attemptCount: 1,
		spaceId: null,
		sessionId: turn.sessionId,
		turnId: turn.id,
		userUuid: turn.userUuid,
		scheduledAt: null,
		startedAt: turn.startedAt,
		finishedAt: turn.completedAt,
		createdAt: turn.createdAt,
		updatedAt: turn.updatedAt,
	};
}

function project(turn: SessionTurnRecord): GenerationTurnView {
	const request = readGenerationMessage(turn.userContent, "generation-input");
	const result = readGenerationMessage(
		turn.assistantContent,
		"generation-output",
	);
	const taskId =
		text(turn.meta?.generationTaskId) ??
		text(request?.taskId) ??
		text(result?.taskId);
	return {
		turn,
		taskId,
		task: toGenerationTaskView(turnAsTaskRun(turn, request, result, taskId)),
		request: readRequest(request, turn),
		resultText: firstOutputText(result?.result),
	};
}

const views = new WeakMap<SessionTurnRecord, GenerationTurnView>();
const viewsByTask = new WeakMap<GenerationTaskView, GenerationTurnView>();

export function generationTurnView(
	turn: SessionTurnRecord,
): GenerationTurnView {
	let view = views.get(turn);
	if (!view) {
		view = project(turn);
		views.set(turn, view);
		viewsByTask.set(view.task, view);
	}
	return view;
}

export function generationTurnOfTask(
	task: GenerationTaskView,
): GenerationTurnView | undefined {
	return viewsByTask.get(task);
}

export function generationRequestSummary(
	request: GenerationTurnRequest,
	model: PublicGenerationDeclaration | null,
): string {
	return [
		model?.title?.trim() || request.model,
		...requestedGenerationParameterLabels(request.parameters, model),
	]
		.filter(Boolean)
		.join(" · ");
}
