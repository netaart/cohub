import { type Graphics, Matrix, type Texture } from "pixi.js";
import { type WorldPoint, worldPoint } from "../model/geometry.js";
import { drawBoardShadow } from "./shadow.js";
import { roundRectPoints } from "./stroke.js";
import type { BoardRenderStyle, BoardShadowStyle } from "./style.js";

export const PIXEL_STEP = 2;

const SHADOW_LAYERS = 5;

export type CardRect = { x: number; y: number; width: number; height: number };

export function traceCardOutline(
	graphics: Graphics,
	rect: CardRect,
	style: Pick<BoardRenderStyle, "corner" | "radius">,
	grow = 0,
): Graphics {
	const x = rect.x - grow;
	const y = rect.y - grow;
	const width = Math.max(0, rect.width + grow * 2);
	const height = Math.max(0, rect.height + grow * 2);
	if (style.corner === "pixel") return tracePixelRect(graphics, x, y, width, height, PIXEL_STEP);
	const radius = Math.min(Math.max(0, style.radius + grow), width / 2, height / 2);
	return radius > 0 ? graphics.roundRect(x, y, width, height, radius) : graphics.rect(x, y, width, height);
}

export type CardCrop = { x: number; y: number; w: number; h: number };

export const SQUARE_PICTURE = { corner: "round", radius: 0 } as const;

/** Only edges that would sample past the picture (canvas pattern wrap, crop) map half a texel inside. */
export function fillCardPicture(
	graphics: Graphics,
	texture: Texture,
	picture: CardRect,
	style: Pick<BoardRenderStyle, "corner" | "radius">,
	crop?: CardCrop | null,
	renderer: "gpu" | "canvas" = "gpu",
): Graphics {
	// Pixi switches clamped sources to repeat for fills; mirroring keeps sprites sharing this source from wrapping.
	const sampling = texture.source.style;
	if (sampling.addressMode !== "mirror-repeat") {
		sampling.addressMode = "mirror-repeat";
		sampling.update();
	}
	const { x = 0, y = 0, w = 1, h = 1 } = crop ?? {};
	const wraps = renderer === "canvas";
	const insetX = Math.min(0.5 / texture.source.pixelWidth, w / 4);
	const insetY = Math.min(0.5 / texture.source.pixelHeight, h / 4);
	const left = wraps || x > 0 ? insetX : 0;
	const right = wraps || x + w < 1 ? insetX : 0;
	const top = wraps || y > 0 ? insetY : 0;
	const bottom = wraps || y + h < 1 ? insetY : 0;
	const sw = w - left - right;
	const sh = h - top - bottom;
	const matrix = new Matrix(1 / sw, 0, 0, 1 / sh, -(x + left) / sw, -(y + top) / sh);
	return traceCardOutline(graphics, picture, style).fill({ texture, textureSpace: "local", matrix });
}

export function tracePixelRect(
	graphics: Graphics,
	x: number,
	y: number,
	width: number,
	height: number,
	step: number,
): Graphics {
	const s = Math.min(step, width / 4, height / 4);
	if (s <= 0) return graphics.rect(x, y, width, height);
	return graphics.poly(pixelRectPoints(x, y, width, height, s).flatMap((point) => [point.x, point.y]), true);
}

function pixelRectPoints(x: number, y: number, width: number, height: number, s: number): WorldPoint[] {
	const r = x + width;
	const b = y + height;
	const p = worldPoint;
	return [
		p(x, y + s * 2), p(x + s, y + s * 2), p(x + s, y + s), p(x + s * 2, y + s), p(x + s * 2, y),
		p(r - s * 2, y), p(r - s * 2, y + s), p(r - s, y + s), p(r - s, y + s * 2), p(r, y + s * 2),
		p(r, b - s * 2), p(r - s, b - s * 2), p(r - s, b - s), p(r - s * 2, b - s), p(r - s * 2, b),
		p(x + s * 2, b), p(x + s * 2, b - s), p(x + s, b - s), p(x + s, b - s * 2), p(x, b - s * 2),
	];
}

export function cardOutlinePoints(
	rect: CardRect,
	style: Pick<BoardRenderStyle, "corner" | "radius">,
	grow = 0,
): WorldPoint[] {
	const x = rect.x - grow;
	const y = rect.y - grow;
	const width = Math.max(0, rect.width + grow * 2);
	const height = Math.max(0, rect.height + grow * 2);
	if (style.corner === "pixel") {
		const s = Math.min(PIXEL_STEP, width / 4, height / 4);
		const points = pixelRectPoints(x, y, width, height, Math.max(0, s));
		return [...points, points[0] as WorldPoint];
	}
	const radius = Math.min(Math.max(0, style.radius + grow), width / 2, height / 2);
	return roundRectPoints(width, height, radius).map((point) => worldPoint(point.x + x, point.y + y));
}

export function drawCardShadow(
	graphics: Graphics,
	rect: CardRect,
	style: Pick<BoardRenderStyle, "corner" | "radius">,
	shadow: BoardShadowStyle | null,
) {
	if (!shadow || shadow.alpha <= 0 || shadow.blur <= 0) return;
	const radius = style.corner === "pixel" ? 0 : Math.min(style.radius, rect.width / 2, rect.height / 2);
	if (drawBoardShadow(graphics, rect, { blur: shadow.blur, radius, y: shadow.y }, shadow)) return;
	const offset = { ...rect, y: rect.y + shadow.y };
	const reach = (index: number) => (1 - index / SHADOW_LAYERS) ** 2;
	for (let index = SHADOW_LAYERS; index >= 1; index -= 1) {
		const alpha = shadow.alpha * (reach(index - 1) - reach(index));
		traceCardOutline(graphics, offset, style, (shadow.blur * index) / SHADOW_LAYERS).fill({ color: shadow.color, alpha });
		// Cut out covered pixels to avoid overdraw beneath every card.
		traceCardOutline(graphics, rect, style).cut();
	}
}

export type CardSurface = {
	fill: number;
	fillAlpha?: number;
	border?: number | null;
	borderAlpha?: number;
	elevation?: CardElevation;
};

export type CardElevation = 0 | 1 | 2;

export function cardShadow(style: BoardRenderStyle, elevation: CardElevation): BoardShadowStyle | null {
	const shadow = style.shadow;
	if (!shadow || elevation === 0) return null;
	if (elevation === 1) return shadow;
	return { ...shadow, alpha: Math.min(1, shadow.alpha * 1.6), blur: shadow.blur * 1.6, y: shadow.y * 2 + 4 };
}

export function drawCardSurface(
	graphics: Graphics,
	rect: CardRect,
	style: BoardRenderStyle,
	surface: CardSurface,
): Graphics {
	drawCardShadow(graphics, rect, style, cardShadow(style, surface.elevation ?? 0));
	traceCardOutline(graphics, rect, style).fill({ color: surface.fill, alpha: surface.fillAlpha ?? 1 });
	if (surface.border != null) {
		traceCardOutline(graphics, rect, style).stroke({
			color: surface.border,
			width: 1,
			alpha: surface.borderAlpha ?? 1,
			alignment: 1,
		});
	}
	return graphics;
}

export function containRect(width: number, height: number, imageWidth: number, imageHeight: number): CardRect {
	if (width <= 0 || height <= 0 || imageWidth <= 0 || imageHeight <= 0) return { x: 0, y: 0, width: 0, height: 0 };
	const scale = Math.min(width / imageWidth, height / imageHeight);
	return {
		x: (width - imageWidth * scale) / 2,
		y: (height - imageHeight * scale) / 2,
		width: imageWidth * scale,
		height: imageHeight * scale,
	};
}

export const BARE_PLACEHOLDER_ALPHA = 0.6;

export function drawBarePlaceholder(graphics: Graphics, width: number, height: number, palette: { hover: number; muted: number }, failed: boolean) {
	graphics.rect(0, 0, width, height).fill({ color: palette.hover, alpha: BARE_PLACEHOLDER_ALPHA });
	if (failed) drawFailedMark(graphics, width / 2, height / 2, palette.muted);
}

export function drawFailedMark(graphics: Graphics, cx: number, cy: number, color: number) {
	graphics
		.moveTo(cx - 10, cy - 10)
		.lineTo(cx + 10, cy + 10)
		.moveTo(cx + 10, cy - 10)
		.lineTo(cx - 10, cy + 10)
		.stroke({ color, width: 1.5, alpha: 0.8 });
}

const FREE_FORM_TYPES = new Set(["text", "shape", "draw", "arrow", "frame", "effect", "custom"]);

export function cardElevation(context: { liftedIds: ReadonlySet<string> }, id: string): CardElevation {
	return context.liftedIds.has(id) ? 2 : 1;
}

export function isBoardCard(item: { type: string }): boolean {
	return !FREE_FORM_TYPES.has(item.type);
}
