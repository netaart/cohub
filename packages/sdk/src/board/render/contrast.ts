import type { BoardSettings } from "@cohub/protocol";
import { boardDepthRootOf } from "../model/depth.js";
import { itemBounds, type Rect, rectsIntersect } from "../model/geometry.js";
import type { BoardScene, BoardSceneItem } from "../model/scene.js";
import { resolveBoardBackdrop } from "./backdrop.js";
import { itemAlpha, itemColor } from "./palette.js";
import { type BoardRenderTheme, boardRenderTheme } from "./theme.js";

export type BoardContrastIssue = { item: string; scheme: "dark" | "light"; ratio: number };

const MIN_RATIO = 3;
const FAINT = 0.12;

const themes: Partial<Record<"dark" | "light", BoardRenderTheme>> = {};
const themeOf = (scheme: "dark" | "light") => {
	themes[scheme] ??= boardRenderTheme(scheme);
	return themes[scheme];
};

function luminance(color: number): number {
	const channel = (shift: number) => {
		const value = ((color >> shift) & 0xff) / 255;
		return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
	};
	return 0.2126 * channel(16) + 0.7152 * channel(8) + 0.0722 * channel(0);
}

function over(top: number, alpha: number, bottom: number): number {
	const mix = (shift: number) => Math.round(((top >> shift) & 0xff) * alpha + ((bottom >> shift) & 0xff) * (1 - alpha)) << shift;
	return mix(16) | mix(8) | mix(0);
}

function contrast(a: number, b: number): number {
	const [light, dark] = [luminance(a), luminance(b)].sort((x, y) => y - x) as [number, number];
	return (light + 0.05) / (dark + 0.05);
}

const contains = (outer: Rect, inner: Rect) =>
	outer.x <= inner.x && outer.y <= inner.y && outer.x + outer.width >= inner.x + inner.width && outer.y + outer.height >= inner.y + inner.height;

function colorBehind(scene: BoardScene, layers: readonly BoardSceneItem[], text: BoardSceneItem, backdrop: number, theme: BoardRenderTheme): number | null {
	const box = itemBounds(text.frame);
	let color = backdrop;
	const above = scene.indexOf(text.id);
	for (const item of layers) {
		if (scene.indexOf(item.id) > above) break;
		const opacity = scene.opacity(item.id);
		if (!rectsIntersect(itemBounds(item.frame), box)) continue;
		if (item.type !== "shape" && item.type !== "frame") return null;
		if (item.script || item.style.filter || (item.style.blend && item.style.blend !== "normal")) return null;
		if (item.type === "frame" && !item.style.fill) continue;
		const paint = item.style.fill ?? item.style.stroke;
		const alpha = (item.style.fillOpacity ?? (item.style.fill ? 1 : 0)) * itemAlpha(theme, paint) * opacity;
		if (alpha < FAINT) continue;
		const plain = item.type === "frame" || item.props.geometry === "rectangle" || item.props.geometry === "rounded";
		if (!plain || item.frame.rotation || !contains(itemBounds(item.frame), box)) return null;
		color = over(itemColor(theme, paint, item.type === "frame" ? "neutral" : "brand", "fill"), alpha, color);
	}
	return color;
}

export function boardContrastIssues(scene: BoardScene, board: BoardSettings, ids?: ReadonlySet<string>): BoardContrastIssue[] {
	if (board.background.image || Object.keys(board.scripts ?? {}).length) return [];
	const issues: BoardContrastIssue[] = [];
	const layers = scene.items.filter((item) => item.type !== "text" && item.type !== "arrow" && scene.opacity(item.id) >= FAINT);
	for (const item of scene.items) {
		if (item.type !== "text" || (ids && !ids.has(item.id)) || !item.props.text.trim()) continue;
		if (scene.opacity(item.id) < 0.9 || item.props.reveal <= 0 || boardDepthRootOf(scene, item.id)) continue;
		if (item.style.filter || (item.style.blend && item.style.blend !== "normal")) continue;
		for (const scheme of ["dark", "light"] as const) {
			const theme = themeOf(scheme);
			const behind = colorBehind(scene, layers, item, resolveBoardBackdrop(board, theme, "export").color, theme);
			if (behind === null) break;
			const ink = over(itemColor(theme, item.style.fill, "neutral"), itemAlpha(theme, item.style.fill), behind);
			const ratio = Math.round(contrast(ink, behind) * 10) / 10;
			if (ratio < MIN_RATIO) issues.push({ item: item.id, scheme, ratio });
		}
	}
	return issues;
}
