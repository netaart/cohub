import {
	blockMimeType,
	blockPreviewUrl,
	blockUrl,
	declaredModelExtension,
	generationModels,
} from "@cohub/protocol";
import { type ModelFormat, mimeTypeForPath } from "@cohub/protocol/fs";
import { generationOutputSource } from "@neta-art/cohub/generation-task";
import { modelFilename } from "#lib/media-download.ts";

export type ModelFile = {
	label: string;
	name: string;
	url: string;
	mimeType?: string;
};

export type GenerationModelCard = {
	file: ModelFile;
	format: ModelFormat | null;
	poster: string | null;
	formats: ModelFile[];
};

export type GenerationModelCards = {
	cards: Map<number, GenerationModelCard>;
	indices: number[];
	initial: number | null;
};

function modelFile(
	block: Record<string, unknown> | undefined,
	format?: ModelFormat | null,
): ModelFile | null {
	if (!block) return null;
	const url = generationOutputSource({ output: [block] }, 0);
	if (!url) return null;
	const mimeType =
		(format && mimeTypeForPath(`model.${format}`)) || blockMimeType(block);
	const name = modelFilename(url, mimeType, declaredModelExtension(block));
	return {
		label: name.slice(name.lastIndexOf(".") + 1).toUpperCase(),
		name,
		url,
		mimeType,
	};
}

export function generationModelCards(
	blocks: Record<string, unknown>[],
): GenerationModelCards {
	const cards = new Map<number, GenerationModelCard>();
	const folded = new Set<number>();
	let initial: number | null = null;
	for (const model of generationModels(blocks)?.models ?? []) {
		const block = blocks[model.index];
		const file = modelFile(block, model.format);
		if (!file || !block) continue;
		const formats = [
			file,
			...model.alternates.flatMap((index) => modelFile(blocks[index]) ?? []),
		];
		const cover =
			model.cover === undefined ? null : blockUrl(blocks[model.cover] ?? {});
		cards.set(model.index, {
			file,
			format: model.format,
			poster: blockPreviewUrl(block) ?? cover ?? null,
			formats,
		});
		for (const index of model.alternates) folded.add(index);
		if (model.cover !== undefined) folded.add(model.cover);
		if (initial === null && model.format) initial = model.index;
	}
	const indices = blocks.flatMap((_, index) =>
		folded.has(index) ? [] : [index],
	);
	return { cards, indices, initial };
}
