import type { Texture, TextureSource } from "pixi.js";
import type { BoardSceneItem } from "../model/index.js";

const BOARD_HARD_PIXELS = 2;
const BOARD_SOFT_PIXELS = 1.75;

const PICTURE_TYPES = new Set(["image", "task", "video"]);

function boardPictureMagnification(item: BoardSceneItem, texture: Texture, scale: number): number {
	if (!PICTURE_TYPES.has(item.type) || !texture.width || !texture.height) return 0;
	const crop = item.type === "image" ? item.props.crop : undefined;
	return scale * Math.min(item.frame.width / (texture.width * (crop?.w || 1)), item.frame.height / (texture.height * (crop?.h || 1)));
}

function boardTextureScaleMode(magnification: number, current?: string): "linear" | "nearest" {
	if (magnification >= BOARD_HARD_PIXELS) return "nearest";
	if (magnification < BOARD_SOFT_PIXELS) return "linear";
	return current === "nearest" ? "nearest" : "linear";
}

export type BoardPicture = { texture: Texture; full: boolean };

const demands = new WeakMap<TextureSource, Map<object, number>>();

function apply(source: TextureSource) {
	if (source.destroyed) return;
	let magnification = 0;
	for (const value of demands.get(source)?.values() ?? []) magnification = Math.max(magnification, value);
	const { style } = source;
	const mode = boardTextureScaleMode(magnification, style.magFilter);
	if (style.magFilter === mode) return;
	style.magFilter = mode;
	style.update();
}

export function createBoardTextureSampling() {
	const owner = {};
	let held = new Map<TextureSource, number>();

	function sync(items: Iterable<BoardSceneItem>, pictureOf: (item: BoardSceneItem) => BoardPicture | null, scale: number) {
		const next = new Map<TextureSource, number>();
		for (const item of items) {
			const picture = pictureOf(item);
			if (!picture || picture.texture.destroyed) continue;
			const { source } = picture.texture;
			const magnification = picture.full ? boardPictureMagnification(item, picture.texture, scale) : 0;
			next.set(source, Math.max(next.get(source) ?? 0, magnification));
		}
		for (const source of held.keys()) {
			if (next.has(source)) continue;
			demands.get(source)?.delete(owner);
			apply(source);
		}
		for (const [source, magnification] of next) {
			if (held.get(source) === magnification) continue;
			const asked = demands.get(source) ?? new Map<object, number>();
			demands.set(source, asked);
			asked.set(owner, magnification);
			apply(source);
		}
		held = next;
	}

	function destroy() {
		sync([], () => null, 0);
	}

	return { sync, destroy };
}
