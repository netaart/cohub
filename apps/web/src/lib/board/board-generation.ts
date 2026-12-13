import type {
	CreateGenerationTaskRequest,
	GenerationContentBlock,
} from "@cohub/protocol/generation";
import type { TaskRunRecord } from "@neta-art/cohub";
import type { BoardRect, BoardTaskSnapshot } from "@neta-art/cohub/board";

const PENDING_TASK_GAP = 48;

function record(value: unknown): Record<string, unknown> | null {
	return value && typeof value === "object" && !Array.isArray(value)
		? (value as Record<string, unknown>)
		: null;
}

function isGenerationContentBlock(
	value: unknown,
): value is GenerationContentBlock {
	const block = record(value);
	if (!block) return false;
	if (block.meta !== undefined && !record(block.meta)) return false;
	if (block.type === "text") return typeof block.text === "string";
	if (
		block.type !== "image" &&
		block.type !== "video" &&
		block.type !== "audio"
	)
		return false;
	const source = record(block.source);
	if (source?.type === "url") return typeof source.url === "string";
	return (
		source?.type === "base64" &&
		typeof source.mediaType === "string" &&
		typeof source.data === "string"
	);
}

export function regenerationRequestFromTaskRun(
	run: TaskRunRecord,
): CreateGenerationTaskRequest {
	const { spaceId } = run;
	if (run.taskType !== "generation" || !spaceId) {
		throw new Error("This task cannot be regenerated.");
	}
	const payload = record(run.payload);
	const data = record(payload?.data) ?? payload;
	const model = data?.model;
	const content = data?.content;
	const parameters = data?.parameters;
	const meta = data?.meta;
	if (
		typeof model !== "string" ||
		!model.trim() ||
		!Array.isArray(content) ||
		content.length === 0 ||
		!content.every(isGenerationContentBlock) ||
		(parameters !== undefined && !record(parameters)) ||
		(meta !== undefined && !record(meta))
	) {
		throw new Error("The original generation input is unavailable.");
	}
	const { boardContext: _boardContext, ...modelMeta } = (meta ?? {}) as Record<
		string,
		unknown
	>;
	return {
		spaceId,
		model,
		content,
		...(parameters === undefined
			? {}
			: { parameters: parameters as Record<string, unknown> }),
		...(Object.keys(modelMeta).length > 0 ? { meta: modelMeta } : {}),
	};
}

export function pendingTaskPosition(
	source: BoardRect,
	card: { width: number },
) {
	return {
		x: source.x + source.width + PENDING_TASK_GAP + card.width / 2,
		y: source.y + source.height / 2,
	};
}

export function pendingTaskGridPositions(
	first: { x: number; y: number },
	card: { width: number; height: number },
	count: number,
) {
	const columns = Math.ceil(Math.sqrt(count));
	const rows = Math.ceil(count / columns);
	return Array.from({ length: count }, (_, index) => ({
		x: first.x + (index % columns) * (card.width + PENDING_TASK_GAP),
		y:
			first.y +
			(Math.floor(index / columns) - (rows - 1) / 2) *
				(card.height + PENDING_TASK_GAP),
	}));
}

export function pendingGenerationTaskSnapshot(input: {
	prompt: string;
	model: string;
	now?: string;
}): BoardTaskSnapshot {
	const prompt = input.prompt.replace(/\s+/g, " ").trim();
	const excerpt = prompt.slice(0, 480);
	return {
		taskType: "generation",
		status: "pending",
		title: excerpt.slice(0, 240) || "Media generation",
		model: input.model,
		...(excerpt ? { promptExcerpt: excerpt } : {}),
		artifactCount: 0,
		artifacts: [],
		updatedAt: input.now ?? new Date().toISOString(),
	};
}
