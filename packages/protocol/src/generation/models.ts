import { type ModelFormat, modelFormatForPath } from "../fs/mime.js";
import { blockMeta, blockMimeType, blockUrl } from "./blocks.js";

const VIEWABLE: readonly ModelFormat[] = ["glb", "gltf", "stl"];

const COVER_ROLES = new Set(["thumbnail", "cover", "poster", "preview"]);

export type GenerationModel = {
	/** The block to view, or the first one when no format is viewable. */
	index: number;
	format: ModelFormat | null;
	alternates: number[];
	cover?: number;
};

export type GenerationModels = {
	models: GenerationModel[];
	assets: Set<number>;
};

export function declaredModelExtension(block: Record<string, unknown>): string | undefined {
	const value = blockMeta(block)?.format;
	return typeof value === "string" && /^(glb|gltf|stl|fbx|obj|usdz|3mf)$/i.test(value) ? value.toLowerCase() : undefined;
}

function modelFormat(block: Record<string, unknown>, path: string): ModelFormat | null {
	const declared = blockMeta(block)?.format;
	const format = modelFormatForPath(path, blockMimeType(block));
	if (format) return format;
	if (typeof declared === "string" && declared) return modelFormatForPath(`model.${declared}`);
	if (blockMimeType(block)?.startsWith("model/") || /\.[a-z0-9]+$/i.test(path)) return null;
	return "glb";
}

function providerTask(block: Record<string, unknown>) {
	const id = blockMeta(block)?.task_id;
	return typeof id === "string" && id ? id : "";
}

function isCover(block: Record<string, unknown>) {
	const meta = blockMeta(block);
	const role = typeof meta?.role === "string" ? meta.role : "";
	const field = typeof meta?.field === "string" ? meta.field : "";
	return COVER_ROLES.has(role) || /thumbnail/i.test(field);
}

export function generationModels(blocks: readonly Record<string, unknown>[]): GenerationModels | null {
	if (!blocks.some((block) => block.type === "3d")) return null;
	const groups = new Map<string, GenerationModel>();
	const first = new Map<string, GenerationModel>();
	const extensions = new Map<string, Set<string>>();
	const rank = (format: ModelFormat | null) => format ? VIEWABLE.indexOf(format) : VIEWABLE.length;
	blocks.forEach((block, index) => {
		if (block.type !== "3d") return;
		const src = blockUrl(block);
		const url = src ? new URL(src) : null;
		const path = url?.pathname ?? "";
		const task = providerTask(block);
		const format = modelFormat(block, path);
		const ext = /\.[a-z0-9]+$/i.exec(path)?.[0];
		let key = `block:${index}`;
		if (url && ext) {
			const stem = `${task}:${url.origin}${path.slice(0, -ext.length)}`;
			const seen = extensions.get(stem) ?? new Set<string>();
			if (!seen.has(ext.toLowerCase())) key = stem;
			extensions.set(stem, seen.add(ext.toLowerCase()));
		}
		const group = groups.get(key);
		if (!group) {
			const model = { index, format, alternates: [] };
			groups.set(key, model);
			if (!first.has(task)) first.set(task, model);
		} else if (rank(format) < rank(group.format)) {
			group.alternates.push(group.index);
			group.alternates.sort((a, b) => a - b);
			group.index = index;
			group.format = format;
		} else {
			group.alternates.push(index);
		}
	});

	const assets = new Set<number>();
	blocks.forEach((block, index) => {
		if (block.type !== "image") return;
		const task = providerTask(block);
		const model = first.get(task);
		if (!model || !blockUrl(block)) return;
		if (model.cover === undefined && isCover(block) && (task || groups.size === 1)) {
			model.cover = index;
			assets.add(index);
		} else if (task && /^texture_urls\[/.test(String(blockMeta(block)?.field))) {
			assets.add(index);
		}
	});
	return { models: [...groups.values()], assets };
}
