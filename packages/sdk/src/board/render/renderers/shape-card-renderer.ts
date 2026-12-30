import { Container, Graphics, GraphicsPath, Matrix, Text } from "pixi.js";
import type { BoardShapeItem } from "@cohub/protocol";
import type { SceneItem } from "../../model/scene.js";
import { layoutShapeLabel, SHAPE_LABEL_PADDING, shapeLabelBox } from "../../model/text-metrics.js";
import { DEFAULT_ROUNDED_RADIUS, dashPattern, shapeOutlinePoints, tracePolyline, trimPolyline } from "../stroke.js";
import { itemAlpha, itemColor } from "../palette.js";
import { boardTextStyle, cssBaselineShift } from "../text-measurement.js";
import { syncTextResolution } from "../text-resolution.js";
import { positionShell } from "./base-card-renderer.js";
import type { BoardCardRenderer, BoardRenderContext } from "./board-renderer-registry.js";

type ShapeParts = {
	root: Container;
	shape: Graphics;
	label: Text | null;
	visualSig: string;
	textSig: string;
};

const partsByContainer = new WeakMap<Container, ShapeParts>();
const pathCache = new Map<string, { path: GraphicsPath; bounds: { x: number; y: number; width: number; height: number } } | null>();

function parsedPath(d: string) {
	if (pathCache.has(d)) return pathCache.get(d) ?? null;
	let entry: { path: GraphicsPath; bounds: { x: number; y: number; width: number; height: number } } | null = null;
	try {
		const path = new GraphicsPath(d);
		const probe = new Graphics().path(path).fill(0);
		const bounds = probe.getLocalBounds();
		probe.destroy();
		entry = { path, bounds: { x: bounds.x, y: bounds.y, width: Math.max(1e-6, bounds.width), height: Math.max(1e-6, bounds.height) } };
	} catch {
		entry = null;
	}
	if (pathCache.size > 256) pathCache.clear();
	pathCache.set(d, entry);
	return entry;
}

export function traceShapeOutline(graphics: Graphics, props: BoardShapeItem["props"], width: number, height: number, radius?: number) {
	switch (props.geometry) {
		case "ellipse":
			graphics.ellipse(width / 2, height / 2, width / 2, height / 2);
			return;
		case "diamond":
			graphics.moveTo(width / 2, 0).lineTo(width, height / 2).lineTo(width / 2, height).lineTo(0, height / 2).closePath();
			return;
		case "triangle":
			graphics.moveTo(width / 2, 0).lineTo(width, height).lineTo(0, height).closePath();
			return;
		case "rounded":
			graphics.roundRect(0, 0, width, height, radius ?? DEFAULT_ROUNDED_RADIUS);
			return;
		case "path": {
			const parsed = props.path ? parsedPath(props.path) : null;
			if (!parsed) {
				graphics.rect(0, 0, width, height);
				return;
			}
			const sx = width / parsed.bounds.width;
			const sy = height / parsed.bounds.height;
			graphics.path(parsed.path.clone(true).transform(new Matrix(sx, 0, 0, sy, -parsed.bounds.x * sx, -parsed.bounds.y * sy)));
			return;
		}
		default:
			if (radius) graphics.roundRect(0, 0, width, height, radius);
			else graphics.rect(0, 0, width, height);
	}
}

function shapePaint({ style }: BoardShapeItem, context: BoardRenderContext) {
	const stroke = itemColor(context, style.stroke ?? style.fill, "brand");
	const fill = itemColor(context, style.fill ?? style.stroke, "brand", "fill");
	const fillOpacity = (style.fillOpacity ?? (style.fill ? 1 : 0)) * itemAlpha(context, style.fill ?? style.stroke);
	const strokeAlpha = itemAlpha(context, style.stroke ?? style.fill);
	const strokeWidth = style.strokeWidth ?? 1.75;
	return { stroke, fill, fillOpacity, strokeAlpha, strokeWidth };
}

function drawShape(graphics: Graphics, { props, style, size }: BoardShapeItem, paint: ReturnType<typeof shapePaint>, strokeScale = 1) {
	const { width, height } = size;
	const { fill, fillOpacity, stroke, strokeAlpha, strokeWidth } = paint;
	if (fillOpacity > 0) {
		traceShapeOutline(graphics, props, width, height, style.radius);
		graphics.fill({ color: fill, alpha: fillOpacity });
	}
	if (strokeWidth <= 0 || style.trim === 0) return;
	const pattern = dashPattern(style.dash, strokeWidth);
	const partial = style.trim !== undefined && style.trim < 1;
	if ((pattern || partial) && props.geometry !== "path") {
		const radius = style.radius ?? (props.geometry === "rounded" ? DEFAULT_ROUNDED_RADIUS : 0);
		const points = trimPolyline(shapeOutlinePoints(props.geometry, width, height, radius), style.trim);
		if (!tracePolyline(graphics, points, pattern)) return;
	} else if (fillOpacity <= 0) {
		// Pixi reuses an immediately preceding fill path for its stroke.
		traceShapeOutline(graphics, props, width, height, style.radius);
	}
	graphics.stroke({
		color: stroke,
		width: strokeWidth * strokeScale,
		alpha: 0.85 * strokeAlpha,
		cap: partial || pattern ? "round" : "butt",
		join: "round",
	});
}

function sync(container: Container, item: SceneItem<BoardShapeItem>, context: BoardRenderContext) {
	const parts = partsByContainer.get(container);
	if (!parts) return;
	positionShell(parts.root, item);
	const { frame, size, props, style } = item;
	const { width, height } = size;
	parts.shape.scale.set(frame.width / width, frame.height / height);
	const paint = shapePaint(item, context);
	const { fill, fillOpacity, stroke, strokeAlpha, strokeWidth } = paint;
	const visualSig = [width, height, props.geometry, props.path, fill, fillOpacity, stroke, strokeAlpha, strokeWidth, style.dash, style.radius, style.trim].join("|");
	if (visualSig !== parts.visualSig) {
		parts.visualSig = visualSig;
		drawShape(parts.shape.clear(), item, paint);
	}

	if (!props.text || context.editingId === item.id) {
		if (parts.label) parts.label.visible = false;
		return;
	}
	parts.label ??= parts.root.addChild(new Text({ text: "", resolution: context.textResolution, roundPixels: true }));
	parts.label.visible = true;
	parts.label.alpha = itemAlpha(context, style.stroke);
	const label = itemColor(context, style.stroke, "neutral", "label");
	const box = shapeLabelBox(frame, size);
	const layout = layoutShapeLabel(props, box.width);
	const text = layout.lines.join("\n");
	const textSig = [text, label, props.fontSize, props.align, context.themeKey].join("|");
	if (textSig !== parts.textSig) {
		parts.textSig = textSig;
		parts.label.text = text;
		Object.assign(parts.label.style, {
			...boardTextStyle({ font: "sans", fontSize: props.fontSize, fontWeight: 500 }),
			fill: label,
			lineHeight: layout.lineHeight,
			align: props.align,
		});
	}
	parts.label.scale.set(box.scale);
	syncTextResolution(parts.label, context.textResolution * box.scale);
	const anchor = props.align === "left" ? 0 : props.align === "right" ? 1 : 0.5;
	parts.label.anchor.set(anchor, 0.5);
	parts.label.position.set(
		(SHAPE_LABEL_PADDING + Math.max(0, box.width - SHAPE_LABEL_PADDING * 2) * anchor) * box.scale,
		frame.height / 2 + cssBaselineShift(parts.label.style) * box.scale,
	);
}

export const shapeCardRenderer: BoardCardRenderer = {
	id: "shape-card",
	canRender: (item) => item.type === "shape",
	create: (item, context) => {
		const root = new Container();
		const shape = new Graphics();
		root.addChild(shape);
		partsByContainer.set(root, { root, shape, label: null, visualSig: "", textSig: "" });
		if (item.type === "shape") sync(root, item as SceneItem<BoardShapeItem>, context);
		return root;
	},
	update: (container, item, context) => {
		if (item.type === "shape") sync(container, item as SceneItem<BoardShapeItem>, context);
	},
	resolution: (container, _item, context) => {
		const parts = partsByContainer.get(container);
		if (parts?.label?.visible) syncTextResolution(parts.label, context.textResolution * parts.label.scale.x);
	},
	renderFar: (graphics, item, context) => {
		if (item.type !== "shape") return;
		const matrix = context.scene.layout.matrix(item.id);
		graphics.setTransform(...matrix);
		const scale = Math.sqrt(Math.abs(matrix[0] * matrix[3] - matrix[1] * matrix[2]));
		drawShape(graphics, item, shapePaint(item, context), scale);
		graphics.resetTransform();
	},
	destroy: (container) => {
		partsByContainer.get(container)?.root.destroy({ children: true });
		partsByContainer.delete(container);
	},
};
