<script lang="ts">
import {
	type BoardPatch,
	type BoardPlaybackCommand,
	type BoardPlaybackSnapshot,
	isBoardPath,
} from "@cohub/protocol";
import { buildAppNavigationOpenMessage } from "@cohub/protocol/app-navigation";
import type { BoardReaction } from "@cohub/protocol/realtime";
import {
	type BoardCameraState,
	type BoardLaunch,
	type BoardMediaItemKind,
	type BoardSceneItem,
	boardItemOrigin,
	boardModelFormat,
	boardOriginKey,
	boardTaskCardSize,
	createMediaBoardItem,
	createTaskResultItems,
	featuredTaskArtifact,
	formatBoardLaunch,
	inferBoardMediaKind,
	isBoardModelItem,
	isBoardViewLevel,
	layoutBoardImages,
	normalizeBoardRemoteUrl,
	parseBoardDocument,
	parseBoardMediaSource,
	stringifyBoardScriptInputs,
	taskRunArtifacts,
	type WorldPoint,
	worldPoint,
} from "@neta-art/cohub/board";
import {
	type BoardClipboardPayload,
	type BoardKeyCommand,
	type BoardViewState,
	defaultBoardTool,
	handleBoardKeyDown,
	handleBoardKeyUp,
} from "@neta-art/cohub/board/editor";
import {
	nextLocalPlayback,
	playbackClockAt,
	playbackSettlesAt,
} from "@neta-art/cohub/board/player";
import { createBoardPresence } from "@neta-art/cohub/board/presence";
import {
	BOARD_PRESENT_BACKDROP,
	type BoardBackdropStatus,
	type BoardContextMenuRequest,
	type BoardStage as BoardStageController,
	boardDeviceBudget,
	createBoardAssetManager,
	createBoardModelPreviews,
	readBoardDeviceSignals,
} from "@neta-art/cohub/board/stage";
import {
	AppWindow,
	Camera,
	ExternalLink,
	Gamepad2,
	LocateFixed,
	Play,
	RotateCcw,
	Settings2,
	Square,
	TriangleAlert,
	VolumeX,
	X,
} from "lucide-svelte";
import { onDestroy, onMount, untrack } from "svelte";
import {
	boardAppMeta,
	boardAppOpenUrl,
	createBoardAppDetailLoader,
} from "#lib/board/board-app.ts";
import { createBoardAppItemView } from "#lib/board/board-app-view.svelte.ts";
import { createSpaceBoardAssetSource } from "#lib/board/board-asset-source.ts";
import {
	hasPageTextSelection,
	readBoardClipboard,
	writeBoardClipboard,
} from "#lib/board/board-clipboard.ts";
import { readBoardResourceDrop } from "#lib/board/board-drop.ts";
import {
	pendingGenerationTaskSnapshot,
	pendingTaskPosition,
	regenerationRequestFromTaskRun,
} from "#lib/board/board-generation.ts";
import type { BoardStageExportBridge } from "#lib/board/board-image-export.ts";
import {
	clipboardImageFiles,
	uploadBoardImage,
} from "#lib/board/board-image-paste.ts";
import {
	type BoardInputRecording,
	createBoardInputRecorder,
	formatRecordingTime,
} from "#lib/board/board-input-recorder.svelte.ts";
import {
	boardReceivesKeys,
	registerBoardPanel,
} from "#lib/board/board-keyboard.ts";
import {
	boardAnimationReach,
	boardFilm,
	opensInPlace,
} from "#lib/board/board-media-playback.ts";
import {
	enterPresentationFullscreen,
	holdPresentation,
} from "#lib/board/board-present.ts";
import {
	type BoardScriptStatus,
	watchBoardScriptStatus,
} from "#lib/board/board-script-status.ts";
import { createBoardSenseConsent } from "#lib/board/board-senses.svelte.ts";
import { createBoardSessionActions } from "#lib/board/board-session-actions.svelte.ts";
import { boardTimelineLanding } from "#lib/board/board-timeline.ts";
import {
	type BoardVideoExportRequest,
	createBoardVideoExport,
	findBoardInputRecording,
	readBoardVideoExportAccess,
} from "#lib/board/board-video-export.svelte.ts";
import {
	boardViewKey,
	readBoardView,
	writeBoardView,
} from "#lib/board/board-view-preferences.ts";
import { createBoardEditor } from "#lib/board/editor.svelte.ts";
import type { BoardRuntimeProps } from "#lib/board/runtime/board-runtime.ts";
import { canUseUserScopedCache, getCacheUserKey } from "#lib/cache/keys.ts";
import { copyTextToClipboard } from "#lib/clipboard.ts";
import BoardAnimationDock from "#lib/components/board/BoardAnimationDock.svelte";
import BoardAppearancePopover from "#lib/components/board/BoardAppearancePopover.svelte";
import BoardArrowToolbar from "#lib/components/board/BoardArrowToolbar.svelte";
import BoardCollaboratorOverlay from "#lib/components/board/BoardCollaboratorOverlay.svelte";
import BoardContextMenu, {
	type BoardMenuAction,
} from "#lib/components/board/BoardContextMenu.svelte";
import BoardEmptyState from "#lib/components/board/BoardEmptyState.svelte";
import BoardExportDialog, {
	type BoardExportInputs,
	type BoardExportIntent,
	type BoardExportView,
} from "#lib/components/board/BoardExportDialog.svelte";
import BoardFloatingToolbar from "#lib/components/board/BoardFloatingToolbar.svelte";
import BoardFrameNav from "#lib/components/board/BoardFrameNav.svelte";
import BoardGenerationComposer from "#lib/components/board/BoardGenerationComposer.svelte";
import BoardLinkPopover from "#lib/components/board/BoardLinkPopover.svelte";
import BoardMediaPlayer from "#lib/components/board/BoardMediaPlayer.svelte";
import BoardMobileChrome from "#lib/components/board/BoardMobileChrome.svelte";
import BoardPlaybackBar from "#lib/components/board/BoardPlaybackBar.svelte";
import BoardPlayKeys from "#lib/components/board/BoardPlayKeys.svelte";
import BoardScriptPanel from "#lib/components/board/BoardScriptPanel.svelte";
import BoardSelectionToolbar from "#lib/components/board/BoardSelectionToolbar.svelte";
import BoardSenseChip from "#lib/components/board/BoardSenseChip.svelte";
import BoardSessionReply from "#lib/components/board/BoardSessionReply.svelte";
import BoardStage from "#lib/components/board/BoardStage.svelte";
import BoardTextEditor from "#lib/components/board/BoardTextEditor.svelte";
import BoardZoomMenu from "#lib/components/board/BoardZoomMenu.svelte";
import Spinner from "#lib/components/Spinner.svelte";
import { publicAppHref } from "#lib/features/app/cohub-host.ts";
import { generationPromptFromContent } from "#lib/generation/generation-input.ts";
import { getLocale } from "#lib/i18n/locale.svelte.ts";
import { m } from "#lib/paraglide/messages.js";
import "#lib/model3d/decoders.ts";
import { readModelStill, saveModelStill } from "#lib/model3d/still-cache.ts";
import { sdk } from "#lib/sdk.ts";
import { authStore } from "#lib/stores/auth.svelte.ts";
import { mergeCachedTaskRun } from "#lib/stores/task-runs-cache.ts";
import {
	describeUploadError,
	exceedsUploadFileLimit,
	uploadFileLimitLabel,
} from "#lib/upload-errors.ts";

const {
	path,
	boardId,
	document: initialDocument,
	playback = null,
	scope,
	shell,
	onNavigationOpen,
	mode = "edit",
	onReset,
	onTogglePlay,
	presence,
	launch = null,
	shareUrl,
	active = true,
	keysWhenUsed = false,
	syncError = null,
	syncing = false,
	isMobile = false,
	collaborators = new Map(),
	onOpenActivity,
	onCommit,
	onPlayback,
	onRetrySync,
	onViewStateChange,
	onOpenFile,
	onOpenTask,
	onOpenApp,
	onOpenSession,
	lod,
	deviceTier,
	onStageReady,
}: BoardRuntimeProps & {
	onOpenTask?: (taskRunId: string, spaceId?: string) => void;
} = $props();

const locale = $derived(getLocale());

let scriptStage = $state.raw<BoardStageController | null>(null);
let stageView = $state<ReturnType<typeof BoardStage> | null>(null);
let dock = $state<ReturnType<typeof BoardAnimationDock> | null>(null);
let sound = $state({ blocked: false, muted: false });
const senseConsent = createBoardSenseConsent({
	board: () => boardId ?? path ?? null,
	viewer: () => authStore.userUuid,
	onChange: () => scriptStage?.senses.refresh(),
});

$effect(() => {
	const media = scriptStage?.media;
	if (!media) return;
	const read = () => {
		sound = { blocked: media.blocked, muted: media.muted };
	};
	read();
	return media.subscribe(read);
});

let cameraDirected = $state(false);
$effect(() => {
	const stage = scriptStage;
	cameraDirected = false;
	if (!stage) return;
	const read = () => {
		cameraDirected = stage.cameraDirected;
	};
	read();
	return stage.subscribeScripts(read);
});

function dismissPopover(event: PointerEvent) {
	if (!appearanceOpen && !linkRequest) return;
	const target = event.target instanceof Element ? event.target : null;
	if (target?.closest("[data-board-popover], [data-board-popover-trigger]"))
		return;
	popover = null;
}

function dragToTimeline(
	phase: "down" | "move" | "up" | "leave",
	event: PointerEvent,
) {
	const interaction = editor.interaction;
	if (!dock || interaction.type !== "translating" || !interaction.moved) {
		dock?.showDrop(null);
		return undefined;
	}
	const at =
		phase === "leave"
			? null
			: dock.dropTime(event.clientX, event.clientY, event.altKey);
	dock.showDrop(phase === "move" ? at : null);
	if (phase === "move") return at === null ? undefined : false;
	if (phase !== "up" || at === null || event.type === "pointercancel")
		return undefined;
	const ids = [...editor.selection];
	editor.cancelPointerInteraction();
	dock.place(ids, at, event.shiftKey);
	return false;
}

function dropOnTimeline(data: DataTransfer, at: number) {
	const animation = editor.playhead
		? editor.animations[editor.playhead.animationId]
		: undefined;
	const landing =
		(animation &&
			boardTimelineLanding(editor.document, animation, editor.items, at)) ??
		editor.viewCenter();
	const ids =
		stageView?.addResources(readBoardResourceDrop(data), landing) ?? [];
	dock?.place(ids, at);
}
// Mode and scope are fixed for a Board's lifetime; only `edit` reaches the Space.
const editable = untrack(() => mode !== "view");
const playing = untrack(() => mode === "play");
const spaceId = untrack(() => (scope.kind === "space" ? scope.spaceId : null));
const linked = untrack(() => scope.kind === "space" && scope.linked === true);
const liveSpaceId = playing ? null : spaceId;
const resolvedAssetSource = untrack(() =>
	scope.kind === "space"
		? createSpaceBoardAssetSource(scope.spaceId)
		: scope.assetSource,
);

const signals = readBoardDeviceSignals();
const forced = untrack(
	() => deviceTier && boardDeviceBudget(signals, deviceTier),
);
const assets = createBoardAssetManager({
	concurrency: forced?.concurrency,
	lruBudget: forced?.lru,
	resolveFile: (path, options) =>
		resolvedAssetSource.resolveFile(path, options),
	subscribe: resolvedAssetSource.subscribe,
	modelPreviews:
		!spaceId && !signals.saveData && typeof createImageBitmap === "function"
			? createBoardModelPreviews(resolvedAssetSource, {
					cache: { read: readModelStill, write: saveModelStill },
				})
			: undefined,
});
const boardLod = $derived(lod ?? forced?.lod);
const appDetails = createBoardAppDetailLoader();
let running = $state.raw<ReadonlySet<string>>(new Set());
const itemViews = [
	createBoardAppItemView({
		details: appDetails,
		onRun: runApp,
		shell: () => shell,
		onNavigationOpen: () => onNavigationOpen,
	}),
];

function runApp(id: string) {
	scriptStage?.setRunning(id, true);
	editor.setSelection([id]);
	editor.enteredId = id;
}

function stopApp(id: string) {
	scriptStage?.setRunning(id, editor.itemById(id)?.autoplay ? false : null);
	if (editor.enteredId === id) editor.enteredId = null;
}

const appActions = $derived.by<BoardMenuAction[]>(() => {
	const [item] = editor.selectedItems;
	const app =
		editor.selectedItems.length === 1 && item ? boardAppMeta(item) : null;
	if (!item || !app) return [];
	const actions: BoardMenuAction[] = [
		running.has(item.id)
			? {
					id: "app-stop",
					label: m.board_app_stop({}, { locale }),
					icon: Square,
					run: () => stopApp(item.id),
				}
			: {
					id: "app-run",
					label: m.board_app_run({}, { locale }),
					icon: Play,
					run: () => runApp(item.id),
				},
		{
			id: "app-open-tab",
			label: m.board_app_open_tab({}, { locale }),
			icon: ExternalLink,
			run: () => {
				const url = boardAppOpenUrl(app, appDetails.peek(app.appId));
				if (url) window.open(url, "_blank", "noopener,noreferrer");
			},
		},
	];
	if (onOpenApp && !isMobile)
		actions.push({
			id: "app-open-window",
			label: m.board_app_open_window({}, { locale }),
			icon: AppWindow,
			run: () => onOpenApp({ appId: app.appId, name: app.name }),
		});
	return actions;
});

const selectedModel = $derived.by(() => {
	const [item] = editor.selectedItems;
	return editor.selectedItems.length === 1 &&
		item?.type === "file" &&
		isBoardModelItem(item)
		? item
		: null;
});
const modelCoverAction = $derived.by<BoardMenuAction | null>(() => {
	const item = selectedModel;
	if (!item || editor.readonly || item.locked || editor.enteredId !== item.id)
		return null;
	return {
		id: "model-cover",
		label: m.board_model_set_cover({}, { locale }),
		icon: Camera,
		run: () => {
			const view = scriptStage?.model.view;
			if (view)
				editor.setSelectionProps("file", {
					model: { ...item.props.model, view },
				});
		},
	};
});
const modelActions = $derived.by<BoardMenuAction[]>(() => {
	const item = selectedModel;
	if (!item) return [];
	const open: BoardMenuAction[] =
		parseBoardMediaSource(item.props.src)?.kind === "file"
			? [
					{
						id: "model-open",
						label: m.board_open_file({}, { locale }),
						icon: ExternalLink,
						run: () => openMediaSource(item.props.src),
					},
				]
			: [];
	return modelCoverAction ? [modelCoverAction, ...open] : open;
});

const scriptItemId = $derived.by(() => {
	const [item] = editor.selectedItems;
	return editor.selectedItems.length === 1 && item?.script ? item.id : null;
});
let scriptStatus = $state.raw<BoardScriptStatus | null>(null);

type BoardPopover =
	| { kind: "generation" | "appearance" | "script" }
	| { kind: "link"; url: string; at: WorldPoint };

let popover = $state.raw<BoardPopover | null>(null);
const generationOpen = $derived(popover?.kind === "generation");
const appearanceOpen = $derived(popover?.kind === "appearance");
const scriptPanelOpen = $derived(popover?.kind === "script");
const linkRequest = $derived(popover?.kind === "link" ? popover : null);

function togglePopover(kind: "generation" | "appearance" | "script") {
	popover = popover?.kind === kind ? null : { kind };
}

function closePopover(kind: BoardPopover["kind"]) {
	if (popover?.kind === kind) popover = null;
}

$effect(() => {
	const stage = scriptStage;
	const id = scriptItemId;
	untrack(() => closePopover("script"));
	scriptStatus = null;
	if (!stage || !id) return;
	return untrack(() =>
		watchBoardScriptStatus(stage, id, (status) => {
			scriptStatus = status;
		}),
	);
});

function restartScript(id: string) {
	scriptStage?.resetScripts(id);
}

const scriptSettingsAction = $derived.by<BoardMenuAction | null>(() => {
	if (!authoring || !scriptItemId) return null;
	const failed = scriptStatus?.state === "error";
	return {
		id: "script-settings",
		label: m.board_script_settings({}, { locale }),
		icon: failed ? TriangleAlert : Settings2,
		warning: failed,
		expanded: scriptPanelOpen,
		run: () => togglePopover("script"),
	};
});

let contextMenu = $state<{ x: number; y: number } | null>(null);
let contextMenuAt: WorldPoint | undefined;
let exportBridge = $state<BoardStageExportBridge | null>(null);
let exportOpen = $state(false);
let exportIntent = $state<BoardExportIntent>({ mode: "image" });
let exportView = $state.raw<BoardExportView | null>(null);

function openLink(url = "", at = editor.viewCenter()) {
	contextMenu = null;
	popover = { kind: "link", url, at };
}

function toggleAnimation() {
	popover = null;
	if (animationOpen) closeAnimation();
	else animationOpen = true;
}

function closeAnimation() {
	animationOpen = false;
	editor.setPlayhead(null);
}

function addLink(url: string, kind: BoardMediaItemKind) {
	const at = linkRequest?.at ?? editor.viewCenter();
	editor.setSelection([editor.addMedia(url, at, { kind })]);
	popover = null;
}

function addLinks(urls: string[], at = editor.viewCenter()) {
	if (urls.length === 1) {
		const url = urls[0] as string;
		const kind = inferBoardMediaKind(url);
		if ((kind === "file" || kind === "text") && !boardModelFormat(url)) {
			openLink(url, at);
			return;
		}
	}
	editor.addItems(
		urls.map((url, index) =>
			createMediaBoardItem(url, at.x + index * 36, at.y),
		),
		{ select: true },
	);
}

function pasteText(text: string) {
	const url = normalizeBoardRemoteUrl(text);
	if (url) addLinks([url]);
	else editor.pasteClipboard(text);
}

let imageUploads = 0;
let destroyed = false;

async function pasteImages(files: File[]) {
	imageUploads += 1;
	const uploading = m.board_image_uploading({}, { locale });
	if (noticeTimer) clearTimeout(noticeTimer);
	noticeTimer = null;
	notice = { text: uploading, error: false };
	const results = await Promise.allSettled(
		files.map((file) =>
			uploadBoardImage(file, { spaceId: liveSpaceId ?? undefined }),
		),
	);
	imageUploads -= 1;
	if (destroyed) return;
	const images = results.flatMap((result) =>
		result.status === "fulfilled" ? [result.value] : [],
	);
	const failure = results.find((result) => result.status === "rejected");
	if (images.length)
		editor.addItems(
			layoutBoardImages(
				images,
				editor.visibleRect ?? { x: 0, y: 0, width: 0, height: 0 },
			),
			{ select: true },
		);
	if (failure?.status === "rejected") {
		console.warn("[board] pasted image upload failed", failure.reason);
		showNotice(
			describeUploadError(failure.reason, locale) ??
				m.board_image_upload_failed({}, { locale }),
			true,
		);
	} else if (!imageUploads && notice?.text === uploading) notice = null;
}

function handlePaste(event: ClipboardEvent) {
	if (
		!receivesKeys() ||
		!authoring ||
		presenting ||
		generationOpen ||
		replayOpen ||
		linkRequest ||
		editor.editingId ||
		editor.enteredId ||
		isEditableTarget(event.target)
	)
		return;
	event.preventDefault();
	const copied = readBoardClipboard(event.clipboardData);
	if (copied || clipboardUnsynced) {
		editor.pasteClipboard(copied ?? undefined);
		return;
	}
	const images = clipboardImageFiles(event.clipboardData);
	const tooLarge = images.filter(exceedsUploadFileLimit);
	if (tooLarge.length)
		showNotice(
			m.upload_error_file_too_large(
				{ limit: uploadFileLimitLabel() },
				{ locale },
			),
			true,
		);
	if (images.length) {
		const accepted = images.filter((file) => !exceedsUploadFileLimit(file));
		if (accepted.length) void pasteImages(accepted);
		return;
	}
	const text = event.clipboardData?.getData("text/plain");
	if (text) pasteText(text);
}

/** The last Board copy, until a copy or cut event writes it to the system clipboard. */
let pendingClipboard: BoardClipboardPayload | null = null;
/** No copy event wrote the last Board copy, so a paste falls back to the editor's own. */
let clipboardUnsynced = false;
let copyingFromMenu = false;

function takeClipboard(payload: BoardClipboardPayload | null) {
	if (!payload) return false;
	pendingClipboard = payload;
	clipboardUnsynced = true;
	return true;
}

function handleCopy(event: ClipboardEvent) {
	if (
		!copyingFromMenu &&
		(isEditableTarget(event.target) || hasPageTextSelection())
	) {
		// Something else was copied after the Board copy.
		pendingClipboard = null;
		clipboardUnsynced = false;
		return;
	}
	if (!pendingClipboard || !event.clipboardData) return;
	writeBoardClipboard(event.clipboardData, pendingClipboard);
	event.preventDefault();
	pendingClipboard = null;
	clipboardUnsynced = false;
}

const checkedTasks = new Set<string>();
$effect(() => {
	if (!editable || !liveSpaceId) return;
	const unsettled = new Map<string, Map<string, string[]>>();
	for (const item of editor.items) {
		if (item.type !== "task" || checkedTasks.has(item.id)) continue;
		const { status, spaceId: runSpaceId = liveSpaceId } = item.props.snapshot;
		if (status !== "pending" && status !== "running") continue;
		checkedTasks.add(item.id);
		const cards = unsettled.get(runSpaceId) ?? new Map<string, string[]>();
		cards.set(item.props.taskRunId, [
			...(cards.get(item.props.taskRunId) ?? []),
			item.id,
		]);
		unsettled.set(runSpaceId, cards);
	}
	for (const [runSpaceId, cards] of unsettled)
		untrack(() => void recheckTasks(runSpaceId, cards));
});

async function recheckTasks(
	runSpaceId: string,
	cards: ReadonlyMap<string, readonly string[]>,
) {
	if (!boardClient) return;
	const runIds = [...cards.keys()];
	for (let start = 0; start < runIds.length; start += 100) {
		const { runs } = await sdk.tasks
			.getMany(runIds.slice(start, start + 100), { spaceId: runSpaceId })
			.catch(() => ({ runs: [] }));
		const items: NonNullable<BoardPatch["items"]> = {};
		for (const run of runs) {
			mergeCachedTaskRun(runSpaceId, run);
			if (run.status !== "completed" && run.status !== "failed") continue;
			for (const id of cards.get(run.id) ?? [])
				items[id] = { props: { taskRunId: run.id } };
		}
		if (Object.keys(items).length)
			await boardClient.apply({ items }).catch(() => undefined);
	}
}

async function addTaskResults(itemId: string) {
	const task = editor.itemById(itemId);
	if (task?.type !== "task") return;
	const { taskRunId, snapshot } = task.props;
	let artifacts = snapshot.artifacts;
	if (snapshot.artifactCount > artifacts.length) {
		try {
			artifacts = taskRunArtifacts((await sdk.tasks.get(taskRunId)).run);
		} catch {}
	}
	const current = editor.itemById(itemId);
	if (current?.type !== "task") return;
	const existing = new Map<string, string>();
	for (const item of editor.items) {
		const origin = boardItemOrigin(item);
		if (origin?.taskRunId === taskRunId)
			existing.set(boardOriginKey(origin), item.id);
	}
	const entries = createTaskResultItems({
		taskRunId,
		frame: current.frame,
		artifacts,
		existing: new Set(existing.keys()),
	});
	if (entries.length) editor.addItems(entries, { select: false });
	const ids = [...existing.values(), ...entries.map((entry) => entry.id)];
	if (!ids.length) return;
	editor.setSelection(ids);
	editor.focusItems(ids);
}

function showSource(itemId: string) {
	const item = editor.itemById(itemId);
	const origin = item ? boardItemOrigin(item) : null;
	if (!origin) return;
	const card = editor.items.find(
		(candidate) =>
			candidate.type === "task" &&
			candidate.props.taskRunId === origin.taskRunId,
	);
	if (!card) {
		openTaskRun(origin.taskRunId);
		return;
	}
	editor.setSelection([card.id]);
	editor.focusItems([card.id]);
}

const relatedIds = $derived.by(() => {
	const selected = editor.selectedItems;
	if (selected.length !== 1 || !selected[0]) return [];
	const item = selected[0];
	const taskRunId =
		item.type === "task"
			? item.props.taskRunId
			: boardItemOrigin(item)?.taskRunId;
	if (!taskRunId) return [];
	return editor.items.flatMap((other) =>
		other.id !== item.id &&
		(other.type === "task"
			? other.props.taskRunId === taskRunId
			: boardItemOrigin(other)?.taskRunId === taskRunId)
			? [other.id]
			: [],
	);
});

function openMediaSource(src: string) {
	const source = parseBoardMediaSource(src);
	if (source?.kind === "url")
		window.open(source.value, "_blank", "noopener,noreferrer");
	else if (source?.kind === "file") void openFile(source.value);
}

async function openFile(path: string) {
	if (onOpenFile) return onOpenFile(path);
	if (isBoardPath(path)) return openPublishedBoard(path);
	const url = (await resolvedAssetSource.resolveFile(path))?.url;
	if (url) window.open(url, "_blank", "noopener,noreferrer");
	else showNotice(m.board_file_not_published({}, { locale }));
}

async function openPublishedBoard(path: string) {
	const ref = scope.kind === "app" ? scope.boardApps.get(path) : undefined;
	if (!ref) return showNotice(m.board_link_not_published({}, { locale }));
	const opened = await onNavigationOpen?.(
		buildAppNavigationOpenMessage({
			requestId: crypto.randomUUID(),
			target: { kind: "app", ref },
		}),
	);
	if (opened?.handled) return;
	const href = publicAppHref({ kind: "app", ref });
	if (href) window.open(href, "_blank", "noopener,noreferrer");
	else showNotice(m.board_link_not_published({}, { locale }));
}

function openTaskRun(taskRunId: string) {
	const card = editor.items.find(
		(item) => item.type === "task" && item.props.taskRunId === taskRunId,
	);
	const runSpaceId =
		card?.type === "task" ? card.props.snapshot.spaceId : undefined;
	onOpenTask?.(taskRunId, runSpaceId ?? spaceId ?? undefined);
}

function openTask(item: Extract<BoardSceneItem, { type: "task" }>) {
	if (onOpenTask) {
		openTaskRun(item.props.taskRunId);
		return true;
	}
	const result = featuredTaskArtifact(item.props.snapshot.artifacts);
	if (!result || !("url" in result)) return false;
	openMediaSource(result.url);
	return true;
}
let replayOpen = $state(false);
let animationOpen = $state(false);
let editorViewState = $state.raw<BoardViewState | null>(null);
let playbackBar = $state<ReturnType<typeof BoardPlaybackBar> | null>(null);
let localPlayback = $state<BoardPlaybackSnapshot | null>(null);
const activePlayback = $derived(onPlayback ? playback : localPlayback);

function sendPlayback(command: BoardPlaybackCommand) {
	if (command.type === "play" || command.type === "resume") {
		editor.setCameraPolicy("follow");
	}
	if (onPlayback) return onPlayback(command);
	localPlayback = nextLocalPlayback(localPlayback, command, editor.document);
}
let liveVersion = $state(0);
let backdropStatus = $state<BoardBackdropStatus | null>(null);
let generationSelectionRequest = $state(0);
let playingId = $state<string | null>(null);
let regeneratingItemId = $state<string | null>(null);
let notice = $state<{ text: string; error: boolean } | null>(null);
let noticeTimer: ReturnType<typeof setTimeout> | null = null;
let surfaceSize = $state<{ width: number; height: number }>({
	width: 0,
	height: 0,
});
let unsubscribeBoard: (() => void) | null = null;
const viewUserKey = untrack(() => getCacheUserKey());
const viewKey = untrack(() => boardViewKey(scope, boardId));
const remembersView = canUseUserScopedCache(viewUserKey);
let opened = false;
let pendingView: BoardCameraState | null = null;
let viewTimer: ReturnType<typeof setTimeout> | null = null;

function addSelectionToGeneration() {
	popover = { kind: "generation" };
	generationSelectionRequest += 1;
}

function openInPlace(itemId: string) {
	const item = editor.itemById(itemId);
	if (!opensInPlace(item, resolvedAssetSource)) return;
	closeInPlace();
	if (isBoardModelItem(item)) {
		editor.setSelection([itemId]);
		editor.enteredId = itemId;
		return;
	}
	scriptStage?.setRunning(itemId, false);
	playingId = itemId;
}

function closeInPlace() {
	if (playingId) scriptStage?.setRunning(playingId, null);
	playingId = null;
}

const videoExport =
	liveSpaceId && editable && !linked
		? createBoardVideoExport(liveSpaceId)
		: null;
let canExportVideo = $state<boolean | null>(null);
const videoBlocked = $derived(
	!videoExport
		? m.board_video_unavailable_readonly({}, { locale })
		: canExportVideo === null
			? ""
			: !canExportVideo
				? m.board_video_unavailable_permission({}, { locale })
				: videoExport.running
					? m.board_video_unavailable_busy({}, { locale })
					: null,
);

function openExport(intent: BoardExportIntent = { mode: "image" }) {
	if (!exportBridge) return;
	contextMenu = null;
	exportIntent = intent;
	exportView = isBoardViewLevel(editor.camera) ? editor.visibleRect : null;
	exportOpen = true;
	if (spaceId && videoExport)
		void readBoardVideoExportAccess(spaceId, (allowed) => {
			canExportVideo = allowed;
		});
	if (liveSpaceId && path && videoExport && !recordedInputs)
		void findBoardInputRecording(liveSpaceId, path).then((found) => {
			recordedInputs ??= found ? { path: found, recent: false } : null;
		});
}

async function exportVideo(request: BoardVideoExportRequest) {
	if (!videoExport || videoExport.running) return;
	const name =
		editor.animations[request.animationId]?.name || request.animationId;
	// The sandbox renders what the server has, so pending edits must land first.
	await videoExport.start(path, name, request, async () => {
		const deadline = Date.now() + 10_000;
		const unsaved = () => editor.saving || syncing;
		while (unsaved() && !syncError && Date.now() < deadline)
			await new Promise((resolve) => setTimeout(resolve, 100));
		if (unsaved() || syncError || editor.saveError)
			throw new Error(m.board_sync_paused({}, { locale }));
	});
}

const canRecord = $derived(Boolean(liveSpaceId && editable && path && !linked));
let recordedInputs = $state<BoardExportInputs | null>(null);
const inputRecorder = createBoardInputRecorder({
	stage: () => scriptStage,
	onStop: (recording) => void saveInputs(recording),
});

async function saveInputs({ log, duration, full }: BoardInputRecording) {
	if (!log.inputs.length)
		return showNotice(m.board_input_empty({}, { locale }));
	if (!liveSpaceId || !path)
		return showNotice(m.board_input_save_failed({}, { locale }), true);
	const stamp = new Date().toISOString().slice(0, 19).replace(/[:T]/g, "-");
	const target = `${path.replace(/\.board$/i, "")}.inputs/${stamp}.json`;
	const time = formatRecordingTime(duration);
	try {
		await sdk.space(liveSpaceId).files.write({
			path: target,
			content: stringifyBoardScriptInputs(log),
			encoding: "utf-8",
		});
		recordedInputs = { path: target, recent: true };
		showNotice(
			full
				? m.board_input_full({ time }, { locale })
				: m.board_input_saved({ time }, { locale }),
		);
	} catch {
		showNotice(m.board_input_save_failed({}, { locale }), true);
	}
}

function showNotice(text: string, error = false) {
	notice = { text, error };
	if (noticeTimer) clearTimeout(noticeTimer);
	noticeTimer = setTimeout(
		() => {
			notice = null;
			noticeTimer = null;
		},
		error ? 6000 : 2400,
	);
}

async function regenerateTask(itemId: string) {
	if (regeneratingItemId || !spaceId) return;
	const source = editor.itemById(itemId);
	if (
		source?.type !== "task" ||
		source.props.snapshot.taskType !== "generation"
	)
		return;
	const sourceFrame = { ...source.frame };
	const submittingUserKey = getCacheUserKey();
	let createdTaskRunId: string | null = null;
	regeneratingItemId = itemId;
	notice = null;
	try {
		const detail = await sdk.tasks.get(source.props.taskRunId);
		const request = regenerationRequestFromTaskRun(detail.run);
		const created = await sdk.generations.create(request);
		createdTaskRunId = created.taskRunId;
		if (getCacheUserKey() !== submittingUserKey) {
			showNotice(m.board_task_created({}, { locale }), true);
			return;
		}

		const snapshot = pendingGenerationTaskSnapshot({
			prompt: generationPromptFromContent(request.content),
			model: request.model,
		});
		const aspect = sourceFrame.width / sourceFrame.height;
		const position = pendingTaskPosition(
			sourceFrame,
			boardTaskCardSize(snapshot, aspect),
		);
		editor.addTaskWithSources(
			created.taskRunId,
			snapshot,
			worldPoint(position.x, position.y),
			[{ itemId: source.id, sourcePortId: "artifacts", targetPortId: "input" }],
			{
				regeneration: {
					sourceTaskRunId: source.props.taskRunId,
					sourceItemId: source.id,
				},
			},
			aspect,
		);
	} catch (cause) {
		showNotice(
			createdTaskRunId
				? m.board_generation_started_detail({}, { locale })
				: cause instanceof Error
					? cause.message
					: m.board_generation_start_failed({}, { locale }),
			true,
		);
	} finally {
		regeneratingItemId = null;
	}
}

const boardClient = liveSpaceId
	? sdk.boards.byId(untrack(() => boardId))
	: null;
const history = boardClient && {
	fetchHistory: boardClient.history.bind(boardClient),
	async fetchDocument() {
		const result = await boardClient.get();
		const parsed = parseBoardDocument({
			board: result.board,
			items: result.items ?? {},
			animations: result.animations ?? {},
		});
		if (!parsed.ok) throw new Error(m.board_replay_failed({}, { locale }));
		return { version: result.version, document: parsed.document };
	},
};
const generates = editable && liveSpaceId !== null;
const recordsCovers = untrack(() => mode === "edit") && spaceId !== null;

const editor = createBoardEditor({
	document: untrack(() => initialDocument),
	initialTool: playing
		? "play"
		: editable
			? untrack(() => defaultBoardTool(isMobile))
			: "hand",
	key: untrack(() => path),
	readonly: !editable,
	onCommit: (patch) => onCommit?.(patch, editor.document),
	onViewStateChange: (state) => {
		editorViewState = state;
	},
});
const viewPlayhead = $derived(animationOpen ? editor.playhead : null);
let playbackSettled = $state(0);
$effect(() => {
	const playback = activePlayback;
	const settlesAt = playback
		? playbackSettlesAt(playback, editor.document)
		: null;
	if (settlesAt === null) return;
	const timer = setTimeout(
		() => playbackSettled++,
		Math.max(0, settlesAt - Date.now()) + 1,
	);
	return () => clearTimeout(timer);
});
const shownPlayhead = $derived.by(() => {
	if (viewPlayhead) return viewPlayhead;
	const playback = activePlayback;
	if (!playback) return null;
	playbackSettled;
	const clock = playbackClockAt(playback, editor.document, Date.now());
	return clock.advancing || clock.time === null
		? null
		: { animationId: playback.animationId, time: clock.time };
});
$effect(() => {
	const state = editorViewState;
	const playhead = shownPlayhead;
	if (state) untrack(() => onViewStateChange?.({ path, ...state, playhead }));
});

const room = untrack(() => presence);
const presenceChannel = room ?? boardClient;
const collaboration = presenceChannel
	? createBoardPresence({
			editor,
			channel: presenceChannel,
			publish: room || editable ? "all" : "events",
			formFactor: untrack(() => isMobile) ? "mobile" : "desktop",
			cursorInterval: playing ? 100 : undefined,
		})
	: null;

const authoring = $derived(
	mode === "edit" || (playing && editor.tool !== "play"),
);
const hasPlayKeys = $derived(
	playing || (mode === "edit" && Boolean(onTogglePlay) && editor.hasScripts),
);

let wasAuthoring = untrack(() => authoring);
$effect(() => {
	const now = authoring;
	if (wasAuthoring && !now)
		untrack(() => {
			if (animationOpen) closeAnimation();
			popover = null;
		});
	wasAuthoring = now;
});

const sessionActions = createBoardSessionActions({
	editor,
	home: spaceId,
	live: liveSpaceId !== null,
	isMobile: () => isMobile,
	fetchHistory: history ? history.fetchHistory : undefined,
	onOpen: () => onOpenSession,
	notice: showNotice,
});
const toolbarActions = $derived([
	...appActions,
	...modelActions,
	...sessionActions.toolbar,
	...(scriptSettingsAction ? [scriptSettingsAction] : []),
]);

const menuActions = $derived.by<BoardMenuAction[]>(() => {
	const id = scriptItemId;
	const model = modelCoverAction ? [modelCoverAction] : [];
	if (!id) return [...appActions, ...model, ...sessionActions.menu];
	const restart: BoardMenuAction = {
		id: "script-restart",
		label: m.board_script_restart({}, { locale }),
		icon: RotateCcw,
		run: () => restartScript(id),
	};
	return [
		...appActions,
		...model,
		...sessionActions.menu,
		...(scriptSettingsAction ? [scriptSettingsAction] : []),
		restart,
	];
});

const hasAnimations = $derived(Object.keys(editor.animations).length > 0);
const hasFrames = $derived(editor.frames.length > 0);
const presenting = $derived(editor.frameView?.present ?? false);
const watching = $derived(
	animationOpen && !authoring && hasAnimations && !presenting,
);
const playbackBarInset = $derived.by(() => {
	surfaceSize;
	if (!watching) return 0;
	const id = editor.playhead?.animationId ?? activePlayback?.animationId;
	const markers = id ? editor.animations[id]?.markers : undefined;
	return markers?.some((marker) => marker.pause)
		? (playbackBar?.rise() ?? 0)
		: 0;
});
const cameraAway = $derived(cameraDirected && editor.cameraPolicy === "free");
const promptsDocked = $derived(
	!presenting && (isMobile ? !watching : authoring),
);
let panel: HTMLDivElement | null = $state(null);

$effect(() => (panel ? registerBoardPanel(panel) : undefined));

function receivesKeys() {
	return active && boardReceivesKeys(panel, keysWhenUsed);
}
const presentBackdrop = `#${BOARD_PRESENT_BACKDROP.toString(16).padStart(6, "0")}`;

$effect(() => {
	editor.frameInset = isMobile ? { bottom: 112 } : { top: 52, bottom: 60 };
});

function navigableFrame(id: string | null | undefined): string | null {
	return id && editor.frames.some((frame) => frame.id === id) ? id : null;
}

function present(id?: string) {
	const [selected] = editor.selection;
	const start =
		navigableFrame(id) ??
		(editor.selection.length === 1 ? navigableFrame(selected) : null) ??
		editor.frameView?.id ??
		editor.frames[0]?.id;
	if (!start) return;
	contextMenu = null;
	popover = null;
	closeInPlace();
	if (panel) enterPresentationFullscreen(panel);
	editor.goToFrame(start, { present: true });
}

$effect(() => {
	if (!presenting || !panel) return;
	const element = panel;
	return untrack(() => holdPresentation(element, () => editor.exitFrameView()));
});

const presentedId = $derived(presenting ? editor.frameView?.id : undefined);

$effect(() => {
	if (!presentedId || matchMedia("(prefers-reduced-motion: reduce)").matches)
		return;
	untrack(() => panel?.querySelector(".board-stage-host"))?.animate(
		{ opacity: [0, 1] },
		{ duration: 180, easing: "ease-out" },
	);
});

function flushView() {
	if (viewTimer) clearTimeout(viewTimer);
	viewTimer = null;
	if (!pendingView) return;
	writeBoardView(viewUserKey, viewKey, pendingView);
	pendingView = null;
}

function scheduleView(view: BoardCameraState) {
	pendingView = view;
	if (viewTimer) clearTimeout(viewTimer);
	viewTimer = setTimeout(flushView, 300);
}

function openFrame(target: BoardLaunch | null, focus: string | null): boolean {
	const present = target?.present ?? false;
	const frame =
		navigableFrame(focus) ?? (present ? (editor.frames[0]?.id ?? null) : null);
	if (!frame) return false;
	editor.fitView({ animate: false, maxZoom: 1 });
	return editor.goToFrame(frame, { present, animate: false });
}

function openAt(target: BoardLaunch | null) {
	const focus =
		target?.focus && editor.itemById(target.focus) ? target.focus : null;
	const framed = openFrame(target, focus);
	if (!framed && focus) {
		editor.setSelection([focus]);
		editor.focusItems([focus], { animate: false, padding: 48, maxZoom: 1 });
	} else if (!framed) {
		editor.restoreCameraState(
			target?.view ??
				(remembersView ? readBoardView(viewUserKey, viewKey) : null),
		);
	}
	const film =
		!target && playing && scope.kind === "app"
			? boardFilm(editor.document)
			: null;
	if (film) {
		animationOpen = true;
		editor.setPlayhead({ animationId: film, time: 0 });
		return;
	}
	const play = target?.play;
	if (!play || !editor.animations[play.animationId]) return;
	animationOpen = true;
	if (onPlayback || waitsForSound(play.animationId))
		editor.setPlayhead({ animationId: play.animationId, time: play.at });
	else
		void sendPlayback({
			type: "play",
			animationId: play.animationId,
			position: play.at,
			commandId: crypto.randomUUID(),
		});
}

function waitsForSound(animationId: string): boolean {
	return (
		navigator.userActivation?.hasBeenActive === false &&
		boardAnimationReach(editor.document, animationId).sound
	);
}

let openedLaunch = "";

function handleSurfaceChange(size: { width: number; height: number }) {
	surfaceSize = size;
	if (opened || size.width <= 0 || size.height <= 0) return;
	opened = true;
	openedLaunch = formatBoardLaunch(untrack(() => launch));
	openAt(untrack(() => launch));
}

$effect(() => {
	const key = formatBoardLaunch(launch);
	if (!opened || !key || key === openedLaunch) return;
	openedLaunch = key;
	untrack(() => openAt(launch));
});

$effect(() => {
	surfaceSize;
	const view = editor.cameraState();
	if (!remembersView || !opened || !view) return;
	untrack(() => scheduleView(view));
});

/** From the context menu: no shortcut follows, so ask the browser for the copy event. */
function copySelection() {
	if (!takeClipboard(editor.copySelection())) return;
	copyingFromMenu = true;
	try {
		document.execCommand("copy");
	} catch {
	} finally {
		copyingFromMenu = false;
	}
}

async function copyViewLink() {
	if (!shareUrl) return;
	const [single] = editor.selectedItems;
	const view = editor.cameraState();
	const shown = editor.frameView;
	const target: BoardLaunch = shown
		? { focus: shown.id }
		: editor.selection.length === 1 && single
			? { focus: single.id }
			: view
				? { view }
				: {};
	if (activePlayback) {
		const at = playbackClockAt(
			activePlayback,
			editor.document,
			Date.now(),
		).time;
		target.play = { animationId: activePlayback.animationId, at: at ?? 0 };
	}
	const url = new URL(shareUrl());
	url.hash = formatBoardLaunch(target);
	try {
		await copyTextToClipboard(url.href);
		showNotice(m.board_view_link_copied({}, { locale }));
	} catch {}
}

let shownDocument = untrack(() => initialDocument);
$effect(() => {
	const doc = initialDocument;
	const k = path;
	untrack(() => {
		if (playing && doc !== shownDocument) {
			editor.loadDocument(doc);
			scriptStage?.resetScripts();
		} else editor.loadDocument(doc, k);
		shownDocument = doc;
	});
});

function scriptKey(event: KeyboardEvent): boolean {
	const target = event.target;
	return (
		editor.tool === "play" &&
		!isEditableTarget(target) &&
		!(
			target instanceof Element &&
			target.closest("button, a[href], [role='button']")
		) &&
		Boolean(scriptStage?.key(event))
	);
}

function isEditableTarget(target: EventTarget | null): boolean {
	if (!(target instanceof HTMLElement)) return false;
	const tag = target.tagName;
	return (
		tag === "INPUT" ||
		tag === "TEXTAREA" ||
		tag === "SELECT" ||
		tag === "AUDIO" ||
		tag === "VIDEO" ||
		target.isContentEditable
	);
}

function openItem(item: BoardSceneItem): boolean {
	if (boardAppMeta(item)) {
		runApp(item.id);
		return true;
	}
	if (opensInPlace(item, resolvedAssetSource)) {
		openInPlace(item.id);
		return true;
	}
	if (item.type === "file") {
		openMediaSource(item.props.src);
		return true;
	}
	if (item.type === "task") return openTask(item);
	if (item.type === "session") return sessionActions.open(item);
	return false;
}

function runHostCommand(command: BoardKeyCommand): boolean {
	switch (command.type) {
		case "copy":
		case "cut":
			if (hasPageTextSelection()) return false;
			takeClipboard(
				command.type === "copy"
					? editor.copySelection()
					: editor.cutSelection(),
			);
			// Leave the shortcut to the browser: its copy or cut event writes the system clipboard.
			return false;
		case "paste":
			// Leave the shortcut to the browser so its paste event carries what was copied last.
			return false;
		case "export":
			openExport();
			return true;
		case "open": {
			const [single] = editor.selectedItems;
			return editor.selection.length === 1 && single ? openItem(single) : false;
		}
		case "escape":
			if (!contextMenu) return false;
			contextMenu = null;
			return true;
		default:
			return false;
	}
}

function handleKeydown(event: KeyboardEvent) {
	if (!receivesKeys() || generationOpen || replayOpen) return;
	if (event.key === "Escape" && popover) {
		event.preventDefault();
		popover = null;
		return;
	}
	if (linkRequest) return;
	if (event.key === "Escape" && playingId) {
		event.preventDefault();
		closeInPlace();
		return;
	}
	const inBar = playbackBar?.contains(event.target) ?? false;
	if (!inBar && isEditableTarget(event.target)) return;
	if (!inBar && scriptKey(event)) return;
	if (!inBar && editor.enteredId && scriptStage?.model.key(event)) return;
	if (playbackBar?.key(event)) return;
	if (
		authoring &&
		!presenting &&
		event.shiftKey &&
		event.code === "KeyA" &&
		!event.metaKey &&
		!event.ctrlKey &&
		!event.altKey
	) {
		event.preventDefault();
		toggleAnimation();
		return;
	}
	handleBoardKeyDown(editor, event, runHostCommand);
}

function handleKeyup(event: KeyboardEvent) {
	if (!active) return;
	if (event.key === " " && playbackBar?.contains(event.target))
		event.preventDefault();
	if (receivesKeys() && scriptKey(event)) return;
	handleBoardKeyUp(editor, event);
}

function clearSpaceHeld() {
	editor.spaceHeld = false;
}

function handleVisibilityChange() {
	clearSpaceHeld();
	if (document.visibilityState === "hidden") flushView();
}

function retrySync() {
	if (editor.saveError) {
		editor.retrySave();
		return;
	}
	void onRetrySync?.();
}

function reactAt(
	reaction: BoardReaction,
	point: { x: number; y: number } | null,
) {
	if (point && scriptStage)
		collaboration?.react(reaction, scriptStage.toWorld(point.x, point.y));
}

function handleContextMenu(request: BoardContextMenuRequest): boolean {
	if (!active || presenting) return false;
	contextMenu = { x: request.clientX, y: request.clientY };
	contextMenuAt = request.world;
	return true;
}

function blockPageZoom(node: HTMLElement) {
	const block = (event: Event) => {
		if (
			event.type !== "wheel" ||
			(event as WheelEvent).ctrlKey ||
			(event as WheelEvent).metaKey
		)
			event.preventDefault();
	};
	const types = ["wheel", "gesturestart", "gesturechange"];
	for (const type of types)
		node.addEventListener(type, block, { passive: false });
	return {
		destroy() {
			for (const type of types) node.removeEventListener(type, block);
		},
	};
}

function leaveBoard() {
	unsubscribeBoard?.();
	unsubscribeBoard = null;
	void collaboration?.destroy();
}

onMount(() => {
	if (boardClient) {
		unsubscribeBoard = boardClient.subscribe({
			changed: (event) => {
				liveVersion = Math.max(liveVersion, event.payload.version);
			},
		});
	}
	window.addEventListener("paste", handlePaste);
	window.addEventListener("copy", handleCopy);
	window.addEventListener("cut", handleCopy);
	window.addEventListener("keydown", handleKeydown);
	window.addEventListener("keyup", handleKeyup);
	window.addEventListener("blur", clearSpaceHeld);
	window.addEventListener("pagehide", flushView);
	document.addEventListener("visibilitychange", handleVisibilityChange);
	return () => {
		window.removeEventListener("paste", handlePaste);
		window.removeEventListener("copy", handleCopy);
		window.removeEventListener("cut", handleCopy);
		window.removeEventListener("keydown", handleKeydown);
		window.removeEventListener("keyup", handleKeyup);
		window.removeEventListener("blur", clearSpaceHeld);
		window.removeEventListener("pagehide", flushView);
		document.removeEventListener("visibilitychange", handleVisibilityChange);
		leaveBoard();
	};
});

$effect(() => {
	if (active) return;
	contextMenu = null;
	closeInPlace();
	exportOpen = false;
	popover = null;
	replayOpen = false;
	clearSpaceHeld();
});

onDestroy(() => {
	inputRecorder.dispose();
	videoExport?.destroy();
	destroyed = true;
	if (noticeTimer) clearTimeout(noticeTimer);
	flushView();
	window.removeEventListener("paste", handlePaste);
	window.removeEventListener("copy", handleCopy);
	window.removeEventListener("cut", handleCopy);
	window.removeEventListener("keydown", handleKeydown);
	window.removeEventListener("keyup", handleKeyup);
	window.removeEventListener("blur", clearSpaceHeld);
	window.removeEventListener("pagehide", flushView);
	document.removeEventListener("visibilitychange", handleVisibilityChange);
	editor.spaceHeld = false;
	leaveBoard();
	editor.destroy();
	assets.destroy();
});
</script>

{#snippet prompts()}
	<div class="board-prompts">
		{#if sound.blocked && !presenting && !watching}
			<button type="button" class="board-prompt" onclick={() => scriptStage?.media.unlock()}>
				<VolumeX class="h-3.5 w-3.5" />
				{m.board_sound_enable({}, { locale })}
			</button>
		{/if}
		{#if cameraAway && !presenting && !(animationOpen && authoring)}
			<button type="button" class="board-prompt" onclick={() => editor.setCameraPolicy("follow")}>
				<LocateFixed class="h-3.5 w-3.5" />
				{m.board_camera_return({}, { locale })}
			</button>
		{/if}
		<BoardSenseChip stage={scriptStage} consent={senseConsent} recordingSince={inputRecorder.startedAt} onStopRecording={inputRecorder.toggle} />
	</div>
{/snippet}

{#snippet appearancePopover()}
	<BoardAppearancePopover
		{editor}
		{backdropStatus}
		stage={scriptStage}
		onOpenSource={openFile}
		onClose={() => closePopover("appearance")}
	/>
{/snippet}

{#snippet playKeys()}
	<BoardPlayKeys {editor} {playing} {isMobile} {onReset} {onTogglePlay} />
{/snippet}

<svelte:window onpointerdowncapture={dismissPopover} />

<div
	bind:this={panel}
	class="board-panel flex h-full min-w-0 flex-col bg-bg-primary"
	class:board-panel--presenting={presenting}
	style:--board-present-backdrop={presenting ? presentBackdrop : undefined}
	data-drawer-swipe-ignore
>
	{#if (syncError || editor.saveError) && !presenting}
		<div
			class="board-sync-notice flex shrink-0 items-center gap-2 border-b border-error-soft/20 bg-error-bg px-3 py-1.5 text-[11px] text-error-soft"
		>
			<span class="min-w-0 flex-1 truncate">{m.board_sync_paused({}, { locale })}</span>
			<button type="button" class="action-btn" onclick={retrySync}>{m.common_retry({}, { locale })}</button>
		</div>
	{/if}

	<div
		class="board-surface relative min-h-0 flex-1 bg-bg-primary"
		class:board-surface--animating={animationOpen && authoring && !presenting}
		class:board-surface--recording={editor.recording}
		role="application"
		use:blockPageZoom
	>
		{#if videoExport?.state && !presenting}
			{@const job = videoExport.state}
			<div class="board-job" class:board-job--error={job.status === "failed"} role="status" aria-live="polite">
				{#if job.status === "running"}
					<Spinner class="h-3.5 w-3.5" />
					<span>{job.progress === null ? m.board_video_exporting({}, { locale }) : m.board_video_exporting_percent({ percent: Math.round(job.progress * 100) }, { locale })}</span>
				{:else if job.status === "done"}
					<span class="min-w-0 truncate" title={job.path}>{m.board_video_exported({ name: job.path.slice(job.path.lastIndexOf("/") + 1) }, { locale })}</span>
					<button type="button" class="board-job-action" onclick={() => { void openFile(job.path); videoExport.dismiss(); }}>{m.board_video_open({}, { locale })}</button>
				{:else}
					<span class="min-w-0 truncate" title={job.message}>{m.board_video_failed({}, { locale })}{job.message ? ` · ${job.message}` : ""}</span>
				{/if}
				{#if job.status !== "running"}
					<button type="button" class="board-job-close" aria-label={m.common_close({}, { locale })} onclick={() => videoExport.dismiss()}><X class="h-3 w-3" /></button>
				{/if}
			</div>
		{/if}
		{#if playing && onTogglePlay && !presenting}
			<div class="board-job" role="status">
				<Gamepad2 class="h-3.5 w-3.5" />
				<span class="min-w-0 truncate">{m.board_play_banner({}, { locale })}</span>
				<button type="button" class="board-job-action" onclick={onTogglePlay}>{m.board_play_exit({}, { locale })}</button>
			</div>
		{/if}
		{#if !promptsDocked}
			<div class="board-prompts-float" class:board-prompts-float--raised={watching}>{@render prompts()}</div>
		{/if}
		{#if notice}
			<div class="board-notice" class:board-notice--error={notice.error} role="status" aria-live="polite">
				{notice.text}
			</div>
		{/if}

		<BoardStage
			bind:this={stageView}
			onPointer={dragToTimeline}
			onStageReady={(stage) => {
				scriptStage = stage;
				onStageReady?.(stage);
			}}
			lod={boardLod}
			prefetch={forced?.prefetch}
			drawViews={forced?.drawViews}
			{editor}
			playback={activePlayback}
			{assets}
			{active}
			presence={collaboration}
			space={spaceId}
			editable={editable && !presenting}
			uploadModelCover={recordsCovers && !signals.saveData ? sdk.publicAssets.uploadBoardModelCover : undefined}
			assetSource={resolvedAssetSource}
			onOpenFile={openMediaSource}
			onAddLinks={addLinks}
			onOpenInPlace={openInPlace}
			views={itemViews}
			onRunningChange={(ids) => { running = ids; }}
			onSurfaceChange={handleSurfaceChange}
			bottomInset={playbackBarInset}
			onExportReady={(bridge) => { exportBridge = bridge; }}
			onBackdropChange={(status) => { backdropStatus = status; }}
			onContextMenu={handleContextMenu}
			onActivate={openItem}
			{relatedIds}
			senseConsent={senseConsent.has}
			fullscreenElement={() => panel}
		/>

		{#if collaboration && !presenting}
			<BoardCollaboratorOverlay
				presence={collaboration}
				profiles={room ? room.profiles : collaborators}
				onOpenActivity={(activity) => { void onOpenActivity?.(activity); }}
			/>
		{/if}

		{#if !editor.hasContent && authoring}
			<BoardEmptyState
				onAddText={() => editor.beginTextDraft(editor.viewCenter())}
				onAddShape={() => editor.addShape(editor.viewCenter())}
			/>
		{/if}

		{#if editable}
			<BoardTextEditor {editor} stage={scriptStage} />
		{/if}
		<BoardMediaPlayer
			{editor}
			assetSource={resolvedAssetSource}
			{playingId}
			{active}
			surface={surfaceSize}
			onClose={closeInPlace}
		/>
		<BoardFrameNav
			{editor}
			{isMobile}
			onReact={collaboration ? (reaction, at) => collaboration.react(reaction, at) : undefined}
		/>
		{#if !presenting}
			{#if authoring && !isMobile}
				<BoardSelectionToolbar
					{editor}
					hidden={contextMenu !== null}
					itemActions={toolbarActions}
					onAddTaskResults={addTaskResults}
					onShowSource={showSource}
					onRegenerateTask={generates ? regenerateTask : undefined}
					onAddToGeneration={generates ? addSelectionToGeneration : undefined}
					{regeneratingItemId}
				/>
				<BoardArrowToolbar {editor} />
			{/if}
			{#if sessionActions.reply}
				{#key sessionActions.reply.id}
					<BoardSessionReply
						{editor}
						spaceId={sessionActions.reply.spaceId}
						sessionId={sessionActions.reply.sessionId}
						onClose={sessionActions.closeReply}
					/>
				{/key}
			{/if}
			{#if isMobile && !watching}
				<BoardMobileChrome
					onAddLink={() => openLink()}
					{editor}
					readonly={!authoring}
					{appearanceOpen}
					{generationOpen}
					timelineOpen={animationOpen}
					onToggleAppearance={() => togglePopover("appearance")}
					onToggleGeneration={generates ? () => togglePopover("generation") : undefined}
					onToggleTimeline={authoring || hasAnimations ? toggleAnimation : undefined}
					onExport={exportBridge ? () => openExport() : undefined}
					onReplay={history ? () => { replayOpen = true; } : undefined}
					onPresent={hasFrames ? () => present() : undefined}
					contextMenuOpen={contextMenu !== null}
					lead={hasPlayKeys ? playKeys : undefined}
					{prompts}
				/>
				{#if authoring && appearanceOpen}
					<div class="board-appearance-sheet" data-board-popover>{@render appearancePopover()}</div>
				{/if}
			{/if}
			{#if scriptPanelOpen && scriptItemId && scriptStatus}
				<BoardScriptPanel
					{editor}
					ownerId={scriptItemId}
					status={scriptStatus}
					placement={isMobile ? "sheet" : "floating"}
					onOpenSource={openFile}
					onRestart={() => { if (scriptItemId) restartScript(scriptItemId); }}
					onClose={() => closePopover("script")}
				/>
			{/if}
			{#if authoring && linkRequest}
				{#key linkRequest}
					<BoardLinkPopover initialUrl={linkRequest.url} onAdd={addLink} onClose={() => closePopover("link")} />
				{/key}
			{/if}
			{#if generates && spaceId && generationOpen}
				<BoardGenerationComposer
					{editor}
					{spaceId}
					{boardId}
					assetSource={resolvedAssetSource}
					selectionAddRequest={generationSelectionRequest}
					onClose={() => closePopover("generation")}
				/>
			{/if}
			{#if !isMobile && !watching}
				<div class="board-bottom-bar">
					<div class="board-bottom-side"></div>
					{#if authoring}
						<BoardFloatingToolbar
							{editor}
							covered={contextMenu !== null || generationOpen || linkRequest !== null}
							{generationOpen}
							timelineOpen={animationOpen}
							onToggleGeneration={generates ? () => togglePopover("generation") : undefined}
							onToggleTimeline={toggleAnimation}
							{prompts}
						/>
					{/if}
					<div class="board-bottom-side board-bottom-side--end">
						{#if authoring && appearanceOpen}
							<div class="board-appearance-anchor" data-board-popover>{@render appearancePopover()}</div>
						{/if}
						<BoardZoomMenu
							{editor}
							timelineOpen={animationOpen}
							onToggleTimeline={!authoring && hasAnimations ? toggleAnimation : undefined}
							{appearanceOpen}
							onToggleAppearance={authoring ? () => togglePopover("appearance") : undefined}
							onPresent={hasFrames ? () => present() : undefined}
							lead={hasPlayKeys ? playKeys : undefined}
						/>
					</div>
				</div>
			{/if}
			{#if watching}
				<BoardPlaybackBar
					bind:this={playbackBar}
					{editor}
					playback={activePlayback}
					media={scriptStage?.media ?? null}
					{sound}
					cover={!onPlayback}
					inset={playbackBarInset}
					onPlayback={sendPlayback}
					onClose={closeAnimation}
				/>
			{/if}
		{/if}

		{#if replayOpen && history && spaceId}
			{#await import("#lib/components/board/BoardReplayView.svelte") then { default: BoardReplayView }}
				<BoardReplayView
					{boardId}
					{path}
					{spaceId}
					{assets}
					assetSource={resolvedAssetSource}
					initialDocument={editor.document}
					initialCamera={editor.camera}
					profiles={collaborators}
					{isMobile}
					fetchHistory={history.fetchHistory}
					fetchDocument={history.fetchDocument}
					{liveVersion}
					onClose={() => { replayOpen = false; }}
				/>
			{/await}
		{/if}

		{#if contextMenu}
			<BoardContextMenu
				{editor}
				editable={authoring}
				itemActions={menuActions}
				onOpenFile={openMediaSource}
				onAddLink={authoring ? () => openLink("", contextMenuAt) : undefined}
				onAddTaskResults={authoring ? addTaskResults : undefined}
				onShowSource={showSource}
				onOpenTask={onOpenTask ? openTaskRun : undefined}
				onRegenerateTask={generates ? regenerateTask : undefined}
				{regeneratingItemId}
				onAddToGeneration={generates ? addSelectionToGeneration : undefined}
				position={contextMenu}
				sheet={isMobile}
				onCopy={() => { copySelection(); }}
				onCopyLink={shareUrl ? () => void copyViewLink() : undefined}
				onPresent={present}
				onReact={collaboration && scriptStage ? (reaction) => reactAt(reaction, contextMenu) : undefined}
				onExport={exportBridge ? () => openExport() : undefined}
				onReplay={history ? () => { contextMenu = null; replayOpen = true; } : undefined}
				onAnimate={authoring ? () => { contextMenu = null; popover = null; animationOpen = true; } : undefined}
				onAppearance={authoring ? () => { contextMenu = null; popover = { kind: "appearance" }; } : undefined}
				onClose={() => { contextMenu = null; }}
			/>
		{/if}
	</div>

	{#if animationOpen && authoring && !presenting}
		<BoardAnimationDock
			bind:this={dock}
			onDropResources={dropOnTimeline}
			{editor}
			{isMobile}
			playback={activePlayback}
			inputRecorder={canRecord ? inputRecorder : undefined}
			onPlayback={sendPlayback}
			onExport={exportBridge ? (animationId) => openExport({ mode: "video", animationId }) : undefined}
			onClose={closeAnimation}
		/>
	{/if}
</div>

<BoardExportDialog
	open={exportOpen}
	intent={exportIntent}
	onClose={() => { exportOpen = false; }}
	document={editor.document}
	bridge={exportBridge}
	title={path}
	selection={editor.selection}
	view={exportView}
	playhead={viewPlayhead}
	{videoBlocked}
	inputs={recordedInputs}
	onExportVideo={(request) => void exportVideo(request)}
/>

<style>
	.board-panel--presenting,
	.board-panel--presenting .board-surface {
		background: var(--board-present-backdrop);
	}

	.board-surface--animating::after {
		content: "";
		position: absolute;
		inset: 0;
		z-index: 20;
		box-shadow: inset 0 0 0 2px color-mix(in srgb, var(--brand) 35%, transparent);
		pointer-events: none;
		transition: box-shadow 150ms ease;
	}

	.board-surface--animating.board-surface--recording::after {
		box-shadow: inset 0 0 0 2px color-mix(in srgb, var(--error-500) 70%, transparent);
	}

	.board-bottom-bar {
		position: absolute;
		right: 14px;
		bottom: calc(14px + env(safe-area-inset-bottom, 0px));
		left: 14px;
		z-index: 25;
		display: flex;
		align-items: flex-end;
		gap: 8px;
		pointer-events: none;
	}
	.board-bottom-bar:has(.board-appearance-anchor) {
		z-index: 30;
	}
	.board-bottom-side {
		display: flex;
		flex: 1 1 0;
		justify-content: flex-end;
		min-width: 0;
	}
	.board-bottom-side--end {
		position: relative;
		min-width: max-content;
	}

	.board-appearance-anchor {
		position: absolute;
		right: 0;
		bottom: calc(100% + 8px);
		pointer-events: auto;
	}

	.board-appearance-sheet {
		position: absolute;
		right: 12px;
		bottom: 74px;
		left: 12px;
		z-index: 30;
	}
	.board-appearance-sheet :global(.appearance-popover) {
		width: min(360px, 100%);
		margin-inline: auto;
	}

	.board-notice {
		position: absolute;
		top: 12px;
		left: 50%;
		z-index: 32;
		max-width: min(420px, calc(100% - 24px));
		transform: translateX(-50%);
		border: 1px solid var(--border-subtle);
		border-radius: 7px;
		background: var(--bg-elevated);
		padding: 7px 10px;
		color: var(--text-secondary);
		font-size: 11px;
		box-shadow: 0 8px 20px color-mix(in srgb, var(--overlay-scrim-strong) 12%, transparent);
	}

	.board-job {
		position: absolute;
		top: 12px;
		left: 50%;
		z-index: 32;
		display: inline-flex;
		align-items: center;
		gap: 8px;
		max-width: min(420px, calc(100% - 24px));
		height: 30px;
		transform: translateX(-50%);
		border: 1px solid var(--border-subtle);
		border-radius: 999px;
		background: var(--bg-elevated);
		padding: 0 6px 0 12px;
		color: var(--text-secondary);
		font-size: 12px;
		font-variant-numeric: tabular-nums;
		box-shadow: 0 8px 20px color-mix(in srgb, var(--overlay-scrim-strong) 12%, transparent);
	}
	.board-job--error { color: var(--color-error-soft); }
	.board-job-action {
		border-radius: 999px;
		padding: 2px 8px;
		color: var(--brand-muted-fg);
		font-weight: 600;
	}
	.board-job-action:hover,
	.board-job-close:hover { background: var(--bg-hover); }
	.board-job-close {
		display: inline-grid;
		place-items: center;
		width: 22px;
		height: 22px;
		border-radius: 999px;
		color: var(--text-tertiary);
	}

	.board-prompts {
		display: flex;
		align-items: center;
		flex-wrap: wrap;
		justify-content: center;
		gap: 8px;
		pointer-events: none;
	}
	.board-prompts-float {
		position: absolute;
		bottom: 16px;
		left: 50%;
		z-index: 32;
		transform: translateX(-50%);
		pointer-events: none;
	}
	.board-prompts-float--raised { bottom: 64px; }
	.board-prompt {
		display: inline-flex;
		align-items: center;
		gap: 6px;
		height: 32px;
		pointer-events: auto;
		border: 1px solid var(--border-subtle);
		border-radius: 999px;
		background: var(--bg-elevated);
		padding: 0 14px;
		color: var(--text-primary);
		font-size: 12px;
		font-weight: 500;
		box-shadow: 0 8px 20px color-mix(in srgb, var(--overlay-scrim-strong) 12%, transparent);
	}
	.board-prompt:hover { background: var(--bg-hover); }

	.board-notice--error {
		border-color: var(--color-error-soft);
		background: var(--color-error-bg);
		color: var(--color-error-soft);
	}
</style>
