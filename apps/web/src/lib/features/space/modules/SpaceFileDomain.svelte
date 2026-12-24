<script lang="ts">
import type { ResourceAppTarget } from "@cohub/protocol";
import type { AppNavigationOpenMessage } from "@cohub/protocol/app-navigation";
import type { AppWindowState } from "@cohub/protocol/app-runtime";
import type { AppComposerChip } from "@cohub/protocol/app-surface";
import type {
	SpacePublicEndpoint,
	SpacePublicEndpoints,
} from "@cohub/protocol/ports";
import type {
	AppRecord,
	AppRuntimeShellContext,
	SpacePendingDiffFileResponse,
	SpacePresenceUser,
	SpaceRecord,
} from "@neta-art/cohub";
import type { BoardDocument } from "@neta-art/cohub/board";
import type { BoardAutomationActivity } from "@neta-art/cohub/board/presence";
import { fade } from "svelte/transition";
import type { BoardCollaboratorProfile } from "#lib/board/board-collaborator.ts";
import type { BoardRuntimeViewState } from "#lib/board/runtime/board-runtime.ts";
import AppPublishDialog from "#lib/components/AppPublishDialog.svelte";
import ResizeHandle from "#lib/components/ResizeHandle.svelte";
import WorkspaceWindowsPane from "#lib/components/WorkspaceWindowsPane.svelte";
import type { AppSurfaceHost } from "#lib/features/app/surface-host.ts";
import type { FilePreviewModel } from "#lib/file-preview-model.ts";
import { getLocale } from "#lib/i18n/locale.svelte.ts";
import type { ResizeStart } from "#lib/layout/pointer-resize.ts";
import { DURATION_PANEL_FADE_COLLAPSE, easeOut } from "#lib/motion.ts";
import { m } from "#lib/paraglide/messages.js";
import type { FileViewMode } from "#lib/resource-kit/diff.ts";
import type { SpaceFsNode } from "#lib/space-fs.ts";
import { buildPublicAppRoute } from "#lib/space-routes.ts";
import { patchCachedSpaceList } from "#lib/stores/space-list-cache.ts";
import { cacheSpaceRecordSoon } from "#lib/stores/space-record-cache.ts";
import type { LocalUploadEntry } from "#lib/upload-entries.ts";
import type { ResolveWorkspaceAsset } from "#lib/workspace-assets.ts";
import type { WorkspaceFileLinkTarget } from "#lib/workspace-file-links.ts";
import WorkspaceSidePanel from "../side-panel/WorkspaceSidePanel.svelte";
import type { WorkspaceSidePanelController } from "../side-panel/workspace-side-panel-controller.svelte.ts";
import AppWindow from "./AppWindow.svelte";
import type { InlineAppPreview } from "./app-window-controller.svelte.ts";
import { parseAppWindowKey } from "./app-window-key.ts";
import BoardWindow from "./BoardWindow.svelte";
import type { InlineBoardPanelState } from "./board-window-controller.svelte.ts";
import DisplayWindow from "./DisplayWindow.svelte";
import type { DisplayTab } from "./display-window-controller.svelte.ts";
import type { FileWorkspaceInlineFile } from "./file-workspace-controller.svelte.ts";
import InlineFilePanel from "./InlineFilePanel.svelte";
import PortWindow from "./PortWindow.svelte";
import type { PreviewChrome } from "./preview-header.ts";
import { appWindowSyncStatus, type Window } from "./windows.ts";
import type { WorkspaceAppLaunch } from "./workspace-app-open.ts";

type PublishTarget = {
	targetType: "file" | "directory" | "port";
	targetRef: string;
} | null;

export type SpaceFileDomainProps = {
	spaceId: string;
	sidePanel: WorkspaceSidePanelController;
	hasSession: boolean;
	canViewTasks: boolean;
	canManageCronjobs: boolean;
	activeSpaceResource: ResourceAppTarget | null;
	onOpenResource: (target: ResourceAppTarget) => void;
	spaceOwnerUsername: string | null;
	spaceSlug: string | null;
	spaceHasMinimalAccess: boolean;
	activeFsReadonly: boolean;
	activeCheckpointId: string | null;
	canEditFiles: boolean;
	activeFsSidebarSubtitle: string;
	isMobile: boolean;
	isPreviewMobile?: boolean;
	isRightDrawerVisible: boolean;
	previewFocusMode: boolean;
	previewMainHidden: boolean;
	rightSidebarCollapsed: boolean;
	rightSidebarWidth: number;
	rightDragOffsetPx: number;
	rightIsDragging: boolean;
	fileTree: SpaceFsNode[];
	fileTreeLoading: boolean;
	fileTreeError: string | null;
	selectedFilePath: string;
	inlineFile: FileWorkspaceInlineFile | null;
	inlineFileTabs: FileWorkspaceInlineFile[];
	activeInlineFilePath: string | null;
	inlineFileCanGoBack: boolean;
	inlineBoard: InlineBoardPanelState | null;
	inlineBoardTabs: InlineBoardPanelState[];
	activeInlineBoardPath: string | null;
	/** Display identities for board collaborator cursors and automation markers. */
	boardCollaborators?: Map<string, BoardCollaboratorProfile>;
	onOpenBoardActivity?: (
		activity: BoardAutomationActivity,
	) => void | Promise<void>;
	inlinePortPreview: { port: string; url: string } | null;
	inlinePortTabs: { port: string; url: string }[];
	activeInlinePort: string | null;
	inlineAppTabs: InlineAppPreview[];
	/** App tabs whose background surfaces are kept mounted (MRU window). */
	retainedAppKeys: ReadonlySet<string>;
	appShell: AppRuntimeShellContext;
	activeInlineAppKey: string | null;
	displayTabs: DisplayTab[];
	activeDisplay: string | null;
	displayNames: Record<string, string>;
	canControlDisplays: boolean;
	onlineUsers: SpacePresenceUser[];
	activeWindowKind: Window["kind"] | null;
	inlinePortEndpoint: SpacePublicEndpoint | null;
	previewEndpoints: SpacePublicEndpoints;
	inlineFilePreview: FilePreviewModel;
	inlineFileViewMode: FileViewMode;
	inlineFileDiff: SpacePendingDiffFileResponse | null;
	inlineFileDiffLoading: boolean;
	inlineFileDiffError: string | null;
	inlineFileCopied: boolean;
	inlineFileApp: AppRecord | null;
	inlineFileZoom: number;
	inlineFilePanX: number;
	inlineFilePanY: number;
	inlineFileDragging: boolean;
	uploadPaneVisible: boolean;
	uploadPaneTargetDir: string;
	pendingUploadFiles: File[];
	pendingUploadEntries: LocalUploadEntry[];
	appPublishTarget: PublishTarget;
	onSpaceUpdated: (space: SpaceRecord) => void;
	onMobileRightDrawerClose: () => void;
	onSetUploadPaneVisible: (visible: boolean) => void;
	onToggleDirectory: (node: SpaceFsNode) => void | Promise<void>;
	onRefreshFileTree: () => void | Promise<void>;
	onCreateFile: (parentPath: string) => void | Promise<void>;
	onCreateBoard: (parentPath: string) => void | Promise<void>;
	onCreateDir: (parentPath: string) => void | Promise<void>;
	onRenameNode: (node: SpaceFsNode) => void | Promise<void>;
	onMoveNode: (node: SpaceFsNode, targetDir: string) => void | Promise<void>;
	onDeleteNode: (node: SpaceFsNode) => void | Promise<void>;
	onDownloadNode: (node: SpaceFsNode) => void | Promise<void>;
	onUploadFiles: (
		files: File[] | LocalUploadEntry[],
		targetDir: string,
	) => void;
	onInsertPathReference: (path: string) => void;
	/** Opens a file the way the viewer asked for it: its handler App, or built in. */
	onOpenWorkspaceFile: (path: string) => void | Promise<void>;
	/** Lets the viewer pick which App opens this file, just this once. */
	onOpenFileWith: (path: string) => void;
	onOpenSpaceFile: (path: string, spaceId: string) => void | Promise<void>;
	onOpenLinkedInlineFile: (
		target: string | WorkspaceFileLinkTarget,
	) => void | Promise<void>;
	resolveWorkspaceAsset: ResolveWorkspaceAsset;
	onOpenTask: (taskRunId: string, spaceId?: string) => void | Promise<void>;
	onOpenApp: (app: WorkspaceAppLaunch) => void;
	onOpenSession: (sessionId: string, spaceId: string) => void | Promise<void>;
	onRevealPath: (path: string) => void | Promise<void>;
	onJumpToTurn?: (sequence: number) => void | Promise<void>;
	onOpenTaskBrowser?: () => void | Promise<void>;
	onActivateInlineFile: (path: string) => void;
	onCloseInlineFileTab: (path: string) => void;
	onActivateInlineBoard: (path: string) => void;
	onCloseInlineBoardTab: (path: string) => void;
	onActivateInlinePort: (port: string) => void;
	onCloseInlinePortTab: (port: string) => void;
	onActivateDisplay: (display: string) => void;
	onCloseDisplayTab: (display: string) => void;
	/** App windows are addressed by window key; see `app-window-key`. */
	onActivateInlineApp: (key: string) => void;
	onCloseInlineAppTab: (key: string) => void;
	onRetryInlineApp: (key: string) => void;
	onRegisterAppSurface: (key: string, host: AppSurfaceHost | null) => void;
	onAppComposerChip: (key: string, chip: AppComposerChip | null) => void;
	onAppWindowState: (key: string, state: AppWindowState) => void;
	onNavigationOpen?: (message: AppNavigationOpenMessage) => Promise<{
		handled: boolean;
		reason?: "unsupported" | "invalid_target" | "inaccessible" | "timeout";
		call?:
			| { ok: true; result?: unknown }
			| { ok: false; code: string; message: string };
	}>;
	onBackInlineFile: () => void | Promise<void>;
	onDownloadInlineFile: () => void | Promise<void>;
	onRetryInlineFile?: () => void | Promise<void>;
	onCopyInlineFileContent: () => void | Promise<void>;
	onUpdateInlineFileDraft: (path: string, draft: string) => void;
	onRetryInlineFileSave: () => void | Promise<void>;
	onOverwriteInlineFile: () => void | Promise<void>;
	onReloadInlineFile: () => void | Promise<void>;
	onOpenInlinePort: (port: string, url: string) => void;
	onCommitInlineBoard: (
		boardId: string,
		patch: import("@cohub/protocol").BoardPatch,
	) => void | Promise<void>;
	onPlayInlineBoard: (
		boardId: string,
		command: import("@cohub/protocol").BoardPlaybackCommand,
	) => Promise<import("@cohub/protocol").BoardPlaybackSnapshot | null>;
	onRetryInlineBoardSave: (boardId: string) => void | Promise<void>;
	newChatBackgroundBoardPath: string | null;
	onToggleNewChatBackground?: (path: string, enabled: boolean) => void;
	onTogglePreviewFocusMode: () => void | Promise<void>;
	onTogglePreviewMain: () => void | Promise<void>;
	treeResize: ResizeStart;
	treeVisible?: boolean;
	onToggleTree?: () => void;
	onEditResourceLabels: (
		type: "file",
		path: string,
		anchorEl?: HTMLElement | null,
	) => void | Promise<void>;
	onInsertFilePathReference: (path: string) => void;
	onGetFileActionNode: (path: string) => SpaceFsNode;
	onUploadComplete: () => void | Promise<void>;
	onOpenAppPublish: (type: "file" | "directory" | "port", ref: string) => void;
	onOpenMarketplace: () => void;
	onOpenInstalledApp: (app: import("@cohub/protocol").InstalledApp) => void;
	onCloseAppPublish: () => void;
	onVisibleLinesChange?: (
		path: string,
		range: { start: number; end: number } | null,
	) => void;
	onBoardViewStateChange?: (state: BoardRuntimeViewState) => void;
};

let {
	spaceId,
	sidePanel,
	hasSession,
	canViewTasks,
	canManageCronjobs,
	activeSpaceResource,
	onOpenResource,
	spaceOwnerUsername,
	spaceSlug,
	spaceHasMinimalAccess,
	activeFsReadonly,
	activeCheckpointId,
	canEditFiles,
	activeFsSidebarSubtitle,
	isMobile,
	isPreviewMobile = isMobile,
	isRightDrawerVisible,
	previewFocusMode,
	previewMainHidden,
	rightSidebarCollapsed,
	rightSidebarWidth,
	rightDragOffsetPx,
	rightIsDragging,
	fileTree,
	fileTreeLoading,
	fileTreeError,
	selectedFilePath,
	inlineFile,
	inlineFileTabs,
	activeInlineFilePath,
	inlineFileCanGoBack,
	inlineBoard,
	inlineBoardTabs,
	activeInlineBoardPath,
	boardCollaborators,
	onOpenBoardActivity,
	inlinePortPreview,
	inlinePortTabs,
	activeInlinePort,
	inlineAppTabs,
	retainedAppKeys,
	appShell,
	activeInlineAppKey,
	displayTabs,
	activeDisplay,
	displayNames,
	canControlDisplays,
	onlineUsers,
	activeWindowKind,
	inlinePortEndpoint,
	previewEndpoints,
	inlineFilePreview,
	inlineFileViewMode = $bindable(),
	inlineFileDiff,
	inlineFileDiffLoading,
	inlineFileDiffError,
	inlineFileCopied,
	inlineFileApp,
	inlineFileZoom = $bindable(),
	inlineFilePanX = $bindable(),
	inlineFilePanY = $bindable(),
	inlineFileDragging,
	uploadPaneVisible,
	uploadPaneTargetDir,
	pendingUploadFiles,
	pendingUploadEntries,
	appPublishTarget = $bindable(),
	onSpaceUpdated,
	onMobileRightDrawerClose,
	onSetUploadPaneVisible,
	onToggleDirectory,
	onRefreshFileTree,
	onCreateFile,
	onCreateBoard,
	onCreateDir,
	onRenameNode,
	onMoveNode,
	onDeleteNode,
	onOpenWorkspaceFile,
	onOpenFileWith,
	onDownloadNode,
	onUploadFiles,
	onInsertPathReference,
	onOpenSpaceFile,
	onOpenLinkedInlineFile,
	resolveWorkspaceAsset,
	onOpenTask,
	onOpenApp,
	onOpenSession,
	onRevealPath,
	onJumpToTurn,
	onOpenTaskBrowser,
	onActivateInlineFile,
	onCloseInlineFileTab,
	onActivateInlineBoard,
	onCloseInlineBoardTab,
	onActivateInlinePort,
	onCloseInlinePortTab,
	onActivateDisplay,
	onCloseDisplayTab,
	onActivateInlineApp,
	onCloseInlineAppTab,
	onRetryInlineApp,
	onRegisterAppSurface,
	onAppComposerChip,
	onAppWindowState,
	onNavigationOpen = undefined,
	onBackInlineFile,
	onDownloadInlineFile,
	onRetryInlineFile,
	onCopyInlineFileContent,
	onUpdateInlineFileDraft,
	onRetryInlineFileSave,
	onOverwriteInlineFile,
	onReloadInlineFile,
	onOpenInlinePort,
	onCommitInlineBoard,
	onPlayInlineBoard,
	onRetryInlineBoardSave,
	newChatBackgroundBoardPath,
	onToggleNewChatBackground,
	onTogglePreviewFocusMode,
	onTogglePreviewMain,
	treeResize,
	treeVisible = true,
	onToggleTree,
	onEditResourceLabels,
	onInsertFilePathReference,
	onGetFileActionNode,
	onUploadComplete,
	onOpenAppPublish,
	onOpenMarketplace,
	onOpenInstalledApp,
	onCloseAppPublish,
	onVisibleLinesChange,
	onBoardViewStateChange,
}: SpaceFileDomainProps = $props();

function closeMobileDrawerIfNeeded(mobile: boolean) {
	if (mobile) onMobileRightDrawerClose();
}

function openSpacePath(path: string) {
	void onOpenWorkspaceFile(path);
}

function appPublicHref(appSlug: string) {
	return spaceOwnerUsername && spaceSlug
		? buildPublicAppRoute({ username: spaceOwnerUsername, spaceSlug, appSlug })
		: null;
}

function publishInlineFile() {
	if (inlineFile?.response) onOpenAppPublish("file", inlineFile.response.path);
}

function handleSpaceUpdated(nextSpace: SpaceRecord) {
	onSpaceUpdated(nextSpace);
	cacheSpaceRecordSoon(nextSpace);
	patchCachedSpaceList((items) =>
		items.map((item) => (item.id === spaceId ? nextSpace : item)),
	);
}
const fileName = (path: string | undefined) => path?.split("/").pop();

const windows = $derived([
	...inlineFileTabs.map((tab) => ({
		kind: "file" as const,
		key: tab.path,
		label: tab.response?.name ?? tab.path.split("/").pop() ?? tab.path,
		title: tab.path,
		syncStatus: tab.syncStatus,
		active: activeWindowKind === "file" && tab.path === activeInlineFilePath,
	})),
	...inlineBoardTabs.map((tab) => ({
		kind: "board" as const,
		key: tab.path,
		label: tab.path.split("/").pop() ?? tab.path,
		title: tab.path,
		syncStatus: tab.saveError
			? ("error" as const)
			: tab.saving
				? ("saving" as const)
				: ("idle" as const),
		active: activeWindowKind === "board" && tab.path === activeInlineBoardPath,
	})),
	...inlinePortTabs.map((tab) => ({
		kind: "port" as const,
		key: tab.port,
		label: `:${tab.port}`,
		title: tab.url,
		syncStatus: "idle" as const,
		active: activeWindowKind === "port" && tab.port === activeInlinePort,
	})),
	...displayTabs.map((tab) => ({
		kind: "display" as const,
		key: tab.display,
		label: displayNames[tab.display] ?? tab.display,
		title: displayNames[tab.display] ?? tab.display,
		syncStatus: "idle" as const,
		active: activeWindowKind === "display" && tab.display === activeDisplay,
	})),
	...inlineAppTabs.map((tab) => ({
		kind: "app" as const,
		key: tab.key,
		// A file window is the file; the App behind it is an implementation detail.
		label:
			tab.windowState.title ?? fileName(tab.invocation.file?.path) ?? tab.label,
		title: tab.invocation.file?.path ?? tab.detail?.publicUrl ?? tab.label,
		syncStatus: tab.error
			? ("error" as const)
			: tab.flushing
				? ("saving" as const)
				: appWindowSyncStatus(tab.windowState),
		active: activeWindowKind === "app" && tab.key === activeInlineAppKey,
	})),
]);

/** App tabs whose surfaces stay mounted while inactive (MRU keep-alive). */
const retainedAppTabs = $derived(
	inlineAppTabs.filter((tab) => retainedAppKeys.has(tab.key)),
);

const locale = $derived(getLocale());

/** Universal preview chrome shared by every panel's header. */
const chrome = $derived<PreviewChrome>({
	focus: previewFocusMode,
	mainHidden: previewMainHidden,
	treeVisible,
	onToggleFocus: onTogglePreviewFocusMode,
	onToggleMain: onTogglePreviewMain,
	onToggleTree,
});

function activateWindow(kind: Window["kind"], key: string) {
	if (kind === "file") onActivateInlineFile(key);
	else if (kind === "board") onActivateInlineBoard(key);
	else if (kind === "port") onActivateInlinePort(key);
	else if (kind === "display") onActivateDisplay(key);
	else onActivateInlineApp(key);
}

function closeWindow(kind: Window["kind"], key: string) {
	if (kind === "file") onCloseInlineFileTab(key);
	else if (kind === "board") onCloseInlineBoardTab(key);
	else if (kind === "port") onCloseInlinePortTab(key);
	else if (kind === "display") onCloseDisplayTab(key);
	else onCloseInlineAppTab(key);
}

function previewContentOut(node: Element) {
	return fade(node, {
		duration: isMobile ? 0 : DURATION_PANEL_FADE_COLLAPSE,
		easing: easeOut,
	});
}
</script>

<WorkspaceWindowsPane
	ariaLabel="Workspace preview"
	open={Boolean(activeWindowKind)}
>
	{#if windows.length > 0}
		<div
			class="relative flex h-full min-w-0 flex-col overflow-hidden"
			hidden={!activeWindowKind}
			inert={!activeWindowKind}
			aria-hidden={!activeWindowKind}
			out:previewContentOut
		>
			<div class="relative min-h-0 flex-1">
{#each inlineFile ? [inlineFile] : [] as file (file.path)}
	<div
		class="h-full min-h-0"
		hidden={activeWindowKind !== "file"}
		inert={activeWindowKind !== "file"}
		aria-hidden={activeWindowKind !== "file"}
	>
		<InlineFilePanel
		inlineFile={file}
		{windows}
		{chrome}
		onActivateWindow={activateWindow}
		onCloseWindow={closeWindow}
		{inlineFileCanGoBack}
		{inlineFilePreview}
		bind:inlineFileViewMode
		{inlineFileDiff}
		{inlineFileDiffLoading}
		{inlineFileDiffError}
		{activeFsReadonly}
		{canEditFiles}
		{inlineFileCopied}
		inlineFileSpaceId={spaceId}
		{inlineFileApp}
		isMobile={isPreviewMobile}
		bind:inlineFileZoom
		bind:inlineFilePanX
		bind:inlineFilePanY
		{inlineFileDragging}
		onBackInlineFile={onBackInlineFile}
		onOpenLinkedInlineFile={onOpenLinkedInlineFile}
		{resolveWorkspaceAsset}
		onDownloadInlineFile={onDownloadInlineFile}
		onRetryInlineFile={onRetryInlineFile}
		onCopyInlineFileContent={onCopyInlineFileContent}
		onUpdateInlineFileDraft={onUpdateInlineFileDraft}
		onRetryInlineFileSave={onRetryInlineFileSave}
		onOverwriteInlineFile={onOverwriteInlineFile}
		onReloadInlineFile={onReloadInlineFile}
		onPublishInlineFile={publishInlineFile}
		onLabelFile={(path: string, anchorEl?: HTMLElement | null) =>
			onEditResourceLabels("file", path, anchorEl)}
		onInsertFilePathReference={onInsertFilePathReference}
		onDownloadFilePath={(path: string) => onDownloadNode(onGetFileActionNode(path))}
		onRenameFilePath={(path: string) => onRenameNode(onGetFileActionNode(path))}
		onDeleteFilePath={(path: string) => onDeleteNode(onGetFileActionNode(path))}
		onVisibleLinesChange={onVisibleLinesChange}
		/>
	</div>
{/each}

{#each inlineBoard ? [inlineBoard] : [] as board (board.path)}
	<div
		class="h-full min-h-0"
		hidden={activeWindowKind !== "board"}
		inert={activeWindowKind !== "board"}
		aria-hidden={activeWindowKind !== "board"}
	>
		<BoardWindow
		board={board}
		windows={windows}
		spaceId={spaceId}
		checkpointId={activeCheckpointId}
		shell={appShell}
		onNavigationOpen={onNavigationOpen}
		active={activeWindowKind === "board"}
		{chrome}
		onActivateWindow={activateWindow}
		onCloseWindow={closeWindow}
		isMobile={isPreviewMobile}
		collaborators={boardCollaborators}
		onOpenActivity={onOpenBoardActivity}
		onCommit={onCommitInlineBoard}
		onPlayback={onPlayInlineBoard}
		onRetrySave={onRetryInlineBoardSave}
		onViewStateChange={onBoardViewStateChange}
		onOpenFile={onOpenSpaceFile}
		onOpenTask={onOpenTask}
		onOpenApp={onOpenApp}
		{onOpenSession}
		newChatBackgroundPath={newChatBackgroundBoardPath}
		{onToggleNewChatBackground}
		/>
	</div>
{/each}

{#if inlinePortPreview}
	<div
		class="h-full min-h-0"
		hidden={activeWindowKind !== "port"}
		inert={activeWindowKind !== "port"}
		aria-hidden={activeWindowKind !== "port"}
	>
		<PortWindow
		windows={windows}
		{chrome}
		onActivateWindow={activateWindow}
		onCloseWindow={closeWindow}
		port={inlinePortPreview.port}
		url={inlinePortEndpoint?.url ?? inlinePortPreview.url}
		status={inlinePortEndpoint?.status ?? "unknown"}
		observedAt={inlinePortEndpoint?.observedAt}
		isMobile={isPreviewMobile}
		onPublish={() => onOpenAppPublish("port", inlinePortPreview!.port)}
		/>
	</div>
{/if}

{#each displayTabs as tab (tab.display)}
	{@const isActiveDisplay =
		activeWindowKind === "display" && tab.display === activeDisplay}
	<div
		class="h-full min-h-0"
		hidden={!isActiveDisplay}
		inert={!isActiveDisplay}
		aria-hidden={!isActiveDisplay}
	>
		<DisplayWindow
			{spaceId}
			displayId={tab.display}
			active={isActiveDisplay}
			{windows}
			{chrome}
			onActivateWindow={activateWindow}
			onCloseWindow={closeWindow}
			isMobile={isPreviewMobile}
			canControl={canControlDisplays}
			people={onlineUsers}
		/>
	</div>
{/each}

{#each retainedAppTabs as tab (tab.id)}
	{@const isActiveApp =
		activeWindowKind === "app" && tab.key === activeInlineAppKey}
	<div
		class="h-full min-h-0"
		hidden={!isActiveApp}
		inert={!isActiveApp}
		aria-hidden={!isActiveApp}
	>
		<AppWindow
			preview={tab}
			active={isActiveApp}
			shell={appShell}
			{windows}
			{chrome}
			onActivateWindow={activateWindow}
			onCloseWindow={closeWindow}
			isMobile={isPreviewMobile}
			onRetry={onRetryInlineApp}
			onRegisterSurface={onRegisterAppSurface}
			onComposerChip={onAppComposerChip}
			onWindowState={onAppWindowState}
			onNavigationOpen={onNavigationOpen}
		/>
	</div>
{/each}
			</div>
		</div>
	{/if}
</WorkspaceWindowsPane>

{#if !isMobile && activeWindowKind && !rightSidebarCollapsed}
	<ResizeHandle label={m.side_panel_resize({}, { locale })} resize={treeResize} layer="workspace" />
{/if}

<WorkspaceSidePanel
	{spaceId}
	{sidePanel}
	{hasSession}
	canViewTasks={canViewTasks && !spaceHasMinimalAccess}
	{canManageCronjobs}
	{activeSpaceResource}
	activeAppWindowId={activeWindowKind === "app" && activeInlineAppKey
		? (parseAppWindowKey(activeInlineAppKey)?.appId ?? null)
		: null}
	onOpenResource={(target, options) => {
		onOpenResource(target);
		closeMobileDrawerIfNeeded(options.mobile);
	}}
	onOpenApp={(app, options) => {
		onOpenApp(app);
		closeMobileDrawerIfNeeded(options.mobile);
	}}
	nodes={spaceHasMinimalAccess ? [] : fileTree}
	selectedPath={selectedFilePath}
	loading={!spaceHasMinimalAccess && fileTreeLoading}
	error={spaceHasMinimalAccess
		? "Files are not available for this shared session."
		: fileTreeError}
	subtitle={activeFsSidebarSubtitle}
	activePort={spaceHasMinimalAccess || activeWindowKind !== "port"
		? null
		: activeInlinePort}
	canWrite={!spaceHasMinimalAccess && canEditFiles && !activeFsReadonly}
	showItemActions={!spaceHasMinimalAccess && !activeFsReadonly}
	draggable={!spaceHasMinimalAccess}
	previewEndpoints={spaceHasMinimalAccess ? {} : previewEndpoints}
	desktopCollapsed={rightSidebarCollapsed}
	desktopWidth={rightSidebarWidth}
	{rightDragOffsetPx}
	{rightIsDragging}
	isDrawerVisible={isRightDrawerVisible}
	{uploadPaneVisible}
	{uploadPaneTargetDir}
	{pendingUploadFiles}
	{pendingUploadEntries}
	onToggle={onToggleDirectory}
	onOpenPath={(path, options) => {
		openSpacePath(path);
		closeMobileDrawerIfNeeded(options.mobile);
	}}
	onOpenWith={(node, options) => {
		onOpenFileWith(node.path);
		closeMobileDrawerIfNeeded(options.mobile);
	}}
	onRevealPath={async (path, options) => {
		// Expand first so the tree can scroll to the row once it is selected.
		await onRevealPath(path);
		openSpacePath(path);
		closeMobileDrawerIfNeeded(options.mobile);
	}}
	onOpenTask={(taskRunId, options) => {
		void onOpenTask(taskRunId);
		closeMobileDrawerIfNeeded(options.mobile);
	}}
	onJumpToTurn={onJumpToTurn
		? (sequence, options) => {
				void onJumpToTurn(sequence);
				closeMobileDrawerIfNeeded(options.mobile);
			}
		: undefined}
	onOpenTaskBrowser={onOpenTaskBrowser ? () => void onOpenTaskBrowser() : undefined}
	onRefresh={onRefreshFileTree}
	onCreateFile={onCreateFile}
	onCreateBoard={onCreateBoard}
	onCreateDir={onCreateDir}
	onRename={onRenameNode}
	onMove={onMoveNode}
	onDelete={onDeleteNode}
	onDownload={onDownloadNode}
	onUpload={onUploadFiles}
	onInsertReference={onInsertPathReference}
	onPublishDirectory={(path, options) => {
		onOpenAppPublish("directory", path);
		closeMobileDrawerIfNeeded(options.mobile);
	}}
	onOpenPort={(port, url, options) => {
		onOpenInlinePort(port, url);
		closeMobileDrawerIfNeeded(options.mobile);
	}}
	onUploadPaneClose={() => onSetUploadPaneVisible(false)}
	onUploadComplete={onUploadComplete}
	onOpenMarketplace={(options) => {
		onOpenMarketplace();
		closeMobileDrawerIfNeeded(options.mobile);
	}}
	onOpenInstalledApp={(app, options) => {
		onOpenInstalledApp(app);
		closeMobileDrawerIfNeeded(options.mobile);
	}}
	{appPublicHref}
/>

<AppPublishDialog
	open={Boolean(appPublishTarget)}
	{spaceId}
	ownerUsername={spaceOwnerUsername}
	{spaceSlug}
	targetType={appPublishTarget?.targetType ?? "file"}
	targetRef={appPublishTarget?.targetRef ?? ""}
	onSpaceUpdated={handleSpaceUpdated}
	onClose={onCloseAppPublish}
/>
