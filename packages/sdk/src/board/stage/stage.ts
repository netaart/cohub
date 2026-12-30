import type { BoardPlaybackSnapshot } from "@cohub/protocol";
import type {
	BoardMediaCue,
	BoardScriptInputLog,
	BoardScriptPreload,
	BoardScriptOutput,
	BoardScriptPeer,
	BoardScriptSense,
	BoardScriptSenseState,
	BoardScriptSnapshot,
} from "../model/index.js";
import { Application, Container, Graphics, Matrix, type Renderer, RendererType, type Texture } from "pixi.js";
import type { BoardActivation, BoardEditor, BoardModelLearned, BoardPointerEvent } from "../editor/index.js";
import { BOARD_INPUT, boardDragSlop, boardTextGestureWrap, isCreationBoardTool, isTouchLikePointer, resizeCursorForHandle } from "../editor/index.js";
import {
	type BoardArrowItem,
	type BoardAssetSource,
	type BoardCameraOverride,
	type BoardAutoplayKind,
	boardAutoplayVideo,
	type BoardTaskItem,
	type BoardItem,
	type BoardScene,
	type BoardSceneItem,
	type BoardShapeColors,
	type BoardViewport,
	boardMediaNaturalSize,
	boardTextureEdge,
	boardTimedMedia,
	BOARD_CAMERA_VIEWPORT,
	type BoardShotPlacement,
	boardCameraShot,
	boardShotPlacement,
	createBoardAnimationSampler,
	resolveBoardAnimationCamera,
	featuredTaskArtifact,
	pickBoardColor,
	type Rect,
	resolveItemColor,
	resolveSceneArrow,
	type SceneItem,
	elementClientToLocal,
	isBoardModelItem,
	itemBounds,
	pointToWorld,
	rectsIntersect,
	screenPoint,
	type ScreenPoint,
	boardDepthRootOf,
	boardDocumentUsesDepth,
	boardProjection,
	boardViewBearing,
	boardViewCenter,
	boardViewRect,
	boardViewToWorld,
	frameContainsPoint,
	isBoardScriptScreenRoot,
	isBoardViewLevel,
	isBoardViewPitched,
	stableCullRect,
	TEXT_LINE_HEIGHT,
	visibleWorldRect,
	type WorldPoint,
	worldPoint,
} from "../model/index.js";
import { BOARD_SCRIPT_PRELOAD_MAX, boardScriptPreloads } from "../model/script-calls.js";
import { type BoardPlayerFrame, createBoardPlayer } from "../player/index.js";
import {
	DEFAULT_BOARD_RENDER_LABELS,
	type BoardBackdrop,
	type BoardCardRendererResolver,
	type BoardRenderContext,
	type BoardRenderLabels,
	type BoardRenderPalette,
	type BoardRenderStyle,
	type BoardThemeBackdrop,
	type BoardAtmosphereLayer,
	boardRenderTheme,
	createBoardAtmosphereLayer,
	type BoardScriptFont,
	boardScriptFiles,
	createBoardScriptHost,
	defaultBoardRenderStyle,
	getBoardCardRenderer,
	itemAlpha,
	boardLodRatio,
	boardShaderColor,
	boardLodSize,
	getBoardResolution,
	type ModelView,
	onBoardTextFontsChange,
	parseBoardCssColor,
	resolveBoardBackdrop,
} from "../render/index.js";
import type { BoardAssetManager, BoardAssetPrefetch } from "./assets.js";
import { MEDIA_VARIANT_MAX } from "../../media.js";
import { boardLookaheadPrefetch } from "./lookahead.js";
import { createBoardTextureSampling } from "./texture-sampling.js";
import { type BoardBackdropStatus, createBoardStageBackdrop } from "./backdrop.js";
import { type BoardCanvasBox, boardCanvasSize, measureBoardCanvasBox } from "./canvas-size.js";
import { scheduleBoardMaintenance } from "./maintenance.js";
import { createBoardAutoPan } from "./auto-pan.js";
import { type BoardStagePress, boardStagePress, createBoardLongPress, createBoardTouchTaps, createGhostClickGuard } from "./presses.js";
import { observeDisplayDensity } from "./display-density.js";
import { type BoardBurst, createBoardBursts } from "./bursts.js";
import { defaultBoardDeviceBudget, readBoardDeviceSignals } from "./device.js";
import { createBoardFrameClock } from "./frame-budget.js";
import { scheduleBoardIdle } from "./idle.js";
import { toBoardPointerEvent } from "./pointer.js";
import { createBoardPointerGestures } from "./pointer-gestures.js";
import { createBoardScriptController } from "./script-controller.js";
import { type BoardConsentSense, createBoardSenses } from "./senses.js";
import { type BoardMediaClock, type BoardMediaLoop, createBoardMediaClock } from "./media-clock.js";
import { createBoardTimelineClock } from "./timeline-clock.js";
import { createBoardLiveScheduler } from "./live.js";
import { createBoardModelTheater } from "./models.js";
import { type BoardModelCoverUpload, createBoardModelCovers } from "./model-covers.js";
import { type LoadedModel, loadBoardItemModelAsset, loadBoardObjectModels } from "../render/model3d/index.js";
import { createBoardModelLoader } from "./model-loader.js";
import { type BoardStageShaders, createBoardStageShaders } from "./shaders.js";
import { type BoardStageDepth, createBoardStageDepth } from "./depth.js";
import { type BoardLiveStroke, createBoardScene } from "./scene.js";
import { drawBoardFrameMask, drawBoardOverlay } from "./overlay.js";
import { createTextResolutionTracker } from "./text-resolution-tracker.js";
import { type BoardItemView, type BoardItemViewStats, createBoardItemViewLayer } from "./views.js";
import { createBoardWheel } from "./wheel.js";
import type { BoardLod } from "../render/lod.js";
import type { BoardPresence, BoardPresencePeer } from "../presence/index.js";
import { boardReactionBurst, boardScriptPeerInfo, boardScriptPeers, defaultBoardPeerColor, drawBoardPresence } from "./presence.js";

export type BoardStageTheme = {
	key: string;
	palette: BoardRenderPalette;
	colors: BoardShapeColors;
	colorScheme: "dark" | "light";
	style?: BoardRenderStyle;
	backdrop?: BoardThemeBackdrop;
};

export type BoardStagePointerPhase = "down" | "move" | "up" | "leave";

export type BoardContextMenuRequest = {
	item: BoardSceneItem | null;
	world: WorldPoint;
	clientX: number;
	clientY: number;
	pointerType: string;
};

export type BoardFeedback = "pickup" | "drop" | "menu" | "undo" | "redo";

export type BoardStageOptions = {
	editor: BoardEditor;
	assets: BoardAssetManager;
	source: BoardAssetSource;
	renderers?: BoardCardRendererResolver;
	views?: readonly BoardItemView[];
	/** `below` needs `transparent`; views there get no input. */
	viewLayer?: "above" | "below";
	drawViews?: boolean;
	/** Leave the canvas clear for the host to paint the backdrop behind it. */
	transparent?: boolean;
	theme?: () => BoardStageTheme;
	labels?: () => BoardRenderLabels;
	taskRun?: (taskRunId: string) => { status: BoardTaskItem["props"]["snapshot"]["status"]; startedAt?: string } | null;
	session?: BoardRenderContext["session"];
	reducedMotion?: () => boolean;
	playback?: () => BoardPlaybackSnapshot | null;
	fileState?: (path: string) => "ok" | "missing" | "unavailable";
	presence?: BoardPresence;
	peerColor?: (actorId: string) => number;
	previews?: () => ReadonlyMap<string, BoardItem>;
	strokes?: () => readonly BoardLiveStroke[];
	drawOverlay?: (overlay: Graphics, frame: { zoom: number; theme: BoardStageTheme; scene: BoardScene }) => void;
	onPointer?: (phase: BoardStagePointerPhase, event: PointerEvent, input: BoardPointerEvent) => boolean | undefined;
	/** A tap on an item that opens on tap. Return false to select it instead; without a handler it is selected. */
	onActivate?: (item: BoardSceneItem, activation: BoardActivation) => boolean | undefined;
	/**
	 * A right click, or a touch long press that lifted nothing or was released in place. The target is
	 * selected unless already part of the selection; empty space clears it. Return false to decline.
	 */
	onContextMenu?: (request: BoardContextMenuRequest) => boolean | undefined;
	onFeedback?: (kind: BoardFeedback) => void;
	/** A click on a card key (`BoardCardRenderer.hitAt`), on release; return false to treat it as a press on the card. */
	onHit?: (item: BoardSceneItem, action: string, press: BoardStagePress) => boolean | undefined;
	/** Card keys `onHit` acts on; others go to the editor. */
	handlesHit?: (item: BoardSceneItem, action: string) => boolean;
	onDoubleClick?: (item: BoardSceneItem | null, point: WorldPoint) => boolean | undefined;
	onSurfaceChange?: (size: { width: number; height: number }) => void;
	onBackdropChange?: (status: BoardBackdropStatus | null) => void;
	onVisibleChange?: (ids: ReadonlySet<string> | null) => void;
	onLiveChange?: (ids: ReadonlySet<string>) => void;
	onRunningChange?: (ids: ReadonlySet<string>) => void;
	autoplay?: (kind: BoardAutoplayKind) => boolean;
	safeRect?: () => Rect;
	scriptCapabilities?: Record<string, (id: string, input: unknown) => Promise<unknown>>;
	scriptFonts?: () => Promise<readonly BoardScriptFont[]>;
	scriptLeader?: (owner: string) => boolean;
	senseConsent?: (sense: BoardConsentSense) => boolean;
	locale?: () => string | null;
	lod?: () => BoardLod | undefined;
	prefetch?: number;
	uploadModelCover?: BoardModelCoverUpload;
};

export type BoardStage = {
	readonly ready: Promise<boolean>;
	readonly renderer: Renderer | null;
	readonly camera: BoardViewport;
	readonly theme: BoardStageTheme;
	readonly viewTextures: ReadonlyMap<string, Texture>;
	setActive(active: boolean): void;
	setScriptsPaused(paused: boolean): void;
	resetScripts(id?: string): void;
	invalidateScript(path: string): void;
	scriptError(id: string): string | null;
	scriptOutput(id: string): BoardScriptOutput | null;
	snapshotScripts(): Promise<Record<string, BoardScriptSnapshot>>;
	restoreScript(id: string, snapshot: BoardScriptSnapshot): void;
	subscribeScripts(listener: () => void): () => void;
	readonly cameraDirected: boolean;
	invalidate(options?: { cards?: boolean; items?: Iterable<string> }): void;
	isMaterialized(id: string): boolean;
	setRunning(id: string, running: boolean | null): void;
	toWorld(clientX: number, clientY: number): WorldPoint;
	readonly senses: {
		readonly wanted: readonly BoardScriptSense[];
		readonly states: Readonly<Record<BoardScriptSense, BoardScriptSenseState>>;
		refresh(): void;
		unlock(): void;
		subscribe(listener: () => void): () => void;
	};
	key(event: KeyboardEvent): boolean;
	readonly model: {
		key(event: KeyboardEvent): boolean;
		readonly view: ModelView | null;
	};
	whenGesture(run: () => void): () => void;
	recordInputs(onFull?: () => void): { stop(): BoardScriptInputLog };
	/** Video and audio a timeline plays; `blocked` while the browser holds back sound until an interaction. */
	readonly media: Pick<BoardMediaClock, "blocked" | "muted" | "setMuted" | "unlock" | "subscribe">;
	/** Play a short particle burst at a world point, such as a reaction; never written to the Board. */
	burst(burst: BoardBurst): void;
	loadModels(items: Iterable<BoardSceneItem>): Promise<Map<string, LoadedModel>>;
	stats(): BoardStageStats;
	destroy(): void;
};

export type BoardStageStats = {
	live: number;
	far: number;
	textures: number;
	cooling: number;
	textureBytes: number;
	loading: number;
	prefetching: number;
	waiting: number;
	settling: boolean;
	frame: { p50: number; p95: number; max: number };
	interval: number;
	views: BoardItemViewStats;
};

const LIVE_CHANNELS = ["document", "scene", "motion", "selection", "camera", "tool", "interaction", "hover", "editing", "playback"] as const;

const DEFAULT_THEME: BoardStageTheme = { key: "dark", ...boardRenderTheme("dark") };

const NO_IDS: ReadonlySet<string> = new Set();
const MARCH_STEP_MS = 160;
const MARCH_SMOOTH_MS = 40;
const TEXTURE_SETTLE_MS = 150;
const SHOT_MATTE_ALPHA = 0.28;
const ADOPT_PIXELS_PER_FRAME = 4 * 1024 * 1024;
const LOAD_LEAD_MS = 300;
const CULL_PADDING = 96;
const PREFETCH_REST_MS = 200;
const PREFETCH_LIMIT = 96;
const LOOKAHEAD_REFRESH_MS = 500;
const REPORT_MS = 250;
const READY_AHEAD_MS = 1000;
const PRELOAD_TIMEOUT_MS = 15_000;
const FRAME_SAMPLES = 120;
const ENTERED_MODEL_MIN_EDGE = 240;
const ENTERED_MODEL_EDGE = 420;
const ANTIALIAS_MAX_DENSITY = 3;

const FRAME_SYNC = 1;
const FRAME_RENDER = 2;
const FRAME_CARDS = 4;
const FRAME_SCRIPTS = 8;
const FRAME_RESIZE = 16;
const FRAME_MOTION = 32;
const GROUND_PIXELS = 2.5;
const FIRST_SCREEN_MS = 1_500;

const ROTATE_CURSOR = `url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='24' height='24' viewBox='0 0 24 24'%3E%3Cpath d='M21 12a9 9 0 1 1-2.64-6.36L21 8M21 3v5h-5' fill='none' stroke='%23fff' stroke-width='4' stroke-linecap='round' stroke-linejoin='round'/%3E%3Cpath d='M21 12a9 9 0 1 1-2.64-6.36L21 8M21 3v5h-5' fill='none' stroke='%231d1d1f' stroke-width='2' stroke-linecap='round' stroke-linejoin='round'/%3E%3C/svg%3E") 12 12, crosshair`;

type KeyPress = { input: BoardPointerEvent; press: BoardStagePress; fire(event: PointerEvent, input: BoardPointerEvent): boolean };

const defaultStyles = new Map<string, BoardRenderStyle>();
function styleOf(theme: BoardStageTheme): BoardRenderStyle {
	if (theme.style) return theme.style;
	const cached = defaultStyles.get(theme.colorScheme);
	if (cached) return cached;
	const style = defaultBoardRenderStyle(theme.colorScheme);
	defaultStyles.set(theme.colorScheme, style);
	return style;
}

export function mountBoardStage(host: HTMLElement, options: BoardStageOptions): BoardStage {
	if (options.viewLayer === "below" && !options.transparent) throw new Error("A below view layer needs a transparent stage.");
	const { editor, assets, presence } = options;
	const theme = options.theme ?? (() => DEFAULT_THEME);
	const resolveRenderer = options.renderers ?? getBoardCardRenderer;
	let app: Application | null = null;
	let world: Container | null = null;
	let overlay: Graphics | null = null;
	let backdrop: ReturnType<typeof createBoardStageBackdrop> | null = null;
	let atmosphere: BoardAtmosphereLayer | null = null;
	let bursts: ReturnType<typeof createBoardBursts> | null = null;
	let scene: ReturnType<typeof createBoardScene> | null = null;
	let shaders: BoardStageShaders | null = null;
	let depth: BoardStageDepth | null = null;
	let ground: Container | null = null;
	let depthLayer: Container | null = null;
	let hud: Container | null = null;
	let depthDocument: unknown = null;
	let grounded = false;
	let groundStale = true;
	const senseListeners = new Set<() => void>();
	const notifySenses = () => {
		for (const listener of senseListeners) listener();
	};
	const senses = createBoardSenses({
		onReading: (type, data) => scripts.input(type, data),
		onChange: () => {
			scheduleTick();
			notifySenses();
		},
		consent: options.senseConsent,
	});
	const syncSenses = () => {
		const wanted = senses.wanted;
		senses.sync(scripts.senses, active && !disposed);
		if (senses.wanted !== wanted) notifySenses();
	};
	const peerColor = (actorId: string) => (options.peerColor ?? ((id: string) => defaultBoardPeerColor(id, theme())))(actorId);
	let scriptPeers: { from: readonly BoardPresencePeer[] | null; look: string; list: readonly BoardScriptPeer[] } = { from: null, look: "", list: [] };
	const query = (value: string) => (typeof matchMedia === "function" ? matchMedia(value) : null);
	const coarsePointer = query("(pointer: coarse)");
	const portrait = query("(orientation: portrait)");
	const motion = options.reducedMotion ? null : query("(prefers-reduced-motion: reduce)");
	const reducedMotion = options.reducedMotion ?? (() => motion?.matches ?? false);
	const { saveData } = readBoardDeviceSignals();
	const scripts = createBoardScriptController({
		editor,
		capabilities: { ...options.scriptCapabilities, "board.preload": async (_id, value) => preload(boardScriptPreloads(value)) },
		device: () => ({
			pointer: coarsePointer?.matches ? "coarse" : "fine",
			orientation: portrait?.matches ? "portrait" : "landscape",
			angle: typeof screen === "undefined" ? 0 : (screen.orientation?.angle ?? 0),
			reducedMotion: reducedMotion(),
			locale: options.locale?.() ?? (typeof navigator === "undefined" ? null : navigator.language || null),
			senses: senses.states,
		}),
		onSensesChange: syncSenses,
		models: () => depth?.loaded() ?? [],
		leader: options.scriptLeader ?? (presence ? (owner) => presence.leadsScripts(owner) : undefined),
		peers: presence && {
			list: () => {
				const peers = presence.peers;
				const look = theme().key;
				if (peers !== scriptPeers.from || look !== scriptPeers.look) scriptPeers = { from: peers, look, list: boardScriptPeers(peers, peerColor) };
				return scriptPeers.list;
			},
			broadcast: (owner, type, data) => presence.broadcast(owner, type, data),
		},
		requestFrame: () => scheduleTick(),
		requestScriptFrame: () => scheduleScriptTick(),
		createHost: (callbacks) => createBoardScriptHost({
			...callbacks,
			host,
			shaders: app?.renderer.type === RendererType.WEBGL,
			isMaterialized: (id) => Boolean(scene?.getNode(id)),
			...(options.scriptFonts ? { fonts: options.scriptFonts } : {}),
			files: boardScriptFiles(async (src) => {
				const url = (await options.source.resolveFile(src))?.url;
				if (!url) throw new Error(`${src} is not available.`);
				return fetch(url, { signal: AbortSignal.timeout(15_000) });
			}),
		}),
	});
	let stopMaintenance: (() => void) | null = null;
	let stopDensity: (() => void) | null = null;
	let active = true;
	let disposed = false;
	let frameHandle = 0;
	let frameWork = 0;
	let inFrame = false;
	let chained = false;
	const clock = createBoardFrameClock();
	const device = defaultBoardDeviceBudget();
	const modelLoader = createBoardModelLoader({
		load: (item, signal) => loadBoardItemModelAsset(item, options.source, { signal, maxBytes: device.modelBytes }),
		concurrency: device.tier === "low" ? 2 : 3,
	});
	const currentLod = () => options.lod?.() ?? device.lod;
	const timeline = createBoardTimelineClock();
	let lastWall = 0;
	const media = createBoardMediaClock({
		source: options.source,
		limit: device.media,
		onFrame: (id, changed) => {
			if (changed) {
				staleIds.add(id);
				scheduleTick();
			} else scheduleRender();
		},
		onLate: (ms) => {
			late = Math.max(late, ms);
		},
	});
	const live = createBoardLiveScheduler({ video: device.media, model: device.models, app: device.apps });
	let liveTimer: ReturnType<typeof setTimeout> | null = null;
	const allowAutoplay = options.autoplay ?? ((kind: BoardAutoplayKind) => !saveData && (kind !== "video" || !reducedMotion()));
	function syncLive(ids: ReadonlySet<string> | null, camera: BoardViewport, renderScene: BoardScene): BoardMediaLoop[] {
		if (live.sync({ items: editor.document.items, scene: renderScene, visible: ids, camera, surface, allow: allowAutoplay, now: performance.now() }))
			options.onRunningChange?.(live.running);
		if (liveTimer !== null) clearTimeout(liveTimer);
		liveTimer = live.wake === null ? null : setTimeout(() => {
			liveTimer = null;
			scheduleTick();
		}, live.wake + 1);
		const loops: BoardMediaLoop[] = [];
		for (const id of live.running) {
			const item = renderScene.get(id);
			const src = item && boardAutoplayVideo(item);
			if (src) loops.push({ id, src });
		}
		return loops;
	}
	let mediaIds: { items: BoardEditor["document"]["items"]; ids: string[] } | null = null;
	function timedMediaIds(): string[] {
		const { items } = editor.document;
		if (mediaIds?.items !== items) mediaIds = { items, ids: Object.keys(items).filter((id) => items[id]?.type === "video" || items[id]?.type === "audio") };
		return mediaIds.ids;
	}
	const frameTimes = new Float32Array(FRAME_SAMPLES);
	let frameCount = 0;
	let frameCamera: BoardViewport | null = null;
	let cardTickTimer: ReturnType<typeof setTimeout> | null = null;
	let cardTickDue = 0;
	let prefetchKey = "";
	let prefetchMovedAt = 0;
	let prefetchContext: BoardRenderContext | null = null;
	let cancelPrefetch: (() => void) | null = null;
	let around: BoardAssetPrefetch[] = [];
	let ahead: BoardAssetPrefetch[] = [];
	let cues: BoardMediaCue[] = [];
	let lookedAheadAt = Number.NEGATIVE_INFINITY;
	let lookedAheadCommand: string | null = null;
	let reported: string | null = null;
	let reportedAt = Number.NEGATIVE_INFINITY;
	let late = 0;
	let preloading = 0;
	const staleIds = new Set<string>();
	let canvasBox: BoardCanvasBox | null = null;
	let canvasSize = { width: 0, height: 0, resolution: 0 };
	let cardEpoch = 0;
	let fontEpoch = 0;
	let shownEditingId: string | null = null;
	let surface = { width: 0, height: 0 };
	let playbackCamera: BoardViewport | null = null;
	let playbackId: string | null = null;
	let directed = false;
	let cameraDirected = false;
	let shot: Rect | null = null;
	let shotBase: BoardViewport | null = null;
	const scriptListeners = new Set<() => void>();
	const notifyCamera = () => {
		for (const listener of scriptListeners) listener();
	};
	let cursor = "";
	let lastContext: BoardRenderContext | null = null;
	let hoveredHit: { itemId: string; action: string; cursor: string } | null = null;
	let lastPointerType = "mouse";
	let keyPress: KeyPress | null = null;
	let held: { pointerId: number; menu: boolean } | null = null;
	const ghostClicks = createGhostClickGuard(host.ownerDocument.defaultView);
	const longPress = createBoardLongPress(handleLongPress);
	const taps = createBoardTouchTaps({
		doubleTap: (press) => openAt(toWorldPoint(press.clientX, press.clientY), press.pointerType),
		multiTap: (fingers) => {
			if (editor.readonly || editor.frameView?.present || fingers > 3) return;
			if (fingers === 2) editor.undo();
			else editor.redo();
			options.onFeedback?.(fingers === 2 ? "undo" : "redo");
		},
	});
	const renderCamera = () => playbackCamera ?? editor.camera;
	const groundPoint = (screen: ScreenPoint) => boardViewToWorld(renderCamera(), surface, screen);
	const toWorldPoint = (clientX: number, clientY: number) => {
		const screen = localPoint(clientX, clientY);
		return liftedPoint(screen) ?? groundPoint(screen);
	};
	const models = createBoardModelTheater({
		renderer: () => app?.renderer ?? null,
		models: modelLoader,
		pick: (world) => editor.pickAt(world, lastPointerType)?.id ?? null,
		density: () => app?.renderer.resolution ?? 1,
		reducedMotion,
		changed: (id) => {
			staleIds.add(id);
			scheduleTick();
		},
		frame: () => scheduleRender(),
		loaded: learnModel,
	});
	let modelCursor = "";
	let enteredModel: string | null = null;
	const views = createBoardItemViewLayer(
		host,
		editor,
		options.views ?? [],
		renderCamera,
		{
			invalidate(covered) {
				if (covered) staleIds.add(covered);
				scheduleTick();
			},
			repaint: () => scheduleRender(),
		},
		options.viewLayer,
		options.drawViews ?? device.drawViews,
	);
	const autoPan = createBoardAutoPan(host, editor);

	const player = createBoardPlayer({
		resolveColor: (color) => {
			const current = theme();
			return { color: resolveItemColor(color, "brand", current.colors, current.colorScheme, parseBoardCssColor), alpha: itemAlpha(current, color) };
		},
	});

	let cull: { rect: Rect | null; ids: Set<string> | null; scene: BoardScene | null } = { rect: null, ids: null, scene: null };
	function visibleIds(): Set<string> | null {
		if (surface.width === 0 || surface.height === 0) return null;
		const rect = stableCullRect(boardViewRect(renderCamera(), surface));
		const same =
			cull.rect &&
			cull.rect.x === rect.x &&
			cull.rect.y === rect.y &&
			cull.rect.width === rect.width &&
			cull.rect.height === rect.height;
		if (same && cull.scene === editor.scene) return cull.ids;
		const ids = new Set(editor.idsInRect(rect, true));
		const kept = cull.ids && sameIdSet(cull.ids, ids) ? cull.ids : ids;
		cull = { rect: same ? cull.rect : rect, ids: kept, scene: editor.scene };
		if (kept === ids) options.onVisibleChange?.(ids);
		return kept;
	}

	const textureScale = () => renderCamera().zoom * nearest(renderCamera()) * (app?.renderer.resolution ?? 1);
	function nearest(camera: BoardViewport): number {
		if (!isBoardViewPitched(camera)) return 1;
		const projection = boardProjection(camera, surface);
		const near = projection.ground(screenPoint(surface.width / 2, surface.height));
		return projection.scale(near.x, near.y) / camera.zoom;
	}
	const textResolution = createTextResolutionTracker(TEXTURE_SETTLE_MS, scheduleTick);
	let refined = { scale: 0, geometry: 0 };
	let pendingRefine = "";
	let refineTimer: ReturnType<typeof setTimeout> | null = null;
	function stopRefine() {
		if (refineTimer !== null) clearTimeout(refineTimer);
		refineTimer = null;
		refined = { scale: 0, geometry: 0 };
		pendingRefine = "";
	}
	function scheduleRefine() {
		const scale = textureScale();
		const geometry = editor.geometryVersion;
		const key = `${scale}:${geometry}`;
		if (key === pendingRefine) return;
		pendingRefine = key;
		if (refineTimer !== null) clearTimeout(refineTimer);
		refineTimer = null;
		if (refined.scale === 0 || (scale <= refined.scale && geometry === refined.geometry)) {
			refined = { scale, geometry };
			return;
		}
		refineTimer = setTimeout(() => {
			refineTimer = null;
			refined = { scale, geometry };
			for (const id of scene?.liveIds() ?? []) {
				const item = editor.scene.get(id);
				if (item) assets.requestItem(item, boardTextureEdge(item, scale));
			}
		}, TEXTURE_SETTLE_MS);
	}

	let textureEpoch = 0;
	const sampling = createBoardTextureSampling();
	let sampled = "";
	function syncSampling(renderScene: BoardScene) {
		if (!scene) return;
		const scale = isBoardViewPitched(renderCamera()) ? 0 : textureScale();
		const signature = `${scale}:${scene.liveVersion}:${editor.geometryVersion}:${textureEpoch}`;
		if (signature === sampled) return;
		sampled = signature;
		const items: BoardSceneItem[] = [];
		for (const id of scene.liveIds()) {
			const item = renderScene.get(id);
			if (item) items.push(item);
		}
		sampling.sync(items, (item) => {
			const key = assets.assetKey(item);
			const texture = key ? assets.getTexture(key) : null;
			if (!texture) return null;
			const natural = boardMediaNaturalSize(item);
			return { texture, full: Boolean(natural && texture.width >= natural.width && texture.height >= natural.height) };
		}, scale);
	}

	function cullView(camera: BoardViewport): Rect {
		const view = boardViewRect(camera, surface);
		const pad = CULL_PADDING / camera.zoom;
		return { x: view.x - pad, y: view.y - pad, width: view.width + pad * 2, height: view.height + pad * 2 };
	}

	const arrivals = new Set<string>();
	const toned = new Set<string>();
	function adoptArrivals() {
		let pixels = 0;
		for (const key of arrivals) {
			const texture = assets.getTexture(key);
			const size = texture ? texture.width * texture.height : 0;
			if (pixels > 0 && pixels + size > ADOPT_PIXELS_PER_FRAME) {
				scheduleTick();
				return;
			}
			pixels += size;
			arrivals.delete(key);
			textureEpoch += 1;
			for (const id of scene?.holders(key) ?? []) {
				staleIds.add(id);
				naturalIds.add(id);
			}
		}
	}

	let lastCenter: (WorldPoint & { time: number }) | null = null;
	function loadFocus(center: WorldPoint, camera: BoardViewport): WorldPoint {
		const time = performance.now();
		const previous = lastCenter;
		lastCenter = { ...center, time };
		const elapsed = previous ? time - previous.time : 0;
		if (!previous || elapsed <= 0 || elapsed > 100) return center;
		const lead = LOAD_LEAD_MS / elapsed;
		const reach = Math.max(surface.width, surface.height) / 2 / camera.zoom;
		const ahead = (from: number, to: number) => to + Math.max(-reach, Math.min(reach, (to - from) * lead));
		return worldPoint(ahead(previous.x, center.x), ahead(previous.y, center.y));
	}

	const learned = new Map<string, Omit<BoardModelLearned, "id">>();
	const learn = (id: string, update: Omit<BoardModelLearned, "id">) => {
		learned.set(id, { ...learned.get(id), ...update });
		scheduleTick();
	};
	const covers =
		options.uploadModelCover && !editor.readonly
			? createBoardModelCovers({
					editor,
					source: options.source,
					upload: options.uploadModelCover,
					maxBytes: device.modelBytes,
					drawsStill: (id) => {
						const item = editor.itemById(id);
						return Boolean(item && assets.assetKey(item));
					},
					adopt: (models) => {
						for (const { id, coverUrl } of models) learn(id, { coverUrl });
					},
				})
			: null;
	function learnModel(id: string, model: LoadedModel) {
		if (editor.readonly) return;
		covers?.held(id);
		if (model.clips.length || model.nodes.length) learn(id, { facts: { clips: model.clips, nodes: model.nodes } });
	}

	const naturalIds = new Set<string>();
	let liveVersion = -1;
	function adoptNaturalSizes() {
		if (naturalIds.size === 0) return;
		const sizes: Array<{ id: string; width: number; height: number }> = [];
		for (const id of naturalIds) {
			const item = editor.itemById(id);
			const key = item && assets.assetKey(item);
			if (!item || !key) continue;
			const artifact = item.type === "task" ? featuredTaskArtifact(item.props.snapshot.artifacts) : null;
			const recorded =
				artifact?.type === "image" || artifact?.type === "video"
					? artifact
					: item.type === "image" || item.type === "video"
						? item.props.snapshot
						: null;
			if (!recorded || (recorded.naturalWidth && recorded.naturalHeight)) continue;
			const natural = assets.getNaturalSize(key);
			if (natural?.width && natural.height) sizes.push({ id, ...natural });
		}
		naturalIds.clear();
		if (sizes.length > 0) editor.adoptMediaNaturalSizes(sizes);
	}

	let lifted: { origin: Map<string, unknown>; ids: ReadonlySet<string> } | null = null;
	function liftedIds(): ReadonlySet<string> {
		const interaction = editor.interaction;
		if (interaction.type !== "translating" || !(interaction.moved || interaction.held)) {
			lifted = null;
			return NO_IDS;
		}
		if (lifted?.origin !== interaction.origin) lifted = { origin: interaction.origin, ids: new Set(interaction.origin.keys()) };
		return lifted.ids;
	}

	function renderContext(current: BoardStageTheme, renderScene: BoardScene, time: number): BoardRenderContext {
		const interaction = editor.interaction;
		return {
			settings: editor.settings,
			scene: renderScene,
			time,
			...(scripts.host ? { scripts: scripts.host } : {}),
			selectedIds: new Set(editor.selection),
			hoveredId: editor.hoverId,
			resizingIds: interaction.type === "resizing" ? new Set(interaction.origin.keys()) : new Set<string>(),
			liftedIds: liftedIds(),
			editingId: editor.editingId,
			palette: current.palette,
			colors: current.colors,
			colorScheme: current.colorScheme,
			style: styleOf(current),
			themeKey: `${current.key}:${fontEpoch}`,
			rendererType: app?.renderer.type === RendererType.CANVAS ? "canvas" : "gpu",
			zoom: renderCamera().zoom,
			blurs: device.blurs,
			textResolution: textResolution.value,
			reducedMotion: reducedMotion(),
			labels: options.labels?.() ?? DEFAULT_BOARD_RENDER_LABELS,
			taskRun: options.taskRun ?? (() => null),
			...(options.session ? { session: options.session } : {}),
			assetKey: assets.assetKey,
			getTexture: (key) => assets.getTexture(key),
			hasError: (key) => assets.hasError(key),
			assetTone: (key) => assets.getTone(key),
			assetCutout: (key) => assets.isCutout(key),
			fileState: (path) => options.fileState?.(path) ?? "ok",
			acquireTexture: (key, item) => {
				assets.acquire(key);
				assets.requestItem(item, boardTextureEdge(item, textureScale()));
				if (assets.getTexture(key)) naturalIds.add(item.id);
			},
			releaseTexture: (key) => assets.release(key),
			hoveredHit,
			mediaTexture: (id) => media.texture(id),
			modelLive: (id) => models.live(id),
			covered: (id) => views.covered.has(id),
		};
	}

	let resolvedBackdrop: { settings: BoardEditor["settings"]; key: string; value: BoardBackdrop } | null = null;
	function syncBackdrop(current: BoardStageTheme, camera: BoardViewport) {
		if (!app || options.transparent) return;
		if (resolvedBackdrop?.settings !== editor.settings || resolvedBackdrop.key !== current.key) {
			const value = resolveBoardBackdrop(editor.settings, current);
			resolvedBackdrop = { settings: editor.settings, key: current.key, value };
			app.renderer.background.color = value.color;
		}
		if (!backdrop) {
			backdrop = createBoardStageBackdrop({
				renderer: app.renderer,
				source: options.source,
				requestFrame: scheduleTick,
				onStatus: options.onBackdropChange,
			});
			app.stage.addChildAt(backdrop.container, 0);
		}
		const { container } = backdrop;
		const density = app.renderer.resolution;
		if (isBoardViewLevel(camera) || !ground) {
			if (container.parent !== app.stage) app.stage.addChildAt(container, 0);
			container.position.set(0, 0);
			container.scale.set(1);
			const { width, height } = app.screen;
			backdrop.sync(resolvedBackdrop.value, { x: camera.x, y: camera.y, zoom: camera.zoom, width, height, density }, reducedMotion());
			return;
		}
		const seen = boardViewRect(camera, surface);
		const zoom = camera.zoom;
		if (container.parent !== ground) ground.addChildAt(container, 0);
		container.position.set(seen.x, seen.y);
		container.scale.set(1 / zoom);
		const view = { x: -seen.x * zoom, y: -seen.y * zoom, zoom, width: seen.width * zoom, height: seen.height * zoom, density };
		backdrop.sync(resolvedBackdrop.value, view, reducedMotion());
	}

	function localGestureItemIds(): Set<string> {
		const interaction = editor.interaction;
		switch (interaction.type) {
			case "translating":
			case "resizing":
			case "rotating":
				return new Set(interaction.origin.keys());
			case "draggingArrowHandle":
				return new Set([interaction.arrowId]);
			default:
				return new Set();
		}
	}

	function previewItems(): Map<string, BoardItem> {
		const previews = new Map<string, BoardItem>();
		const remote = options.previews?.() ?? presence?.previews();
		if (!remote?.size) return previews;
		const local = localGestureItemIds();
		for (const [id, item] of remote) if (!local.has(id)) previews.set(id, item);
		return previews;
	}

	function liveStrokes(): BoardLiveStroke[] {
		const strokes = [...(options.strokes?.() ?? presence?.strokes() ?? [])];
		const interaction = editor.interaction;
		if (interaction.type === "drawing")
			strokes.push({ id: interaction.id, points: interaction.points, color: interaction.color, size: interaction.size });
		return strokes;
	}

	function shotArea(override: BoardCameraOverride): Rect {
		const safe = override.pitch === undefined && override.bearing === undefined ? options.safeRect?.() : undefined;
		return safe && safe.width > 0 && safe.height > 0 ? safe : { x: 0, y: 0, ...surface };
	}

	function followCamera(override: BoardCameraOverride, frame: BoardPlayerFrame, renderScene: BoardScene, base = editor.camera, area = shotArea(override)): BoardViewport {
		const within = { ...base, x: base.x - area.x, y: base.y - area.y };
		const camera = resolveBoardAnimationCamera(override, (id) => renderScene.get(id)?.frame, area, frame.time, within, frame.cameraViewport);
		return { ...camera, x: camera.x + area.x, y: camera.y + area.y };
	}

	let effectSampler: ReturnType<typeof createBoardAnimationSampler> | undefined;
	let effectDocument: BoardEditor["document"] | undefined;
	let effectAnimation: string | null = null;

	function arrowHead(target: Graphics, from: WorldPoint, to: WorldPoint, color: number, width: number, inv: number, alpha: number) {
		const angle = Math.atan2(to.y - from.y, to.x - from.x);
		const head = Math.max(14, 16 * inv);
		const spread = Math.PI / 6;
		target
			.moveTo(to.x - head * Math.cos(angle - spread), to.y - head * Math.sin(angle - spread))
			.lineTo(to.x, to.y)
			.lineTo(to.x - head * Math.cos(angle + spread), to.y - head * Math.sin(angle + spread))
			.stroke({ color, width, alpha, cap: "round", join: "round" });
	}

	function drawTransient(target: Graphics, current: BoardStageTheme) {
		const inv = 1 / Math.max(editor.camera.zoom, 0.0001);
		const interaction = editor.interaction;
		for (const guide of editor.snapGuides) {
			const vertical = guide.axis === "x";
			target
				.moveTo(vertical ? guide.at : guide.from, vertical ? guide.from : guide.at)
				.lineTo(vertical ? guide.at : guide.to, vertical ? guide.to : guide.at)
				.stroke({ color: current.palette.brand, width: inv, alpha: 0.9 });
		}
		if (interaction.type === "creatingArrow") {
			const color = pickBoardColor(current.colors, interaction.color, current.colorScheme);
			const target_ = interaction.targetItemId ? editor.itemById(interaction.targetItemId) : null;
			const end = target_
				? worldPoint(target_.frame.x + target_.frame.width / 2, target_.frame.y + target_.frame.height / 2)
				: interaction.current;
			const width = Math.max(interaction.size, 1.5 * inv);
			target.moveTo(interaction.start.x, interaction.start.y).lineTo(end.x, end.y).stroke({ color: color.stroke, width, alpha: 0.9 });
			arrowHead(target, interaction.start, end, color.stroke, width, inv, 0.95);
		}
		const wrap = interaction.type === "creatingText" && boardTextGestureWrap(interaction, editor.camera.zoom);
		if (wrap)
			target
				.rect(wrap.at.x, wrap.at.y, wrap.width, TEXT_LINE_HEIGHT)
				.stroke({ color: current.palette.brand, width: 1.5 * inv, alpha: 0.85 });
		if (interaction.type === "creatingBox") {
			const color = pickBoardColor(current.colors, interaction.color, current.colorScheme);
			const { start, current: corner } = interaction;
			const w = Math.abs(corner.x - start.x);
			const h = Math.abs(corner.y - start.y);
			if (w > 1 || h > 1)
				target
					.roundRect(Math.min(start.x, corner.x), Math.min(start.y, corner.y), Math.max(w, 1), Math.max(h, 1), 4)
					.fill({ color: color.fill, alpha: 0.04 })
					.stroke({ color: color.stroke, width: 1.5 * inv, alpha: 0.85 });
		}
	}

	let march = 0;
	let marchTimer: ReturnType<typeof setTimeout> | null = null;

	function stopMarch() {
		if (marchTimer !== null) clearTimeout(marchTimer);
		marchTimer = null;
	}

	function scheduleMarch(style: BoardRenderStyle) {
		const stepped = style.motion === "stepped";
		if (marchTimer !== null || !active || disposed) return;
		marchTimer = setTimeout(() => {
			marchTimer = null;
			march += stepped ? 2 : 1;
			drawInteraction();
			scheduleRender();
		}, stepped ? MARCH_STEP_MS : MARCH_SMOOTH_MS);
	}

	let viewClip = "";

	function coverOutside(target: Graphics, camera: BoardViewport, hole: Rect, alpha?: number) {
		const visible = visibleWorldRect(camera, surface.width, surface.height);
		const margin = Math.max(visible.width, visible.height);
		const x = Math.min(visible.x, hole.x) - margin;
		const y = Math.min(visible.y, hole.y) - margin;
		const right = Math.max(visible.x + visible.width, hole.x + hole.width) + margin;
		const bottom = Math.max(visible.y + visible.height, hole.y + hole.height) + margin;
		drawBoardFrameMask(target, { x, y, width: right - x, height: bottom - y }, hole, undefined, alpha);
	}

	function drawPresentation(target: Graphics, camera: BoardViewport): boolean {
		const view = editor.frameView;
		const hole = view?.present ? editor.frames.find((region) => region.id === view.id)?.rect : undefined;
		const { x: cx, y: cy, zoom } = camera;
		const clipPath = hole ? `path("M${hole.x * zoom + cx} ${hole.y * zoom + cy}h${hole.width * zoom}v${hole.height * zoom}h${-hole.width * zoom}Z")` : "";
		if (clipPath !== viewClip) views.element.style.clipPath = viewClip = clipPath;
		if (!hole) return false;
		coverOutside(target, camera, hole);
		return true;
	}

	function shotOnScreen(camera: BoardViewport, viewport: { width: number; height: number }, area: Rect | null): BoardShotPlacement | null {
		if (shot && isBoardViewLevel(camera))
			return { x: shot.x * camera.zoom + camera.x, y: shot.y * camera.zoom + camera.y, scale: (shot.width * camera.zoom) / viewport.width };
		if (!area) return null;
		const { x, y, scale } = boardShotPlacement(area, viewport);
		return { x: x + area.x, y: y + area.y, scale };
	}

	function drawShot(target: Graphics, camera: BoardViewport, color: number) {
		if (!shot || editor.readonly || editor.tool === "play" || !isBoardViewLevel(camera)) return;
		coverOutside(target, camera, shot, SHOT_MATTE_ALPHA);
		target.rect(shot.x, shot.y, shot.width, shot.height).stroke({ color, width: 1 / Math.max(camera.zoom, 0.0001), alpha: 0.7 });
	}

	function drawInteraction() {
		if (!overlay) return;
		const current = theme();
		const style = styleOf(current);
		const renderScene = editor.scene;
		const camera = renderCamera();
		editor.controlOutset = style.selection.outset;
		editor.frameLabelSize = style.frameLabelSize;
		if (drawPresentation(overlay.clear(), camera)) {
			stopMarch();
			return;
		}
		drawShot(overlay, camera, current.palette.muted);
		const interaction = editor.interaction;
		const selected = editor.selection.flatMap((id) => renderScene.get(id) ?? []);
		const single = selected.length === 1 ? selected[0] : undefined;
		let arrowEndpoints: WorldPoint[] | undefined;
		if (single?.type === "arrow" && !single.locked) {
			const resolved = resolveSceneArrow(single as SceneItem<BoardArrowItem>, renderScene);
			arrowEndpoints = [resolved.start.point, resolved.mid, resolved.end.point];
		}
		const hoverId = interaction.type === "idle" && editor.tool !== "play" ? editor.hoverId : null;
		const hovered = hoverId && !editor.selection.includes(hoverId) ? (renderScene.get(hoverId) ?? null) : null;
		drawBoardOverlay(overlay, {
			zoom: camera.zoom,
			pointerType: editor.pointerType,
			palette: current.palette,
			style,
			scene: renderScene,
			hovered,
			selected,
			march,
			marquee: editor.marquee,
			transform: editor.selectionTransform,
			controls: editor.tool === "select",
			hoveredControl: editor.hoveredTransformControl,
			rotationPointer: interaction.type === "rotating" ? interaction.current : null,
			arrowEndpoints,
			ports: editor.connectionPorts,
			hoveredPort: editor.hoveredConnectionPort,
			bindTarget: editor.bindTargetFrame ?? editor.arrowDraft?.targetFrame ?? dropTargetFrame(),
			...(depth?.active ? { projected: projectedOutline(renderScene, camera) } : {}),
		});
		if (presence?.peers.length)
			drawBoardPresence(overlay, presence.peers, {
				zoom: camera.zoom,
				look: current,
				color: peerColor,
			});
		options.drawOverlay?.(overlay, { zoom: camera.zoom, theme: current, scene: renderScene });
		drawTransient(overlay, current);
		const marching = style.selection.dash > 0 && selected.length > 0 && !reducedMotion();
		if (marching) scheduleMarch(style);
		else stopMarch();
	}

	function opensOnTap(item: BoardSceneItem): boolean {
		return (editor.tool === "hand" || !editor.selection.includes(item.id)) && editor.opensOnTap(item, editor.pointerType);
	}

	function dropTargetFrame() {
		const id = editor.dropTargetId;
		return id ? (editor.itemById(id)?.frame ?? null) : null;
	}

	function hitAt(item: BoardSceneItem, point: WorldPoint) {
		if (!lastContext || !scene?.getNode(item.id)) return null;
		const hit = resolveRenderer(item, lastContext).hitAt?.(item, point, lastContext);
		return hit && (options.handlesHit?.(item, hit.action) ?? true) ? hit : null;
	}

	/** A finger also reaches keys within `touchHitSlop` of where it landed, nearest ring first. */
	function pressedKeyAt(item: BoardSceneItem, point: WorldPoint, pointerType: string) {
		const hit = hitAt(item, point);
		if (hit || !isTouchLikePointer(pointerType)) return hit;
		const reach = BOARD_INPUT.touchHitSlop / Math.max(renderCamera().zoom, 0.0001);
		for (const radius of [reach / 2, reach]) {
			for (let step = 0; step < 8; step++) {
				const angle = (step * Math.PI) / 4;
				const near = hitAt(item, worldPoint(point.x + Math.cos(angle) * radius, point.y + Math.sin(angle) * radius));
				if (near) return near;
			}
		}
		return null;
	}

	function hoverHit(input: BoardPointerEvent | null) {
		if (!options.onHit) return;
		const item = input && editor.interaction.type === "idle" && editor.hoverId ? editor.itemById(editor.hoverId) : null;
		const hit = item && input ? hitAt(item, input.world) : null;
		const next = item && hit ? { itemId: item.id, action: hit.action, cursor: hit.cursor ?? "pointer" } : null;
		if (next?.itemId === hoveredHit?.itemId && next?.action === hoveredHit?.action) return;
		for (const id of [hoveredHit?.itemId, next?.itemId]) if (id) staleIds.add(id);
		hoveredHit = next;
		scheduleTick();
	}

	function pressKey(event: PointerEvent, input: BoardPointerEvent): boolean {
		if (event.button !== 0 || editor.gestureActive || !options.onHit) return false;
		const press = boardStagePress(event);
		const item = editor.pickAt(input.world, event.pointerType);
		const hit = item ? pressedKeyAt(item, input.world, event.pointerType) : null;
		if (!item || !hit) return false;
		const fire = () => {
			const current = editor.itemById(item.id);
			return current !== null && options.onHit?.(current, hit.action, press) !== false;
		};
		event.preventDefault();
		keyPress = { input, press, fire };
		return true;
	}

	function releaseKey() {
		const pending = keyPress;
		keyPress = null;
		if (pending) editor.pointerDown(pending.input);
	}

	function setModelCursor(next: string) {
		if (next === modelCursor) return;
		modelCursor = next;
		scheduleTick();
	}

	function syncModels(renderScene: BoardScene, camera: BoardViewport) {
		models.sync({ scene: renderScene, running: live.running, entered: editor.enteredId });
		const entered = editor.enteredId;
		if (entered === enteredModel) return;
		enteredModel = entered;
		if (!entered) return setModelCursor("");
		const item = renderScene.get(entered);
		if (!item || !isBoardModelItem(item)) return;
		const edge = Math.min(item.frame.width, item.frame.height);
		if (edge * camera.zoom < ENTERED_MODEL_MIN_EDGE)
			editor.focusRect(itemBounds(item.frame), { maxZoom: ENTERED_MODEL_EDGE / Math.max(edge, 1), padding: 48 });
	}

	function cursorFor(): string {
		const scripted = scripts.cursor();
		if (scripted) return scripted;
		if (modelCursor) return modelCursor;
		const interaction = editor.interaction;
		if (editor.frameView?.present) return interaction.type === "pressing" || hoveredHit ? "pointer" : "default";
		switch (interaction.type) {
			case "panning":
			case "translating":
				return "grabbing";
			case "resizing":
				return resizeCursorForHandle(interaction.handle, interaction.single?.rotation ?? 0);
			case "rotating":
				return ROTATE_CURSOR;
			case "draggingArrowHandle":
			case "brushing":
				return "crosshair";
		}
		if (interaction.type === "pressing") return "pointer";
		if (editor.spaceHeld) return "grab";
		if (hoveredHit) return hoveredHit.cursor;
		const control = editor.hoveredTransformControl;
		if (control?.kind === "resize")
			return resizeCursorForHandle(control.handle, editor.selectionTransform?.frame.rotation ?? 0);
		if (control?.kind === "rotate") return ROTATE_CURSOR;
		const hovered = editor.hoverId ? editor.itemById(editor.hoverId) : null;
		if (editor.tool === "play") return hovered ? "grab" : "default";
		if (hovered && (editor.tool === "select" || editor.tool === "hand") && opensOnTap(hovered)) return "pointer";
		if (editor.tool === "hand") return hovered && editor.handPicks(editor.pointerType) ? "pointer" : "grab";
		if (isCreationBoardTool(editor.tool)) return "crosshair";
		return "default";
	}

	// One callback per frame: resize, sync or scripts, card ticks, render, so input draws in the frame it lands.
	function requestFrame(work: number) {
		if (!active || disposed) return;
		frameWork |= work;
		if (!frameHandle && !inFrame) {
			chained = false;
			frameHandle = requestAnimationFrame(runFrame);
		}
	}

	function cancelFrames() {
		cancelAnimationFrame(frameHandle);
		frameHandle = 0;
		frameWork = 0;
		if (cardTickTimer !== null) clearTimeout(cardTickTimer);
		cardTickTimer = null;
	}

	function runFrame(now: number) {
		frameHandle = 0;
		if (!app) return;
		const start = performance.now();
		let work = frameWork;
		frameWork = 0;
		inFrame = true;
		try {
			const camera = renderCamera();
			const moving = editor.gestureActive || !frameCamera || camera.x !== frameCamera.x || camera.y !== frameCamera.y || camera.zoom !== frameCamera.zoom;
			frameCamera = camera;
			clock.begin(now, { moving, chained });
			if (work & FRAME_RESIZE && !applyResize()) work &= ~FRAME_RESIZE;
			const synced = Boolean(work & (FRAME_SYNC | FRAME_RESIZE));
			if (synced) sync();
			else if (work & FRAME_SCRIPTS) {
				syncScripts();
				if (shaders?.active) {
					shaders.sync(camera, surface);
					work |= FRAME_RENDER;
				}
				if (scripts.animated || shaders?.animated) frameWork |= FRAME_SCRIPTS;
			}
			if (work & FRAME_CARDS && !synced && scene) {
				const next = scene.tick(performance.now());
				work |= FRAME_RENDER;
				if (next !== null) scheduleCardTick(next);
			}
			if ((work | frameWork) & (FRAME_RENDER | FRAME_MOTION)) {
				if (moving || ((work | frameWork) & ~FRAME_MOTION) || depth?.riding) groundStale = true;
				frameWork &= ~(FRAME_RENDER | FRAME_MOTION);
				if (bursts?.tick(now, camera.zoom)) frameWork |= FRAME_RENDER;
				const modelWait = models.tick(now, camera.zoom);
				if (modelWait === 0) frameWork |= FRAME_RENDER;
				else if (modelWait !== null) scheduleCardTick(modelWait);
				shaders?.prepare();
				prepareDepth(camera, modelWait === 0);
				if (drawGround(camera, groundStale)) groundStale = false;
				placeWorld(camera);
				app.render();
				if (app.canvas.style.visibility) app.canvas.style.visibility = "";
			}
		} finally {
			inFrame = false;
			frameTimes[frameCount++ % FRAME_SAMPLES] = performance.now() - start;
			if (frameWork && active && !disposed) {
				chained = true;
				frameHandle = requestAnimationFrame(runFrame);
			}
		}
	}

	function waitingCards(): number {
		if (!scene || surface.width === 0) return 0;
		const view = boardViewRect(renderCamera(), surface);
		let waiting = 0;
		for (const id of scene.liveIds()) {
			const item = editor.scene.get(id);
			const key = item && assets.assetKey(item);
			if (key && !assets.hasError(key) && !assets.getTexture(key) && rectsIntersect(itemBounds(item.frame), view)) waiting += 1;
		}
		return waiting;
	}

	function frameStats() {
		const samples = Array.from(frameTimes.subarray(0, Math.min(frameCount, FRAME_SAMPLES))).sort((a, b) => a - b);
		const at = (ratio: number) => samples[Math.min(samples.length - 1, Math.floor(samples.length * ratio))] ?? 0;
		return { p50: at(0.5), p95: at(0.95), max: samples.at(-1) ?? 0 };
	}

	function projectedOutline(renderScene: BoardScene, camera: BoardViewport) {
		const projection = boardProjection(camera, surface);
		return (id: string) => depth?.outline(renderScene, id, projection) ?? null;
	}

	function prepareDepth(camera: BoardViewport, modelsMoving: boolean) {
		const drawn = scene?.takeTouched() ?? NO_IDS;
		if (!depth || !app) return;
		if (editor.document !== depthDocument) {
			depthDocument = editor.document;
			if (boardDocumentUsesDepth(editor.document)) depth.warm();
		}
		const unseen = depth.active
			? [...(shaders?.animated ? scripts.shaderOwners().flatMap((owner) => (owner.root ? [] : [owner.id])) : []), ...(modelsMoving ? live.running : [])]
			: [];
		const touched = unseen.length ? new Set([...drawn, ...unseen]) : drawn;
		depth.prepare({ scene: editor.scene, projection: boardProjection(camera, surface), resolution: app.renderer.resolution, touched, visible: visibleIds() });
	}

	function scheduleRender() {
		requestFrame(FRAME_RENDER);
	}

	function scheduleTick() {
		requestFrame(FRAME_SYNC);
	}

	function scheduleScriptTick() {
		requestFrame(FRAME_SCRIPTS);
	}

	function resize() {
		requestFrame(FRAME_RESIZE);
	}

	// Draw before paint so a resized canvas never shows its stale buffer stretched.
	function flushResize() {
		if (!active || disposed) return;
		cancelAnimationFrame(frameHandle);
		frameWork |= FRAME_RESIZE;
		chained = false;
		runFrame(performance.now());
		chained = false;
	}

	function scheduleCardTick(wait: number) {
		if (!active || disposed) return;
		const due = performance.now() + wait;
		if (frameWork & FRAME_CARDS || (cardTickTimer !== null && cardTickDue <= due)) return;
		if (cardTickTimer !== null) clearTimeout(cardTickTimer);
		cardTickTimer = null;
		if (wait > 0) {
			cardTickDue = due;
			cardTickTimer = setTimeout(() => {
				cardTickTimer = null;
				requestFrame(FRAME_CARDS);
			}, wait);
			return;
		}
		requestFrame(FRAME_CARDS);
	}

	function schedulePrefetch(camera: BoardViewport, context: BoardRenderContext) {
		const margin = assets.prefetch ? (options.prefetch ?? device.prefetch) : 0;
		if (margin <= 0 || surface.width === 0 || surface.height === 0) return;
		const key = `${camera.x}|${camera.y}|${camera.zoom}|${surface.width}|${surface.height}|${editor.structureVersion}`;
		if (key === prefetchKey) return;
		prefetchKey = key;
		prefetchContext = context;
		prefetchMovedAt = performance.now();
		if (!cancelPrefetch) awaitRest(margin, PREFETCH_REST_MS);
	}

	function awaitRest(margin: number, delay: number) {
		cancelPrefetch = scheduleBoardIdle(() => {
			cancelPrefetch = null;
			const remaining = PREFETCH_REST_MS - (performance.now() - prefetchMovedAt);
			if (remaining > 0) awaitRest(margin, remaining);
			else if (prefetchContext) prefetch(margin, prefetchContext);
		}, delay);
	}

	function stopPrefetch() {
		cancelPrefetch?.();
		cancelPrefetch = null;
		prefetchKey = "";
		prefetchContext = null;
		around = [];
		ahead = [];
		cues = [];
		lookedAheadAt = Number.NEGATIVE_INFINITY;
		assets.prefetch?.([]);
	}

	function reportPlayback(playback: BoardPlaybackSnapshot | null, time: number | null, now: number) {
		if (!presence) return;
		const shared = editor.playhead ? null : playback;
		if (!shared) {
			if (reported !== null) presence.setPlayback(null);
			reported = null;
			return;
		}
		if (shared.commandId === reported && now - reportedAt < REPORT_MS) return;
		reported = shared.commandId;
		reportedAt = now;
		const due = time === null ? [] : cues.flatMap((cue) => (cue.kind === "audio" && cue.at <= time + READY_AHEAD_MS ? [cue.id] : []));
		const pending = waitingCards() + media.waiting(due) + scripts.booting() + preloading;
		presence.setPlayback({
			commandId: shared.commandId,
			ready: pending === 0 && !scene?.settling,
			pending,
			following: !(cameraDirected && editor.cameraPolicy === "free"),
			muted: media.muted || media.blocked,
			late,
		});
	}

	async function preload(images: BoardScriptPreload[]): Promise<{ loaded: number; failed: number }> {
		const view = boardViewRect(renderCamera(), surface);
		const scale = textureScale();
		const items = images.map(({ src, width = view.width, height = view.height }, index) => {
			const fit = view.width > 0 && view.height > 0 ? Math.min(1, view.width / width, view.height / height) : 1;
			return { id: `preload:${index}`, type: "image", props: { src }, frame: { x: 0, y: 0, width: width * fit, height: height * fit, rotation: 0 } } as unknown as BoardSceneItem;
		});
		if (preloading + items.length > BOARD_SCRIPT_PRELOAD_MAX) throw new Error(`preload() holds at most ${BOARD_SCRIPT_PRELOAD_MAX} images at a time.`);
		preloading += items.length;
		try {
			return await assets.withTextures(
				items,
				(textures) => {
					const loaded = items.filter((item) => textures.has(assets.assetKey(item) ?? "")).length;
					return { loaded, failed: items.length - loaded };
				},
				{ edge: (item) => boardTextureEdge(item, scale), timeoutMs: PRELOAD_TIMEOUT_MS },
			);
		} finally {
			preloading -= items.length;
		}
	}

	function pushPrefetch() {
		assets.prefetch?.(ahead.length ? [...ahead, ...around] : around);
	}

	function lookAhead(playback: BoardPlaybackSnapshot | null, now: number, wall: number) {
		const command = playback?.commandId ?? null;
		if (now - lookedAheadAt < LOOKAHEAD_REFRESH_MS && command === lookedAheadCommand) return;
		lookedAheadAt = now;
		lookedAheadCommand = command;
		const live = editor.playhead ? null : playback;
		const prefetching = Boolean(assets.prefetch) && (options.prefetch ?? device.prefetch) > 0;
		cues = player.cues(editor.document, live, wall, prefetching);
		if (!prefetching) return;
		const frames = live ? player.ahead(editor.document, live, wall) : [];
		const next = frames.length
			? boardLookaheadPrefetch(frames, (id) => editor.scene.get(id), (frame) => {
					const camera = editor.cameraPolicy === "follow" && Object.keys(frame.camera).length > 0 ? followCamera(frame.camera, frame, editor.scene) : renderCamera();
					return camera.zoom * nearest(camera) * (app?.renderer.resolution ?? 1);
				})
			: [];
		if (next.length === 0 && ahead.length === 0) return;
		ahead = next;
		pushPrefetch();
	}

	function prefetch(margin: number, context: BoardRenderContext) {
		if (!scene || !active || disposed) return;
		if (editor.gestureActive) {
			prefetchKey = "";
			return;
		}
		const camera = renderCamera();
		const view = boardViewRect(camera, surface);
		const culled = stableCullRect(view);
		const padX = view.width * margin;
		const padY = view.height * margin;
		const ring = { x: culled.x - padX, y: culled.y - padY, width: culled.width + padX * 2, height: culled.height + padY * 2 };
		const centerX = view.x + view.width / 2;
		const centerY = view.y + view.height / 2;
		const lod = currentLod();
		const scale = textureScale();
		const wanted: Array<{ item: BoardSceneItem; edge: number; distance: number }> = [];
		for (const id of editor.idsInRect(ring)) {
			const item = editor.scene.get(id);
			if (!item || rectsIntersect(itemBounds(item.frame), culled)) continue;
			const renderer = resolveRenderer(item, context);
			if (renderer.renderFar && boardLodRatio(renderer, boardLodSize(renderer, item), camera.zoom, lod, item) < 1) continue;
			const { frame } = item;
			const distance = (frame.x + frame.width / 2 - centerX) ** 2 + (frame.y + frame.height / 2 - centerY) ** 2;
			wanted.push({ item, edge: Math.min(boardTextureEdge(item, scale), MEDIA_VARIANT_MAX), distance });
		}
		wanted.sort((a, b) => a.distance - b.distance);
		around = wanted.slice(0, PREFETCH_LIMIT);
		pushPrefetch();
	}

	function syncScripts() {
		scripts.sync({ camera: renderCamera(), surface, safeRect: options.safeRect?.(), visibleIds: visibleIds() });
	}

	const unworld = new Matrix();
	let screens: { scene: BoardScene | null; ids: ReadonlySet<string> } = { scene: null, ids: NO_IDS };
	function screenRoots(renderScene: BoardScene, level: boolean): ReadonlySet<string> {
		if (level) return NO_IDS;
		if (screens.scene !== renderScene) {
			const ids = renderScene.items.filter((item) => isBoardScriptScreenRoot(item.id)).map((item) => item.id);
			screens = { scene: renderScene, ids: ids.length || screens.ids.size ? new Set(ids) : NO_IDS };
		}
		return screens.ids;
	}

	let elevation: { lifted: ReadonlySet<string>; screens: ReadonlySet<string>; ids: ReadonlySet<string> } = { lifted: NO_IDS, screens: NO_IDS, ids: NO_IDS };
	function elevatedIds(renderScene: BoardScene, level: boolean): ReadonlySet<string> {
		const lifted = depth?.elevated(renderScene) ?? NO_IDS;
		const held = screenRoots(renderScene, level);
		if (elevation.lifted !== lifted || elevation.screens !== held)
			elevation = { lifted, screens: held, ids: held.size ? new Set([...lifted, ...held]) : lifted };
		return elevation.ids;
	}

	function placeWorld(camera: BoardViewport) {
		if (!world || !depthLayer || !hud) return;
		if (isBoardViewLevel(camera)) {
			world.pivot.set(0, 0);
			world.rotation = 0;
			world.position.set(camera.x, camera.y);
		} else {
			const center = boardViewCenter(camera, surface);
			world.pivot.set(center.x, center.y);
			world.rotation = (-boardViewBearing(camera) * Math.PI) / 180;
			world.position.set(surface.width / 2, surface.height / 2);
		}
		world.scale.set(camera.zoom);
		hud.position.set(camera.x, camera.y);
		hud.scale.set(camera.zoom);
		if (depthLayer.parent !== world) return depthLayer.setFromMatrix(Matrix.IDENTITY);
		world.updateLocalTransform();
		depthLayer.setFromMatrix(unworld.copyFrom(world.localTransform).invert());
	}

	function arrange(pitched: boolean) {
		if (!app || !world || !ground || !depthLayer || !bursts || !overlay || grounded === pitched) return;
		grounded = pitched;
		if (pitched) {
			world.removeChild(ground);
			ground.addChild(bursts.container, overlay);
			app.stage.addChild(depthLayer);
		} else {
			world.addChildAt(ground, 0);
			world.addChild(depthLayer, bursts.container, overlay);
		}
	}

	function drawGround(camera: BoardViewport, stale: boolean): boolean {
		const pitched = Boolean(depth && ground && app && isBoardViewPitched(camera));
		if (!pitched) {
			depth?.ground(null);
			arrange(false);
			return true;
		}
		arrange(true);
		if (!stale) return true;
		const renderer = app as Application;
		const resolution = renderer.renderer.resolution;
		const background = options.transparent ? null : ([...renderer.renderer.background.colorRgba.slice(0, 3), 1] as [number, number, number, number]);
		const drawn = depth?.ground(ground, {
			density: resolution,
			maxPixels: surface.width * surface.height * resolution * resolution * GROUND_PIXELS,
			maxEdge: device.tier === "low" ? 2048 : 4096,
			background,
		});
		if (!drawn) arrange(false);
		return Boolean(drawn);
	}

	let opening: number | null | undefined;
	let openingTimer: ReturnType<typeof setTimeout> | null = null;
	function holdFirstScreen(): boolean {
		if (opening === null) return false;
		const now = performance.now();
		if (opening === undefined) {
			if (!editor.readonly && editor.tool !== "play") {
				opening = null;
				return false;
			}
			opening = now + FIRST_SCREEN_MS;
			openingTimer = setTimeout(scheduleTick, FIRST_SCREEN_MS);
		}
		const ids = visibleIds();
		if (now < opening && (!ids || depth?.loading(editor.scene, ids) || scripts.booting(ids) > 0)) {
			player.hold();
			return true;
		}
		opening = null;
		player.reset();
		return false;
	}

	function sync() {
		if (!app || !world || !scene || !overlay) return;
		const current = theme();
		// The script host has to exist before the first screen asks which scripts are still booting.
		scripts.update();
		scripts.hold(holdFirstScreen());
		player.enter(editor.consumeRecentlyAdded(), editor.document);
		const playback = options.playback?.() ?? null;
		if (playback && playback.playbackId !== playbackId) {
			playbackId = playback.playbackId;
			late = 0;
			editor.setCameraPolicy("follow");
		}
		const now = performance.now();
		const wall = timeline.at(now);
		const frame = player.frame(editor.document, playback, now, wall, editor.playhead?.animationId ?? null);
		lookAhead(playback, now, wall);
		const previews = previewItems();
		const moving = new Map<string, BoardItem>(previews);
		for (const [id, item] of frame.items) moving.set(id, item);
		editor.setPlayedItems(moving);
		const animationId = editor.playhead?.animationId ?? (frame.playbackTime !== null ? playback?.animationId : null) ?? null;
		if (animationId && (effectDocument !== editor.document || effectAnimation !== animationId)) {
			effectDocument = editor.document;
			effectAnimation = animationId;
			effectSampler = createBoardAnimationSampler(editor.document, animationId);
		}
		if (editor.playhead && effectSampler) {
			const { evaluation } = effectSampler.at(editor.playhead.time);
			frame.camera = evaluation.camera;
			frame.cameraViewport = evaluation.cameraViewport;
			frame.scripts = evaluation.scripts.size ? new Map([...frame.scripts, ...evaluation.scripts]) : frame.scripts;
			frame.time = editor.playhead.time;
		}
		scripts.animate(frame.scripts);
		const directing = scripts.camera();
		const override = directing ? { ...frame.camera, ...directing } : frame.camera;
		const steered = Object.keys(override).length > 0;
		const follows = editor.cameraPolicy === "follow" && steered;
		if (!editor.playhead) shotBase = null;
		if (follows || !shotBase) shotBase = editor.camera;
		const area = shotArea(override);
		const framed = steered && (follows || editor.playhead) ? followCamera(override, frame, editor.scene, shotBase, area) : null;
		playbackCamera = follows ? framed : null;
		const viewport = frame.cameraViewport ?? BOARD_CAMERA_VIEWPORT;
		shot = editor.playhead && framed && isBoardViewLevel(framed) ? boardCameraShot({ ...framed, x: framed.x - area.x, y: framed.y - area.y }, area, viewport) : null;
		editor.followCamera(playbackCamera, { settle: directed });
		directed = Boolean(directing) && follows;
		if (steered !== cameraDirected) {
			cameraDirected = steered;
			notifyCamera();
		}
		const camera = renderCamera();
		const level = isBoardViewLevel(camera);
		const projection = level ? null : boardProjection(camera, surface);
		scripts.compose(camera, moving.size > 0, projection ? (point) => pointToWorld(projection.project(point.x, point.y), camera) : undefined, shotOnScreen(camera, viewport, follows ? area : null));

		syncBackdrop(current, camera);
		const renderScene = editor.scene;
		atmosphere?.sync(editor.settings.atmosphere, { width: app.screen.width, height: app.screen.height, density: app.renderer.resolution });

		const ids = visibleIds();
		const center = boardViewCenter(camera, surface);
		const focus = loadFocus(center, camera);
		assets.focus(focus);
		modelLoader.focus(focus);
		adoptArrivals();
		if (toned.size > 0) {
			scene?.repaintFar(toned, assets.assetKey);
			toned.clear();
		}
		textResolution.update(textureScale());
		const skew = media.sync({
			media: boardTimedMedia(renderScene, timedMediaIds()),
			loops: syncLive(ids, camera, renderScene),
			cues,
			now: wall,
			scrubbing: editor.playhead !== null,
			onScreen: (id) => (ids ? ids.has(id) : true),
		});
		timeline.lead(skew, playback?.status === "playing" ? playback.commandId : null, wall - lastWall);
		lastWall = wall;
		syncModels(renderScene, camera);
		const context = renderContext(current, renderScene, frame.time);
		lastContext = context;
		if (animationId && effectSampler) {
			context.time = editor.playhead?.time ?? frame.time;
			const sampler = effectSampler;
			context.frameAt = sampler.frameAt;
		}
		const pinnedIds = new Set(editor.selection);
		if (depth) for (const id of depth.pinned(renderScene)) pinnedIds.add(id);
		for (const item of renderScene.items) {
			if (item.type === "effect" && item.props.kind === "trail" && renderScene.opacity(item.id) > 0) pinnedIds.add(item.id);
		}
		for (const id of previews.keys()) pinnedIds.add(id);
		for (const id of scripts.moving()) if (!ids || ids.has(id)) pinnedIds.add(id);
		if (editor.editingId) pinnedIds.add(editor.editingId);
		if (editor.editingId !== shownEditingId) {
			for (const id of [shownEditingId, editor.editingId]) if (id) staleIds.add(id);
			shownEditingId = editor.editingId;
		}
		for (const id of frame.items.keys()) {
			pinnedIds.add(id);
			for (const child of renderScene.descendants(id)) pinnedIds.add(child);
			for (const binder of renderScene.binders(id)) pinnedIds.add(binder);
		}
		scene.sync({
			items: renderScene.items,
			strokes: liveStrokes(),
			scene: renderScene,
			context,
			getItem: (id) => renderScene.get(id) ?? null,
			visibleIds: ids,
			pinnedIds,
			globalSig: [cardEpoch, current.key, fontEpoch].join("|"),
			staleIds,
			structureVersion: editor.structureVersion,
			gestureActive: editor.gestureActive && editor.interaction.type !== "panning",
			focus: center,
			view: ids ? cullView(camera) : undefined,
			lod: currentLod(),
			budget: clock,
			elevated: elevatedIds(renderScene, level),
		});
		for (const id of screenRoots(renderScene, level)) {
			const held = scene.elevatedHost(id);
			if (held && held.parent !== hud) hud?.addChild(held);
		}
		staleIds.clear();
		views.sync({
			ids,
			scene: renderScene,
			camera,
			surface,
			selection: context.selectedIds,
			enteredId: editor.enteredId,
			resolution: context.textResolution,
			live: (id) => Boolean(scene?.getNode(id)),
			running: (id) => live.running.has(id),
		});
		scene.syncViews(views.textures);
		syncSampling(renderScene);
		schedulePrefetch(camera, context);
		if (scene.liveVersion !== liveVersion) {
			liveVersion = scene.liveVersion;
			options.onLiveChange?.(scene.liveIds());
		}
		adoptNaturalSizes();
		covers?.sync();
		if (learned.size) {
			editor.adoptModelFacts([...learned].map(([id, update]) => ({ id, ...update })));
			learned.clear();
		}
		scheduleRefine();
		syncScripts();
		shaders?.sync(camera, surface);

		drawInteraction();

		const nextCursor = cursorFor();
		if (nextCursor !== cursor) host.style.cursor = cursor = nextCursor;

		reportPlayback(playback, frame.playbackTime, now);
		scheduleRender();
		if (frame.running || scene.animated) scheduleTick();
		if (scripts.animated || shaders?.animated) scheduleScriptTick();
		const cardWait = scene.tick(performance.now());
		if (cardWait !== null) scheduleCardTick(cardWait);
	}

	function applyResize(): boolean {
		if (!app) return false;
		const size = { width: host.clientWidth, height: host.clientHeight };
		if (size.width <= 0 || size.height <= 0) return false;
		const density = host.ownerDocument.defaultView?.devicePixelRatio ?? 1;
		const canvas = boardCanvasSize(canvasBox, size, density, device.canvasPixels);
		if (canvas.width !== canvasSize.width || canvas.height !== canvasSize.height || canvas.resolution !== canvasSize.resolution) {
			app.renderer.resize(canvas.width, canvas.height, canvas.resolution);
			canvasSize = canvas;
		}
		if (size.width !== surface.width || size.height !== surface.height) {
			surface = size;
			editor.surfaceSize = surface;
			options.onSurfaceChange?.(surface);
		}
		return true;
	}

	const localPoint = (x: number, y: number) => elementClientToLocal(host)(x, y);
	const inViews = (event: Event) => event.target instanceof Node && views.element.contains(event.target);

	const liftOffsets = new Map<number, { x: number; y: number }>();
	function liftedPoint(screen: ScreenPoint): WorldPoint | null {
		editor.setPickScope(null);
		const held = screenLayerAt(screen);
		if (held) return held;
		if (!depth?.active) return null;
		const hit = depth.unproject(editor.scene, screen);
		if (hit) {
			const subtree = new Set([hit.id, ...editor.scene.descendants(hit.id)]);
			editor.setPickScope((id) => subtree.has(id));
			return hit.world;
		}
		if (depth.elevated(editor.scene).size) editor.setPickScope((id) => !boardDepthRootOf(editor.scene, id));
		return null;
	}

	function screenLayerAt(screen: ScreenPoint): WorldPoint | null {
		const camera = renderCamera();
		const roots = screenRoots(editor.scene, isBoardViewLevel(camera));
		if (!roots.size) return null;
		const point = pointToWorld(screen, camera);
		const layer = new Set<string>();
		for (const root of roots) for (const id of [root, ...editor.scene.descendants(root)]) layer.add(id);
		for (const id of layer) {
			const item = editor.scene.get(id);
			if (item && !roots.has(id) && frameContainsPoint(item.frame, point)) {
				editor.setPickScope((candidate) => layer.has(candidate));
				return point;
			}
		}
		return null;
	}

	function toInput(event: PointerEvent): BoardPointerEvent {
		const input = toBoardPointerEvent(event, host, groundPoint, event.type === "pointermove" && editor.interaction.type === "drawing");
		const ends = event.type === "pointerup" || event.type === "pointercancel" || event.type === "lostpointercapture";
		const held = event.type === "pointerdown" ? undefined : liftOffsets.get(event.pointerId);
		if (held && (event.buttons !== 0 || ends)) {
			if (ends) liftOffsets.delete(event.pointerId);
			editor.setPickScope(null);
			return shiftInput(input, held.x, held.y);
		}
		liftOffsets.delete(event.pointerId);
		const lifted = liftedPoint(input.screen);
		const dx = lifted ? lifted.x - input.world.x : 0;
		const dy = lifted ? lifted.y - input.world.y : 0;
		if (event.type === "pointerdown" && (depth?.active || lifted)) liftOffsets.set(event.pointerId, { x: dx, y: dy });
		return lifted ? shiftInput(input, dx, dy) : input;
	}

	function shiftInput(input: BoardPointerEvent, dx: number, dy: number): BoardPointerEvent {
		if (!dx && !dy) return input;
		return {
			...input,
			world: worldPoint(input.world.x + dx, input.world.y + dy),
			...(input.samples ? { samples: input.samples.map((sample) => ({ ...sample, world: worldPoint(sample.world.x + dx, sample.world.y + dy) })) } : {}),
		};
	}

	function unlockGesture() {
		senses.unlock();
		media.unlock();
	}

	function scriptKey(event: KeyboardEvent): boolean {
		if (event.type === "keydown") unlockGesture();
		const { type, key, shiftKey, altKey, ctrlKey, metaKey } = event;
		return scripts.key({ type, key, shiftKey, altKey, ctrlKey, metaKey });
	}

	function handleScriptKey(event: KeyboardEvent) {
		if (event.target === host && scriptKey(event)) event.stopPropagation();
	}

	const pointers = createBoardPointerGestures(host, { move: routePointerMove, end: handlePointerUp });

	function shareCursor(phase: BoardStagePointerPhase, event: PointerEvent, input: BoardPointerEvent) {
		if (!presence) return;
		const gone = phase === "leave" || (phase === "up" && (event.type === "pointercancel" || event.pointerType !== "mouse"));
		const pointerType = event.pointerType === "pen" || event.pointerType === "touch" ? event.pointerType : "mouse";
		presence.setCursor(gone ? null : { x: input.world.x, y: input.world.y, pointerType, pressed: event.buttons !== 0 });
	}

	function handlePointerDown(event: PointerEvent) {
		if (!active || inViews(event)) return;
		if (event.pointerType === "mouse") unlockGesture();
		lastPointerType = event.pointerType;
		if (event.button === 2) return;
		const input = toInput(event);
		shareCursor("down", event, input);
		if (models.pointer("down", input)) {
			event.preventDefault();
			pointers.start(event);
			setModelCursor("grabbing");
			return;
		}
		const script = scripts.pointer("down", input);
		if (script) host.focus({ preventScroll: true });
		if (script === "capture") {
			pointers.start(event);
			return;
		}
		if (options.onPointer?.("down", event, input) === false) {
			if (script === "tap") scripts.pointer("up", { ...input, cancelled: true });
			return;
		}
		pointers.start(event);
		taps.down(event);
		autoPan.begin(event);
		releaseKey();
		if (script === "tap") {
			event.preventDefault();
			return;
		}
		if (pressKey(event, input)) return;
		editor.pointerDown(input);
		// The text editor opens on release; keep the browser's default press focus from closing it.
		if (editor.interaction.type === "creatingText") event.preventDefault();
		if (holdable(event)) longPress.start(event);
		else longPress.cancel();
	}

	function holdable(event: PointerEvent): boolean {
		if (!isTouchLikePointer(event.pointerType) || editor.tool === "play" || (editor.readonly && !options.onContextMenu)) return false;
		const interaction = editor.interaction;
		return (
			interaction.type === "pressing" ||
			interaction.type === "translating" ||
			interaction.type === "brushing" ||
			(interaction.type === "panning" && interaction.tapSelection !== null)
		);
	}

	function handleLongPress(press: BoardStagePress) {
		if (editor.pickUp()) {
			held = { pointerId: press.pointerId, menu: false };
			options.onFeedback?.("pickup");
			return;
		}
		if (!openMenu(press.clientX, press.clientY, press.pointerType)) return;
		editor.cancelPointerInteraction();
		held = { pointerId: press.pointerId, menu: true };
		options.onFeedback?.("menu");
	}

	function openMenu(clientX: number, clientY: number, pointerType: string): boolean {
		if (!options.onContextMenu) return false;
		const world = toWorldPoint(clientX, clientY);
		const item = editor.pickAt(world, pointerType) ?? editor.itemAt(world);
		if (options.onContextMenu({ item, world, clientX, clientY, pointerType }) === false) return false;
		if (editor.tool === "play") return true;
		if (!item) editor.clearSelection();
		else if (!editor.selection.includes(item.id)) editor.setSelection([item.id]);
		return true;
	}

	function pointerTypeOf(event: MouseEvent): string {
		return (event as Partial<PointerEvent>).pointerType || lastPointerType;
	}

	function handleContextMenu(event: MouseEvent) {
		if (!active || inViews(event)) return;
		const pointerType = pointerTypeOf(event);
		if (pointerType === "touch" || held) {
			event.preventDefault();
			return;
		}
		if (openMenu(event.clientX, event.clientY, pointerType)) event.preventDefault();
	}

	function handlePointerMove(event: PointerEvent) {
		if (!active || pointers.has(event.pointerId) || inViews(event)) return;
		routePointerMove(event);
	}

	function routePointerMove(event: PointerEvent) {
		const input = toInput(event);
		shareCursor("move", event, input);
		if (models.pointer("move", input)) return;
		setModelCursor(models.over(input.world) ? "grab" : "");
		const script = scripts.pointer("move", input);
		if (script === "capture") return;
		longPress.move(event);
		taps.move(event);
		if (options.onPointer?.("move", event, input) === false) return autoPan.stop();
		autoPan.move(event);
		if (script === "tap") return;
		if (keyPress?.input.pointerId === event.pointerId) {
			const { press } = keyPress;
			if (Math.hypot(event.clientX - press.clientX, event.clientY - press.clientY) <= boardDragSlop(event.pointerType)) return;
			releaseKey();
		}
		editor.pointerMove(input);
		hoverHit(input);
	}

	function handlePointerUp(event: PointerEvent) {
		if (active && event.pointerType !== "mouse" && event.type === "pointerup") unlockGesture();
		const input = toInput(event);
		shareCursor("up", event, input);
		if (models.pointer("up", input)) {
			setModelCursor(models.over(input.world) && event.pointerType === "mouse" ? "grab" : "");
			return settlePointer(event);
		}
		const script = scripts.pointer("up", input);
		if (script === "capture") return;
		longPress.end(event);
		autoPan.stop();
		if (options.onPointer?.("up", event, input) === false) {
			held = null;
			taps.cancel();
			return settlePointer(event);
		}
		if (script) {
			if (script === "click" && event.pointerType !== "mouse") ghostClicks.arm();
			taps.cancel();
			return settlePointer(event);
		}
		if (keyPress?.input.pointerId === event.pointerId) {
			if (!input.cancelled && keyPress.fire(event, input)) {
				keyPress = null;
				if (event.pointerType !== "mouse") ghostClicks.arm();
				taps.cancel();
				return settlePointer(event);
			}
			releaseKey();
		}
		const hold = held?.pointerId === event.pointerId ? held : null;
		if (hold) held = null;
		const interaction = editor.interaction;
		const releasedInPlace = hold && !hold.menu && interaction.type === "translating" && !interaction.moved;
		editor.pointerUp(input);
		if (hold && !input.cancelled) {
			if (hold.menu || (releasedInPlace && openMenu(event.clientX, event.clientY, event.pointerType))) ghostClicks.arm();
			else if (!releasedInPlace) options.onFeedback?.("drop");
		}
		taps.up(event, input.cancelled);
		settlePointer(event);
	}

	function settlePointer(event: PointerEvent) {
		if (event.type !== "pointercancel" && event.pointerType === "mouse") return;
		editor.pointerLeave();
		hoverHit(null);
	}

	function handlePointerLeave(event: PointerEvent) {
		if (event.buttons !== 0) return;
		const input = toInput(event);
		shareCursor("leave", event, input);
		scripts.pointer("leave", input);
		if (options.onPointer?.("leave", event, input) === false) return;
		editor.pointerLeave();
		hoverHit(null);
	}

	function openAt(point: WorldPoint, pointerType: string) {
		if (editor.frameView?.present) return;
		const item = editor.pickAt(point, pointerType);
		if (options.onDoubleClick?.(item, point) === true) return;
		if (editor.readonly || editor.tool === "play") {
			if (!playbackCamera) editor.toggleFrameAt(point);
			return;
		}
		if (item && editor.registry.capabilities(item).canEdit) {
			editor.editingId = item.id;
			return;
		}
		if (item && item.type !== "frame" && item.type !== "arrow") return;
		const label = editor.labelItemAt(point);
		if (label) editor.editingId = label.id;
		else if (!item) editor.beginTextDraft(point);
	}

	function handleDoubleClick(event: MouseEvent) {
		if (!active || inViews(event) || scripts.hovering) return;
		const pointerType = pointerTypeOf(event);
		if (isTouchLikePointer(pointerType)) return;
		const point = toWorldPoint(event.clientX, event.clientY);
		if (!models.home(point)) openAt(point, pointerType);
	}

	const wheel = createBoardWheel(host, editor, {
		views: views.element,
		active: () => active,
		busy: () => pointers.size > 0,
		// A trackpad pinch arrives as a ctrl-wheel with small deltas.
		capture: (event, deltaY) => models.wheel(event.ctrlKey || event.metaKey ? deltaY * 8 : deltaY, toWorldPoint(event.clientX, event.clientY)),
	});

	const listeners: Array<[string, (event: never) => void, AddEventListenerOptions?]> = [
		["keydown", handleScriptKey],
		["keyup", handleScriptKey],
		["pointerdown", handlePointerDown],
		["pointermove", handlePointerMove],
		["pointerleave", handlePointerLeave],
		["contextmenu", handleContextMenu],
		["dblclick", handleDoubleClick],
	];

	function burst(next: BoardBurst) {
		bursts?.add(next, performance.now(), reducedMotion());
		scheduleRender();
	}

	const stopEditor = editor.subscribe(LIVE_CHANNELS, scheduleTick);
	const presenceStops = presence
		? [
				presence.subscribe(scheduleTick),
				presence.onReaction(({ reaction, at }) => burst(boardReactionBurst(reaction, at, theme()))),
				presence.onBroadcast(({ owner, event, data, peer }) => scripts.receive(owner, event, data, boardScriptPeerInfo(peer, peerColor))),
			]
		: [];
	const stopPresence = () => {
		for (const stop of presenceStops) stop();
	};
	const stopActivations = editor.subscribeActivations((activation) => {
		const item = editor.itemById(activation.itemId);
		if (!item) return;
		if (activation.pointerType !== "mouse") ghostClicks.arm();
		if (!options.onActivate || options.onActivate(item, activation) === false) editor.setSelection([item.id]);
	});
	const stopFonts = onBoardTextFontsChange(() => {
		editor.relayoutText();
		fontEpoch += 1;
		scene?.redrawText();
		scheduleTick();
	});
	const stopAssets = assets.subscribe((key, change) => {
		if (change === "texture") arrivals.add(key);
		else {
			for (const id of scene?.holders(key) ?? []) staleIds.add(id);
			if (scene?.counts().far) toned.add(key);
		}
		scheduleTick();
	});
	const stopStills = covers
		? assets.subscribeModelStills((key, still) => {
				const shown = [...(scene?.holders(key) ?? [])].flatMap((id) => {
					const item = editor.itemById(id);
					return item && assets.assetKey(item) === key ? [item] : [];
				});
				covers.drawn(shown, still);
			})
		: null;
	const resizeObserver = new ResizeObserver((entries) => {
		const entry = entries[entries.length - 1];
		if (entry) canvasBox = measureBoardCanvasBox(entry, host.ownerDocument.defaultView?.devicePixelRatio ?? 1);
		flushResize();
	});

	const ready = (async () => {
		const instance = new Application();
		const density = host.ownerDocument.defaultView?.devicePixelRatio ?? 1;
		try {
			await instance.init({
				antialias: density < ANTIALIAS_MAX_DENSITY,
				backgroundAlpha: options.transparent ? 0 : 1,
				width: host.clientWidth,
				height: host.clientHeight,
				resolution: getBoardResolution({ width: host.clientWidth, height: host.clientHeight }, density, device.canvasPixels),
				autoStart: false,
			});
		} catch (error) {
			console.error("Board canvas failed to start", error);
			instance.destroy({ removeView: true });
			return false;
		}
		if (disposed) {
			instance.destroy({ removeView: true });
			return false;
		}
		app = instance;
		stopMaintenance = scheduleBoardMaintenance(instance.renderer);
		Object.assign(instance.canvas.style, {
			position: "relative",
			zIndex: "1",
			display: "block",
			width: "100%",
			height: "100%",
			touchAction: "none",
			visibility: "hidden",
		});
		host.insertBefore(instance.canvas, views.element);
		world = new Container({ isRenderGroup: true, label: "board-world" });
		const nodes = new Container({ isRenderGroup: true, label: "board-nodes" });
		overlay = new Graphics({ label: "board-interaction-overlay" });
		atmosphere = createBoardAtmosphereLayer();
		bursts = createBoardBursts();
		const shadersBelow = new Container({ label: "board-shaders-below" });
		const shadersAbove = new Container({ label: "board-shaders-above" });
		ground = new Container({ isRenderGroup: true, label: "board-ground" });
		ground.addChild(shadersBelow, nodes, shadersAbove);
		hud = new Container({ label: "board-screen-layers" });
		depthLayer = new Container({ label: "board-depth-layer" });
		depthLayer.addChild(hud, atmosphere.container);
		world.addChild(ground, depthLayer, bursts.container, overlay);
		instance.stage.addChild(world);
		scene = createBoardScene({ world: nodes, overlay, getRenderer: resolveRenderer, requestFrame: scheduleTick });
		depth = createBoardStageDepth({
			renderer: () => (app ? (app.renderer as unknown as Renderer) : null),
			layer: () => depthLayer,
			shadows: () => ground,
			host: (id) => scene?.elevatedHost(id) ?? null,
			parts: (id) => {
				const card = scene?.getNode(id)?.container;
				const group = scene?.frameGroup(id);
				if (group) return card && card.parent !== group ? [card, group] : [group];
				return card ? [card] : [];
			},
			bend: (id) => {
				const output = scripts.output(id);
				return output ? (output.bend ?? null) : undefined;
			},
			fault: (id, message) => scripts.host?.fault(id, message),
			frame: scheduleTick,
			animate: () => requestFrame(FRAME_MOTION),
			models: modelLoader,
			cover: (item) => {
				const key = assets.assetKey(item);
				return key ? assets.getTexture(key) : null;
			},
			loaded: (id, model) => {
				learnModel(id, model);
				scripts.modelLoaded(id);
			},
			reducedMotion,
			maxEdge: device.tier === "low" ? 1024 : undefined,
		});
		shaders = createBoardStageShaders({
			editor,
			renderer: instance.renderer,
			canvas: instance.canvas,
			scene,
			nodes,
			below: shadersBelow,
			above: shadersAbove,
			tier: device.tier,
			owners: () => scripts.shaderOwners(),
			fault: (id, message) => scripts.host?.fault(id, message),
			dark: () => theme().colorScheme === "dark",
			reducedMotion,
			color: (value) => (lastContext ? boardShaderColor(lastContext, value) : [1, 1, 1, 1]),
		});

		for (const [type, listener, listenerOptions] of listeners)
			host.addEventListener(type, listener as EventListener, listenerOptions);
		try {
			resizeObserver.observe(instance.canvas, { box: "device-pixel-content-box" });
		} catch {
			resizeObserver.observe(instance.canvas);
		}
		const window = host.ownerDocument.defaultView;
		if (window) stopDensity = observeDisplayDensity(window, resize);
		resize();
		return true;
	})();

	motion?.addEventListener("change", scheduleTick);
	return {
		ready,
		get renderer() {
			return app ? (app.renderer as unknown as Renderer) : null;
		},
		get camera() {
			return renderCamera();
		},
		get theme() {
			return theme();
		},
		viewTextures: views.textures,
		setScriptsPaused(paused) {
			if (paused === scripts.paused) return;
			scripts.setPaused(paused);
			scheduleTick();
		},
		resetScripts: (id) => {
			if (id) shaders?.restart(id);
			scripts.reset(id);
		},
		invalidateScript: (path) => scripts.invalidate(path),
		scriptOutput: (id) => scripts.output(id),
		snapshotScripts: () => scripts.snapshot(),
		restoreScript: (id, snapshot) => scripts.restore(id, snapshot),
		subscribeScripts(listener) {
			const stop = scripts.subscribe(listener);
			scriptListeners.add(listener);
			return () => {
				stop();
				scriptListeners.delete(listener);
			};
		},
		get cameraDirected() {
			return cameraDirected;
		},
		scriptError: (id) => scripts.error(id),
		setActive(next) {
			if (active === next) return;
			active = next;
			presence?.setActive(next);
			syncSenses();
			if (!active) {
				pointers.cancel();
				longPress.cancel();
				taps.cancel();
				autoPan.stop();
				keyPress = null;
				held = null;
				stopMarch();
				stopRefine();
				scripts.cancelPointers();
				scripts.flush();
				cancelFrames();
				stopPrefetch();
				media.pause();
				return;
			}
			player.reset();
			scripts.resume();
			resize();
		},
		invalidate(invalidation) {
			if (invalidation?.cards) {
				cardEpoch += 1;
			}
			for (const id of invalidation?.items ?? []) staleIds.add(id);
			scheduleTick();
		},
		isMaterialized: (id) => Boolean(scene?.getNode(id)),
		setRunning(id, running) {
			live.override(id, running);
			scheduleTick();
		},
		stats() {
			const { textures, cooling, bytes, loading, prefetching } = assets.stats();
			return {
				...(scene?.counts() ?? { live: 0, far: 0 }),
				textures,
				cooling,
				textureBytes: bytes,
				loading: loading ?? 0,
				prefetching: prefetching ?? 0,
				waiting: waitingCards(),
				settling: scene?.settling ?? false,
				frame: frameStats(),
				interval: clock.interval,
				views: views.stats(),
			};
		},
		toWorld: (clientX, clientY) => groundPoint(localPoint(clientX, clientY)),
		senses: {
			get wanted() {
				return senses.wanted;
			},
			get states() {
				return senses.states;
			},
			refresh: () => senses.refresh(),
			unlock: () => senses.unlock(),
			subscribe(listener) {
				senseListeners.add(listener);
				return () => senseListeners.delete(listener);
			},
		},
		key(event) {
			if (!scriptKey(event)) return false;
			event.preventDefault();
			return true;
		},
		model: {
			key(event) {
				if (event.metaKey || event.ctrlKey || event.altKey || !models.key(event.key)) return false;
				event.preventDefault();
				return true;
			},
			get view() {
				return models.view;
			},
		},
		whenGesture: (run) => senses.whenGesture(run),
		recordInputs: (onFull) => scripts.record(onFull),
		media: {
			get blocked() {
				return media.blocked;
			},
			get muted() {
				return media.muted;
			},
			setMuted: (muted) => media.setMuted(muted),
			unlock: () => media.unlock(),
			subscribe: (listener) => media.subscribe(listener),
		},
		burst,
		loadModels: (items) => loadBoardObjectModels(items, options.source, { signal: AbortSignal.timeout(60_000), maxBytes: device.modelBytes }),
		destroy() {
			disposed = true;
			motion?.removeEventListener("change", scheduleTick);
			stopPresence();
			if (reported !== null) presence?.setPlayback(null);
			if (liveTimer !== null) clearTimeout(liveTimer);
			if (openingTimer !== null) clearTimeout(openingTimer);
			pointers.cancel();
			stopMarch();
			stopRefine();
			sampling.destroy();
			textResolution.dispose();
			stopMaintenance?.();
			stopDensity?.();
			stopEditor();
			stopActivations();
			longPress.cancel();
			taps.cancel();
			autoPan.stop();
			wheel.destroy();
			ghostClicks.dispose();
			stopFonts();
			stopAssets();
			stopStills?.();
			covers?.destroy();
			resizeObserver.disconnect();
			cancelFrames();
			stopPrefetch();
			for (const [type, listener] of listeners) host.removeEventListener(type, listener as EventListener);
			editor.setPlayedItems(new Map());
			editor.setScriptItems(new Map());
			shaders?.destroy();
			depth?.destroy();
			depth = null;
			shaders = null;
			scene?.destroy(renderContext(theme(), editor.scene, 0));
			scene = null;
			scripts.destroy();
			models.destroy();
			modelLoader.destroy();
			senses.destroy();
			senseListeners.clear();
			scriptListeners.clear();
			media.destroy();
			backdrop?.destroy();
			backdrop = null;
			atmosphere = null;
			bursts = null;
			views.destroy();
			if (ground && !ground.parent) ground.destroy({ children: true });
			world = null;
			ground = null;
			hud = null;
			depthLayer = null;
			overlay = null;
			app?.destroy({ removeView: true });
			app = null;
		},
	};
}

function sameIdSet(a: ReadonlySet<string>, b: ReadonlySet<string>): boolean {
	if (a.size !== b.size) return false;
	for (const id of a) if (!b.has(id)) return false;
	return true;
}
