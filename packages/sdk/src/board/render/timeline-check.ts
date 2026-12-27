import { BOARD_CAMERA_VIEWPORT, type BoardDocument, type BoardRect } from "@cohub/protocol";
import { type CompiledTrack, compileBoardAnimations, sampleBoardTrack } from "../model/animation.js";
import { boardDepthRootOf } from "../model/depth.js";
import { itemBounds, rectsIntersect } from "../model/geometry.js";
import { boardCameraShot, createBoardAnimationSampler, resolveBoardAnimationCamera } from "../model/sampling.js";
import type { BoardScene, BoardSceneItem } from "../model/scene.js";
import { boardContrastIssues } from "./contrast.js";
import { type BoardRenderDiagnostic, inspectBoardScene } from "./diagnostics.js";

export type BoardTimelineFinding = {
	code: BoardRenderDiagnostic["code"] | "text-cropped" | "jump" | "track-takeover" | "loop-seam" | "flash-rate";
	item: string;
	related?: string;
	start: number;
	end: number;
	detail: string;
};

export type BoardTimelineCheck = {
	from: number;
	to: number;
	frames: number;
	findings: BoardTimelineFinding[];
	omitted: number;
};

export type BoardTimelineCheckOptions = {
	from?: number;
	to?: number;
	items?: ReadonlySet<string>;
	limit?: number;
};

export const BOARD_TIMELINE_CHECK_FPS = 30;
export const BOARD_TIMELINE_CHECK_MAX_FRAMES = 18_000;

const FRAME = 1000 / BOARD_TIMELINE_CHECK_FPS;
const LAYOUT_EVERY = 8;
const REST_MS = 500;
const JUMP = 0.25;
const MAX_FLASHES = 3;
const PLACING = /^(position|size|scale|rotation|origin|attach|parent|props)(\.|$)/;

type Look = { bounds: BoardRect; opacity: number; parent: string | undefined; rotation: number };
type Seen = Map<string, { finding: Omit<BoardTimelineFinding, "start" | "end">; least: number }>;
type Takeover = { animation: string; track: CompiledTrack; from: CompiledTrack; before: unknown; after: unknown };

const seconds = (ms: number) => `${Number((ms / 1000).toFixed(2))}s`;
const readable = (scene: BoardScene, item: BoardSceneItem | undefined) =>
	Boolean(item && scene.opacity(item.id) >= 0.5 && (item.type !== "text" || item.props.reveal > 0));

function numbers(value: unknown): number[] | null {
	if (typeof value === "number") return [value];
	if (value && typeof value === "object" && "x" in value && "y" in value) return [Number(value.x), Number(value.y)];
	return null;
}

function gap(a: unknown, b: unknown): number {
	const left = numbers(a);
	const right = numbers(b);
	if (!left || !right) return 0;
	return Math.max(...[0, 1].map((axis) => Math.abs((left[axis] ?? left[0] ?? 0) - (right[axis] ?? right[0] ?? 0))));
}

function visibleGap(property: string, width: number): number | null {
	if (property === "position" || property.startsWith("position.")) return width * 0.01;
	if (property === "opacity" || property === "props.reveal" || property === "style.trim") return 0.15;
	if (property === "scale" || property.startsWith("scale.")) return 0.05;
	return property === "rotation" ? 3 : null;
}

function sharedArea(a: BoardRect, b: BoardRect): number {
	const width = Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x);
	const height = Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y);
	return Math.max(0, width) * Math.max(0, height);
}

const show = (value: unknown) => numbers(value)?.map((part) => Number(part.toFixed(2))).join(",") ?? String(value);

/** Reports what a viewer would notice as broken; sudden changes a keyframe asks for are taken as meant. */
export function checkBoardTimeline(document: BoardDocument, animation: string, options: BoardTimelineCheckOptions = {}): BoardTimelineCheck {
	const header = document.animations[animation];
	if (!header) throw new Error(`Animation ${animation} does not exist.`);
	const from = Math.max(0, options.from ?? 0);
	const to = Math.min(header.duration, options.to ?? header.duration);
	if (from > header.duration) throw new Error(`${animation} ends at ${seconds(header.duration)}, before the check starts.`);
	if (to < from) throw new Error("The end of the check must not be before its start.");
	const frames = Math.floor((to - from) / FRAME + 1e-6) + 1;
	if (frames - 1 > BOARD_TIMELINE_CHECK_MAX_FRAMES)
		throw new Error(`Checking ${seconds(to - from)} takes ${frames} frames, more than ${BOARD_TIMELINE_CHECK_MAX_FRAMES}; check a shorter part.`);

	const sampler = createBoardAnimationSampler(document, animation);
	const compiled = compileBoardAnimations(document);
	const tracksOf = new Map<string, Array<{ animation: string; track: CompiledTrack }>>();
	const takeovers: Takeover[] = [];
	for (const [id, entry] of compiled.animations) {
		const groups = new Map<string, CompiledTrack[]>();
		for (const track of entry.tracks) {
			tracksOf.set(track.target, [...(tracksOf.get(track.target) ?? []), { animation: id, track }]);
			if (track.composite !== "replace" || !document.items[track.target]) continue;
			const key = `${track.target}\n${track.property}`;
			groups.set(key, [...(groups.get(key) ?? []), track]);
		}
		for (const group of groups.values()) {
			group.sort((a, b) => a.start - b.start || (a.id < b.id ? -1 : 1));
			for (let index = 1; index < group.length; index += 1) {
				const [previous, track] = [group[index - 1] as CompiledTrack, group[index] as CompiledTrack];
				if (track.start <= previous.start || track.step || track.times.length < 2) continue;
				takeovers.push({ animation: id, track, from: previous, before: sampleBoardTrack(previous, track.start), after: sampleBoardTrack(track, track.start) });
			}
		}
	}

	const findings: BoardTimelineFinding[] = [];
	const open = new Map<string, { finding: BoardTimelineFinding; least: number }>();
	const add = (finding: BoardTimelineFinding) => {
		if (!options.items || options.items.has(finding.item) || (finding.related && options.items.has(finding.related))) findings.push(finding);
	};
	const lasting = (seen: Seen, group: string, time: number) => {
		for (const [key, entry] of open) {
			if (!key.startsWith(group) || seen.has(key)) continue;
			if (entry.finding.end - entry.finding.start >= entry.least) add(entry.finding);
			open.delete(key);
		}
		for (const [key, { finding, least }] of seen) {
			const current = open.get(key);
			if (current) current.finding.end = time;
			else open.set(key, { finding: { ...finding, start: time, end: time }, least });
		}
	};

	const declared = (scene: BoardScene, id: string, before: ReadonlyMap<string, number>, now: ReadonlyMap<string, number>): boolean => {
		for (let cursor: string | undefined = id, depth = 0; cursor && depth < 64; depth += 1) {
			for (const { animation: owner, track } of tracksOf.get(cursor) ?? []) {
				if (!PLACING.test(track.property)) continue;
				const start = before.get(owner);
				const end = now.get(owner);
				if (start === undefined && end === undefined) continue;
				if (start === undefined || end === undefined || end < start || end - start > FRAME * 4 + 1) return true;
				const keyframes = document.animations[owner]?.tracks[track.id]?.keyframes ?? [];
				if (track.step || keyframes.length === 1) {
					if (keyframes.some(({ at }) => at > start && at <= end)) return true;
					continue;
				}
				for (let index = 1; index < keyframes.length; index += 1) {
					const a = keyframes[index - 1]?.at ?? 0;
					const b = keyframes[index]?.at ?? 0;
					if (b <= start || a > end) continue;
					if (b - a <= end - start + 1) return true;
					if (keyframes[index]?.ease?.trim().startsWith("step") && gap(sampleBoardTrack(track, start), sampleBoardTrack(track, end)) > 0) return true;
				}
			}
			const item: BoardSceneItem | undefined = scene.get(cursor);
			cursor = item?.attach?.item ?? item?.parent;
		}
		return false;
	};

	const lookAt = (scene: BoardScene) =>
		new Map<string, Look>(scene.items.map((item) => [item.id, { bounds: itemBounds(item.frame), opacity: scene.opacity(item.id), parent: item.parent, rotation: item.frame.rotation }]));
	const shotAt = (time: number) => {
		const { scene, evaluation } = sampler.at(time);
		const viewport = evaluation.cameraViewport ?? BOARD_CAMERA_VIEWPORT;
		if (!Object.keys(evaluation.camera).length) return { rect: null, level: true, width: viewport.width, height: viewport.height };
		const camera = resolveBoardAnimationCamera(evaluation.camera, (id) => scene.get(id)?.frame, viewport, time, undefined, viewport);
		const rect = boardCameraShot(camera, viewport, viewport);
		return { rect, level: !camera.pitch && !camera.bearing, width: rect.width, height: rect.height };
	};
	const center = (rect: BoardRect) => ({ x: rect.x + rect.width / 2, y: rect.y + rect.height / 2 });
	const distance = (a: BoardRect, b: BoardRect) => Math.hypot(center(a).x - center(b).x, center(a).y - center(b).y);

	const swings = new Map<string, { extreme: number; rising: boolean; rises: number[] }>();
	const flashes = (id: string, opacity: number, time: number): number => {
		const swing = swings.get(id) ?? { extreme: opacity, rising: false, rises: [] };
		swings.set(id, swing);
		if (swing.rising ? opacity > swing.extreme : opacity < swing.extreme) swing.extreme = opacity;
		else if (Math.abs(opacity - swing.extreme) >= 0.2) {
			swing.rising = !swing.rising;
			swing.extreme = opacity;
			if (swing.rising) swing.rises.push(time);
		}
		while ((swing.rises[0] ?? time) <= time - 1000) swing.rises.shift();
		return swing.rises.length;
	};

	let last: { looks: Map<string, Look>; shot: ReturnType<typeof shotAt>; times: ReadonlyMap<string, number> } | null = null;
	let layoutLooks: Map<string, Look> | null = null;
	for (let frame = 0; frame < frames; frame += 1) {
		const time = Math.round((from + frame * FRAME) * 1000) / 1000;
		const { scene, evaluation } = sampler.at(time);
		const looks = lookAt(scene);
		const shot = shotAt(time);
		const cut = Boolean(last?.shot.rect && shot.rect && (distance(last.shot.rect, shot.rect) > shot.width * JUMP || Math.max(last.shot.width / shot.width, shot.width / last.shot.width) > 1.5));

		const jumping: Seen = new Map();
		const cropped: Seen = new Map();
		const flashing: Seen = new Map();
		for (const item of scene.items) {
			const look = looks.get(item.id) as Look;
			const before = last?.looks.get(item.id);
			if (last && before && !cut && look.opacity > 0.1 && before.opacity > 0.1) {
				const moved = distance(look.bounds, before.bounds);
				const parent = look.parent ? looks.get(look.parent) : undefined;
				const parentBefore = look.parent ? last.looks.get(look.parent) : undefined;
				const carried = parent && parentBefore && distance(parent.bounds, parentBefore.bounds) > shot.width * JUMP;
				if (moved > shot.width * JUMP && !carried && item.type !== "arrow" && !declared(scene, item.id, last.times, evaluation.times))
					jumping.set(`jump:${item.id}`, { finding: { code: "jump", item: item.id, detail: `moves ${Math.round(moved)} units in one frame` }, least: 0 });
			}

			if (item.type === "text" && shot.rect && last?.shot.rect && shot.level && before && readable(scene, item) && !boardDepthRootOf(scene, item.id)) {
				const slack = Math.min(look.bounds.height, look.bounds.width) * 0.1;
				const { rect } = shot;
				const sides = [
					look.bounds.x < rect.x - slack && "left",
					look.bounds.y < rect.y - slack && "top",
					look.bounds.x + look.bounds.width > rect.x + rect.width + slack && "right",
					look.bounds.y + look.bounds.height > rect.y + rect.height + slack && "bottom",
				].filter(Boolean);
				const drift = Math.hypot(
					(look.bounds.x - rect.x) / rect.width - (before.bounds.x - last.shot.rect.x) / last.shot.rect.width,
					(look.bounds.y - rect.y) / rect.height - (before.bounds.y - last.shot.rect.y) / last.shot.rect.height,
				);
				let within = rectsIntersect(look.bounds, rect);
				for (let parent = item.parent ? scene.get(item.parent) : undefined; within && parent; parent = parent.parent ? scene.get(parent.parent) : undefined)
					if (parent.type === "frame" && parent.props.clip && !rectsIntersect(itemBounds(parent.frame), rect)) within = false;
				if (sides.length && within && drift < 0.0007)
					cropped.set(`crop:${item.id}`, { finding: { code: "text-cropped", item: item.id, detail: `rests across the ${sides.join(" and ")} edge of the shot` }, least: REST_MS });
			}

			const area = shot.rect ? sharedArea(look.bounds, shot.rect) : look.bounds.width * look.bounds.height;
			if (area < shot.width * shot.height * 0.25) continue;
			const rate = item.type === "effect" && item.props.kind === "flash" ? (look.opacity * item.props.intensity > 0.1 ? 1000 / item.props.life : 0) : flashes(item.id, look.opacity, time);
			if (rate > MAX_FLASHES)
				flashing.set(`flash:${item.id}`, { finding: { code: "flash-rate", item: item.id, detail: `flashes more than ${MAX_FLASHES} times a second over a large area` }, least: 0 });
		}
		lasting(jumping, "jump:", time);
		lasting(cropped, "crop:", time);
		lasting(flashing, "flash:", time);

		for (const { animation: owner, track, from: previous, before, after } of last && !cut ? takeovers : []) {
			const start = last?.times.get(owner);
			const now = evaluation.times.get(owner);
			if (start === undefined || now === undefined || track.start <= start || track.start > now) continue;
			const least = visibleGap(track.property, shot.width);
			if (least === null || gap(before, after) <= least) continue;
			const seen = Math.min(looks.get(track.target)?.opacity ?? 0, last?.looks.get(track.target)?.opacity ?? 0);
			const shown = track.property === "opacity" ? Math.max(looks.get(track.target)?.opacity ?? 0, last?.looks.get(track.target)?.opacity ?? 0) : seen;
			if (shown <= 0.1) continue;
			add({ code: "track-takeover", item: track.target, start: time, end: time, detail: `${track.property} snaps from ${show(before)} (${previous.id}) to ${show(after)} (${track.id})` });
		}

		if (frame % LAYOUT_EVERY === 0) {
			const still = (id: string) => {
				const a = layoutLooks?.get(id);
				const b = looks.get(id);
				return Boolean(a && b && distance(a.bounds, b.bounds) < 1);
			};
			const layout: Seen = new Map();
			for (const { code, item, related, characters } of inspectBoardScene(scene, 100, options.items)) {
				if (code === "text-overlap" || code === "text-clipped") {
					if (!readable(scene, scene.get(item)) || !still(item)) continue;
					if (code === "text-overlap" && (!readable(scene, scene.get(related as string)) || !still(related as string))) continue;
				} else if (!readable(scene, scene.get(item))) continue;
				const detail = { "text-overlap": `overlaps ${related}`, "text-clipped": `is cut off by ${related}`, "glyph-unavailable": `no glyph for ${characters}`, "effect-follow-unused": "follow applies to trails only", "autoplay-unused": "autoplay has nothing to play", "attach-node-unknown": `${related} has no such node`, "contrast-low": "" }[code];
				const least = code === "text-overlap" || code === "text-clipped" ? REST_MS / 2 : 0;
				layout.set(`layout:${code}:${item}:${related ?? ""}`, { finding: { code, item, ...(related ? { related } : {}), detail }, least });
			}
			for (const { item, scheme, ratio } of boardContrastIssues(scene, document.board, options.items))
				layout.set(`layout:contrast:${item}:${scheme}`, { finding: { code: "contrast-low", item, detail: `${ratio}:1 against what is behind it in the ${scheme} theme` }, least: 0 });
			lasting(layout, "layout:", time);
			layoutLooks = looks;
		}
		last = { looks, shot, times: evaluation.times };
	}
	lasting(new Map(), "", to);

	if ((header.loop || header.play === "always") && from === 0 && to === header.duration) {
		// Animations looping on their own clock do not restart with this one.
		const animations = Object.fromEntries(Object.entries(document.animations).map(([id, entry]) => [id, id !== animation && entry.play === "always" ? { ...entry, play: "manual" as const } : entry]));
		const alone = createBoardAnimationSampler({ ...document, animations }, animation);
		const first = lookAt(alone.at(0).scene);
		const firstShot = shotAt(0);
		const end = lookAt(alone.at(header.duration).scene);
		const endShot = shotAt(header.duration);
		const seam = (id: string): string | null => {
			const a = end.get(id);
			const b = first.get(id);
			if (!a || !b || Math.max(a.opacity, b.opacity) <= 0.1) return null;
			if (Math.abs(a.opacity - b.opacity) > 0.3) return `opacity ${show(a.opacity)} at the end, ${show(b.opacity)} at the start`;
			if (Math.min(a.opacity, b.opacity) <= 0.1) return null;
			if ((endShot.rect && !rectsIntersect(a.bounds, endShot.rect)) || (firstShot.rect && !rectsIntersect(b.bounds, firstShot.rect))) return null;
			if (distance(a.bounds, b.bounds) > firstShot.width * 0.01) return `ends ${Math.round(distance(a.bounds, b.bounds))} units from where it starts`;
			const turn = Math.abs(a.rotation - b.rotation) % 360;
			return Math.min(turn, 360 - turn) > 3 ? `ends ${Math.round(Math.min(turn, 360 - turn))}° from where it starts` : null;
		};
		for (const [id, look] of first) {
			const detail = seam(id);
			if (detail && !(look.parent && seam(look.parent))) add({ code: "loop-seam", item: id, start: header.duration, end: header.duration, detail });
		}
	}

	findings.sort((a, b) => a.start - b.start || (a.item < b.item ? -1 : a.item > b.item ? 1 : 0));
	const limit = options.limit ?? 64;
	return { from, to, frames, findings: findings.slice(0, limit), omitted: Math.max(0, findings.length - limit) };
}
