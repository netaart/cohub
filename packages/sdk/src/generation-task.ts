import {
	asRecord,
	blockDurationMs,
	blockMimeType,
	blockNaturalSize,
	blockPreviewUrl,
	blockTitle,
	blockUrl,
	contentBlocks,
	declaredModelExtension,
	generationCovers,
	generationModels,
	generationOutput,
	generationPrompt,
	taskData,
} from "@cohub/protocol";
import { mimeTypeForPath } from "@cohub/protocol/fs";
import type { TaskRunRecord } from "./types.js";

/** Media a generation delivers; text blocks (revised prompts, refusals) are not outputs. */
export type GenerationOutputType = "image" | "video" | "audio" | "3d";

export type GenerationTaskOutput = {
	index: number;
	type: GenerationOutputType;
	/** Null for inline payloads; resolve with {@link generationOutputSource}. */
	url: string | null;
	previewUrl: string | null;
	title: string | null;
	mimeType: string | null;
	/** Provider format for downloads, including models the viewer cannot open. */
	modelExtension?: string;
	width: number | null;
	height: number | null;
	durationMs: number | null;
	/** The list response stripped the inline payload; fetch the run detail. */
	deferred: boolean;
};

export type GenerationTaskView = {
	id: string;
	status: TaskRunRecord["status"];
	spaceId: string | null;
	sessionId: string | null;
	turnId: string | null;
	model: string | null;
	prompt: string | null;
	errorMessage: string | null;
	outputs: GenerationTaskOutput[];
	createdAt: string;
	startedAt: string | null;
	finishedAt: string | null;
	updatedAt: string;
};

const INLINE_KEYS = ["data", "base64", "contentBase64"] as const;

function isDeferred(block: Record<string, unknown>) {
	return block.deferredBase64 === true || asRecord(block.source)?.deferredBase64 === true;
}

const MEDIA_TYPE_PATTERN = /^(image|video|audio|model)\/[\w.+-]+$/;
const DEFAULT_MEDIA_TYPES: Record<string, string> = {
	image: "image/png",
	video: "video/mp4",
	audio: "audio/mpeg",
	"3d": "model/gltf-binary",
};

function outputType(value: unknown): GenerationOutputType | null {
	return value === "image" || value === "video" || value === "audio" || value === "3d" ? value : null;
}

/**
 * Only media blocks become outputs; text such as a revised prompt or a refusal
 * stays in the raw result. Covers fold into the media they depict.
 */
function projectOutputs(run: TaskRunRecord): GenerationTaskOutput[] {
	const blocks = generationOutput(run);
	const covers = generationCovers(blocks);
	const hidden = new Set(covers.values());
	const models = generationModels(blocks);
	const modelMimes = new Map<number, string | null>();
	if (models) {
		for (const index of models.assets) hidden.add(index);
		for (const { index, cover, alternates, format } of models.models) {
			if (cover !== undefined) covers.set(index, cover);
			for (const other of alternates) hidden.add(other);
			if (format) modelMimes.set(index, mimeTypeForPath(`model.${format}`));
		}
	}
	const coverUrl = (index: number) => {
		const cover = covers.get(index);
		return cover === undefined ? undefined : blockUrl(blocks[cover] ?? {});
	};

	return blocks.flatMap((block, index): GenerationTaskOutput[] => {
		const type = outputType(block.type);
		if (!type || hidden.has(index)) return [];
		const size = blockNaturalSize(block);
		const extension = type === "3d" ? declaredModelExtension(block) : undefined;
		return [
			{
				index,
				type,
				url: blockUrl(block) ?? null,
				previewUrl: blockPreviewUrl(block) ?? coverUrl(index) ?? null,
				title: blockTitle(block) ?? null,
				mimeType: modelMimes.get(index) ?? blockMimeType(block) ?? null,
				...(extension ? { modelExtension: extension } : {}),
				width: size.naturalWidth ?? null,
				height: size.naturalHeight ?? null,
				durationMs: blockDurationMs(block) ?? null,
				deferred: isDeferred(block),
			},
		];
	});
}

export function toGenerationTaskView(run: TaskRunRecord): GenerationTaskView {
	const data = taskData(run);
	const result = asRecord(run.result);
	const model = data?.model ?? result?.model;
	return {
		id: run.id,
		status: run.status,
		spaceId: run.spaceId,
		sessionId: run.sessionId,
		turnId: run.turnId,
		model: typeof model === "string" && model ? model : null,
		prompt: generationPrompt(run) ?? null,
		errorMessage: run.errorMessage,
		outputs: run.status === "completed" ? projectOutputs(run) : [],
		createdAt: run.createdAt,
		startedAt: run.startedAt,
		finishedAt: run.finishedAt,
		updatedAt: run.updatedAt,
	};
}

export function isActiveGenerationTask(task: Pick<GenerationTaskView, "status">) {
	return task.status === "pending" || task.status === "running";
}

/** Playable source of an output: its URL, or a data URL for inline payloads. */
export function generationOutputSource(result: unknown, outputIndex: number): string | null {
	const block = contentBlocks(asRecord(result)?.output)[outputIndex];
	if (!block) return null;
	const url = blockUrl(block);
	if (url) return url;
	const source = asRecord(block.source);
	const data = INLINE_KEYS.map((key) => source?.[key] ?? block[key]).find(
		(value): value is string => typeof value === "string" && value !== "",
	);
	if (!data) return null;
	const declared = blockMimeType(block);
	const extension = block.type === "3d" ? declaredModelExtension(block) : undefined;
	const mediaType = declared && MEDIA_TYPE_PATTERN.test(declared) ? declared
		: extension ? mimeTypeForPath(`model.${extension}`) ?? "application/octet-stream"
		: DEFAULT_MEDIA_TYPES[String(block.type)] ?? "application/octet-stream";
	return `data:${mediaType};base64,${data}`;
}
