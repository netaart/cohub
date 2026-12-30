<script lang="ts">
import {
	type ResourceAppKind,
	type ResourceAppTarget,
	readResourceAppLaunch,
	readResourceAppTarget,
	resourceAppLaunch,
	resourceAppRef,
	SPACE_INSTALLED_APPS_PATH,
	SPACE_WALLET_UPDATED_EVENT,
	writeResourceAppTarget,
} from "@cohub/protocol";
import type {
	AppNavigationOpenMessage,
	AppNavigationTarget,
} from "@cohub/protocol/app-navigation";
import type { AppComposerChip } from "@cohub/protocol/app-surface";
import type { SpaceFsChangedPayload } from "@cohub/protocol/fs";
import { readRecordedTurnInitiator } from "@cohub/protocol/model";
import type { ChannelEnvelope } from "@cohub/protocol/realtime";
import type {
	AppRecord,
	AppRuntimeShellContext,
	Permission,
	SpaceRecord,
	TaskRunRecord,
	UserProfile,
} from "@neta-art/cohub";
import type { BoardDocument } from "@neta-art/cohub/board";
import type { BoardAutomationActivity } from "@neta-art/cohub/board/presence";
import { Check, Copy } from "lucide-svelte";
import { flushSync, onDestroy, onMount, tick, untrack } from "svelte";
import {
	type AccessState,
	classifyAccessError,
	isBlockingAccessState,
	isUnreachableError,
} from "#lib/access/access-state.ts";
import { canViewSpaceCost } from "#lib/activity.ts";
import { appDisplayTitle } from "#lib/app-page-meta.ts";
import type { BoardCollaboratorProfile } from "#lib/board/board-collaborator.ts";
import { invalidateFilePreviews } from "#lib/board/board-file-preview-source.ts";
import { spaceFsRepo } from "#lib/cache/repositories/space-fs-repo.ts";
import { spaceRecordRepo } from "#lib/cache/repositories/space-record-repo.ts";
import {
	createSpaceFsRefreshCoordinator,
	type SpaceFsRefreshBatch,
} from "#lib/cache/space-fs-refresh-coordinator.ts";
import { reconcileSpaceFsSequence } from "#lib/cache/space-fs-sequence.ts";
import AccessStateView from "#lib/components/AccessStateView.svelte";
import CenteredLoading from "#lib/components/CenteredLoading.svelte";
import OperationMark from "#lib/components/OperationMark.svelte";
import ResizeHandle from "#lib/components/ResizeHandle.svelte";
import ResourceLabelPicker from "#lib/components/ResourceLabelPicker.svelte";
import UserIdentity from "#lib/components/UserIdentity.svelte";
import {
	isThemeCssPath,
	refreshThemeCss,
} from "#lib/custom-theme/theme-css.svelte.ts";
import { isSpaceDanmakuEnabled } from "#lib/danmaku-prefs.ts";
import { createDeferredMount } from "#lib/deferred-mount.svelte.ts";
import {
	cacheInstalledApps,
	invalidateInstalledApps,
	readInstalledApps,
	writeInstalledApps,
} from "#lib/features/app/app-center.ts";
import {
	APP_NAVIGATION_OPEN_EVENT,
	type AppNavigationOpenRequest,
} from "#lib/features/app/app-navigation-request.ts";
import { createAppNavigator } from "#lib/features/app/app-navigator.ts";
import {
	createAppNavigationResolver,
	loadAppPreview,
	resolveAppNavigation,
} from "#lib/features/app/app-open.ts";
import {
	APPS_CHANGED_EVENT,
	dispatchAppDomainsChanged,
	dispatchAppsChanged,
	dispatchInstalledAppsChanged,
} from "#lib/features/app/app-realtime.ts";
import {
	createFileHandlerResolver,
	type FileHandlerApp,
	saveDefaultFileHandler,
} from "#lib/features/app/file-handlers.ts";
import type { AppSurfaceHost } from "#lib/features/app/surface-host.ts";
import {
	type AppSurfaceCallOutcome,
	createAppSurfaceRegistry,
} from "#lib/features/app/surface-registry.ts";
import {
	type DesktopCommandOutcome,
	registerDesktopCommandHost,
} from "#lib/features/desktop-command/bus.ts";
import SpaceGuestApp from "#lib/features/invitations/SpaceGuestApp.svelte";
import {
	createSessionChatHost,
	getSessionTitle,
	subscribeSpaceChannel,
} from "#lib/features/session-chat/index.ts";
import SessionChatPanel from "#lib/features/session-chat/SessionChatPanel.svelte";
import { createSessionRenameController } from "#lib/features/session-chat/session-rename-controller.svelte.ts";
import { setSessionArchived } from "#lib/features/sessions/session-archive.ts";
import { pushHostShortcut } from "#lib/host-bridge.ts";
import { setHostTabDirty } from "#lib/host-tabs.ts";
import { getLocale } from "#lib/i18n/locale.svelte.ts";
// SettingsOverlay removed — settings merged inline into detail page
import {
	isComposingKeyboardEvent,
	isEditableShortcutTarget,
} from "#lib/keyboard.ts";
import {
	parseResourceLabelRealtimePayload,
	syncResourceLabelsToCache,
} from "#lib/labels/resource-label-cache-sync.ts";
import {
	useCanSplitWorkspace,
	useCompactShell,
} from "#lib/layout/compact-shell.svelte.ts";
import type { ResizeSession, ResizeStart } from "#lib/layout/pointer-resize.ts";
import {
	publishSpaceAccess,
	readShellChrome,
} from "#lib/layout/shell-chrome.svelte.ts";
import { DURATION_PANEL } from "#lib/motion.ts";
import { m } from "#lib/paraglide/messages.js";
import {
	parseAppDomainEvent,
	parseAppVersionPublished,
} from "#lib/resource-kit/app.ts";
import { sdk } from "#lib/sdk.ts";
import {
	activateSpaceConfig,
	deactivateSpaceConfig,
	emitBackgroundFileChanged,
	isSpaceConfigPath,
	refreshSpaceConfig,
	type SpaceConfig,
	setNewChatBoardBackground,
	subscribeSpaceConfig,
	subscribeSpaceConfigBackgroundAction,
} from "#lib/space-config.ts";
import type { SpaceFsNode } from "#lib/space-fs.ts";
import { getSpacePublicProfile } from "#lib/space-profile.ts";
import {
	buildSpaceCheckpointRoute,
	buildSpaceCronjobRoute,
	buildSpaceRootRoute,
	buildSpaceSessionRoute,
	buildSpaceTaskRoute,
} from "#lib/space-routes.ts";
import { trackUnsavedWork } from "#lib/stale-client.ts";
import { authStore } from "#lib/stores/auth.svelte.ts";
import { insertComposerSnippet } from "#lib/stores/composer-insert.ts";
import { sessionStore, startSessionSync } from "#lib/stores/session-store.ts";
import { toSpaceIdPath } from "#lib/stores/space-address.ts";
import { cacheSpaceRecordSoon } from "#lib/stores/space-record-cache.ts";
import { mergeCachedTaskRun } from "#lib/stores/task-runs-cache.ts";
import { uiState } from "#lib/stores/ui.svelte.ts";
import { reachability } from "#lib/sync/reachability.ts";
import type { LocalUploadEntry } from "#lib/upload-entries.ts";
import {
	denyWorkspaceAsset,
	type ResolveWorkspaceAsset,
} from "#lib/workspace-assets.ts";
import type { WorkspaceFileLinkTarget } from "#lib/workspace-file-links.ts";
import { PUBLIC_MARKETPLACE_APP_ID } from "$app/env/public";
import {
	beforeNavigate,
	goto,
	type Navigation,
	onNavigate,
} from "$app/navigation";
import { page } from "$app/state";
import { createAppPreviewController } from "./modules/app-window-controller.svelte.ts";
import { appWindowKey, parseAppWindowKey } from "./modules/app-window-key.ts";
import { createBoardWindowController } from "./modules/board-window-controller.svelte.ts";
import DesktopLayerHost from "./modules/DesktopLayerHost.svelte";
import { createDesktopLayerManager } from "./modules/desktop-layer-manager.svelte.ts";
import { createDisplayWindowController } from "./modules/display-window-controller.svelte.ts";
import { createFileWorkspaceController } from "./modules/file-workspace-controller.svelte.ts";
import { classifyInlineFileFsChange } from "./modules/file-workspace-utils.ts";
import {
	MAIN_PANEL_MIN_WIDTH,
	PREVIEW_MIN_WIDTH,
} from "./modules/layout-geometry.ts";
import NewChatSpaceProfile from "./modules/NewChatSpaceProfile.svelte";
import OpenWithDialog, {
	type OpenWithChoice,
} from "./modules/OpenWithDialog.svelte";
import PortReadyToastView from "./modules/PortReadyToast.svelte";
import { createPortPreviewController } from "./modules/port-window-controller.svelte.ts";
import { extractPublicEndpoints } from "./modules/port-window-utils.ts";
import { resourceFromUrl } from "./modules/resource-app-route.ts";
import SessionShareDialog from "./modules/SessionShareDialog.svelte";
import SpaceDanmakuLayer from "./modules/SpaceDanmakuLayer.svelte";
import SpaceFileDomain, {
	type SpaceFileDomainProps,
} from "./modules/SpaceFileDomain.svelte";
import SpaceRouteDetailHost, {
	type RouteDetailView,
} from "./modules/SpaceRouteDetailHost.svelte";
import SpaceWorkspaceHeader from "./modules/SpaceWorkspaceHeader.svelte";
import { sameSpaceSessionLink } from "./modules/session-link.ts";
import {
	createSpaceBootstrapController,
	withBootstrapCacheTimeout,
} from "./modules/space-bootstrap-controller.svelte.ts";
import {
	rememberSpaceDanmakuTurn,
	runSpaceDanmakuCatchup,
} from "./modules/space-danmaku-catchup.ts";
import {
	createSpaceDanmakuController,
	extractDanmakuText,
} from "./modules/space-danmaku-controller.svelte.ts";
import { createSpacePresenceController } from "./modules/space-presence-controller.svelte.ts";
import { createSpaceRealtimeController } from "./modules/space-realtime-controller.svelte.ts";
import { createSpaceStatusController } from "./modules/space-status-controller.svelte.ts";
import { createWindowManager } from "./modules/window-manager.svelte.ts";
import {
	buildSpaceFileWindowRoute,
	encodeWindowParam,
	readAppHash,
	readWindowFromSearch,
	resolveRouteWindow,
	type WindowRef,
	withCurrentWindow,
	withWindowParam,
} from "./modules/window-route.ts";
import {
	activeWindowFilePath,
	workspaceFilePreviewKind,
} from "./modules/windows.ts";
import type { WorkspaceAppOpenContext } from "./modules/workspace-app-context.ts";
import {
	OVERLAY_LIMIT_MESSAGE,
	openPublishedApp,
	type PublishedAppOpenInput,
} from "./modules/workspace-app-open.ts";
import { createWorkspaceLayoutController } from "./modules/workspace-layout-controller.svelte.ts";
import {
	spaceWorkspaceScope,
	type WorkspaceScope,
} from "./modules/workspace-scope.ts";
import { cachedRuntimeStatus } from "./runtime-status.svelte.ts";
import { createWorkspaceSidePanelController } from "./side-panel/workspace-side-panel-controller.svelte.ts";
import { displayUserName, fallbackUserName } from "./space-utils.ts";

type Props = {
	data: {
		spaceId: string;
		view:
			| "space"
			| "session"
			| "checkpoint"
			| "checkpoint-new"
			| "cronjob"
			| "cronjob-new"
			| "app"
			| "task";
		sessionId?: string | null;
		windowKind?: "file" | "board" | "port" | "app" | null;
		windowKey?: string | null;
		checkpointId?: string | null;
		cronjobId?: string | null;
		appId?: string | null;
		taskId?: string | null;
		turnSequence?: string | null;
	};
	scope?: WorkspaceScope;
};
type ActiveFsSource =
	| { kind: "live" }
	| { kind: "checkpoint"; checkpointId: string };

const props = $props();
const data = $derived((props as Props).data);
const scope = $derived((props as Props).scope ?? spaceWorkspaceScope);
const inSpaceScope = $derived(scope.kind === "space");
const spaceId = $derived(data.spaceId);
const routeView = $derived(data.view);
const routeSessionId = $derived(data.sessionId ?? null);
const isNewSessionRoute = $derived(
	routeView === "session" && routeSessionId === "new",
);
const routeSearchParams = $derived.by(() => {
	const url = page.url;
	void page.state;
	return typeof window === "undefined"
		? url.searchParams
		: new URLSearchParams(window.location.search);
});
const routePreviewRef = $derived.by((): WindowRef | null => {
	const searchParams = routeSearchParams;
	const preview = resolveRouteWindow(searchParams, page.state.workspacePreview);
	if (preview) return preview;
	const legacyFile = searchParams.get("file");
	if (legacyFile) return { kind: "file", key: legacyFile };
	return null;
});
const routeCheckpointId = $derived(data.checkpointId ?? null);
const activeFsSource = $derived.by(
	(): ActiveFsSource =>
		routeView === "checkpoint" && routeCheckpointId
			? { kind: "checkpoint", checkpointId: routeCheckpointId }
			: { kind: "live" },
);
const activeFsSourceKey = $derived(
	activeFsSource.kind === "checkpoint"
		? `checkpoint:${activeFsSource.checkpointId}`
		: "live",
);
const activeFsReadonly = $derived(activeFsSource.kind === "checkpoint");
const activeFsSidebarSubtitle = $derived(
	activeFsSource.kind === "checkpoint"
		? `Saved snapshot · ${activeFsSource.checkpointId.slice(0, 8)}`
		: "",
);
const routeCronjobId = $derived(data.cronjobId ?? null);
const routeAppId = $derived(data.appId ?? null);
const routeTaskId = $derived(data.taskId ?? null);
const routeTurnSequence = $derived.by(() => {
	const value = data.turnSequence;
	if (!value) return null;
	const sequence = Number(value);
	return Number.isFinite(sequence) && sequence > 0
		? Math.floor(sequence)
		: null;
});
const isMobile = $derived(useCompactShell());
const canSplitWorkspace = $derived(useCanSplitWorkspace());
const isNarrow = $derived(!canSplitWorkspace);
const isRouteDetailView = $derived(
	routeView === "checkpoint-new" ||
		routeView === "checkpoint" ||
		routeView === "cronjob-new" ||
		routeView === "cronjob" ||
		routeView === "app" ||
		routeView === "task",
);
let space = $state<SpaceRecord | null>(null);
let spaceConfig = $state<SpaceConfig | null>(null);
let newChatProfileExpanded = $state(false);
let newChatProfileCanExpand = $state(false);
let newChatProfileBodyMaxHeight = $state(320);
let newChatProfileViewportEl: HTMLDivElement | null = $state(null);
let newChatProfileContentEl: HTMLDivElement | null = $state(null);
let newChatProfileBodyEl: HTMLDivElement | null = $state(null);
function hasAccessPermission(permission: Permission): boolean {
	return space?.access?.permissions.includes(permission) === true;
}
// Sharing manages a session's access policy, a distinct capability from content
// editing. Builders and hosts both hold `session.access.manage`.
const canManageSessionAccess = $derived(
	hasAccessPermission("session.access.manage"),
);
const NO_PERMISSIONS: readonly Permission[] = [];
// True when the backend returned only minimal info (session-level access only)
const spaceHasMinimalAccess = $derived(space?.accessLevel === "minimal");
const spaceAccessLevel = $derived(
	space ? (spaceHasMinimalAccess ? "minimal" : "full") : null,
);
const readerView = $derived(
	readShellChrome(
		{ spaceId, sessionId: routeView === "session" ? routeSessionId : null },
		{
			isAuthenticated: authStore.isAuthenticated,
			userUuid: authStore.userUuid,
		},
		spaceAccessLevel,
	) === "reader",
);
const workspaceDataAllowed = $derived(
	!spaceHasMinimalAccess &&
		!readerView &&
		(authStore.isAuthenticated || Boolean(space)),
);
$effect(() => {
	publishSpaceAccess(spaceId, spaceAccessLevel, authStore.userUuid);
});
// Right sidebar (files panel) is only available when the user has full space
// access. While the space is still loading or the user only has session-level
// access, the sidebar stays collapsed to prevent layout jumps.
const rightSidebarAvailable = $derived(
	Boolean(space) && !spaceHasMinimalAccess && !readerView,
);
const canEditFiles = $derived(hasAccessPermission("file.edit"));
const canEditSpace = $derived(hasAccessPermission("space.edit"));
// Managing Apps is a builder capability; deleting someone else's App stays a host one.
const canManageApp = $derived(hasAccessPermission("app.manage"));
const spaceOwnerUsername = $derived(
	space?.ownerProfile?.username ??
		(space?.userUuid === authStore.userUuid
			? (authStore.profile?.username ?? null)
			: null),
);
const spaceSlug = $derived(space?.slug ?? null);
// Connection box filled when spaceRealtime is ready.
let connectionStateBox: {
	current: "idle" | "connecting" | "reconnecting" | "open" | "closed" | "error";
} = { current: "idle" };

const sessionChat = createSessionChatHost({
	openPath: (target) => openLinkedInlineFile(target),
	// Shared, non-member sessions can't read workspace files: short-circuit to a
	// lightweight placeholder instead of issuing requests that always fail.
	// Public `/p/{spaceId}/{path}` references are rewritten to CDN URLs before
	// this resolver runs, so they still render for those viewers.
	resolveWorkspaceAsset: Object.assign(
		(path: string, options: { signal: AbortSignal }) =>
			spaceHasMinimalAccess
				? denyWorkspaceAsset(path, options)
				: resolveWorkspaceAsset(path, options),
		{
			onChange: (listener: (path: string) => void) =>
				resolveWorkspaceAsset.onChange?.(listener) ?? (() => {}),
		},
	),
	router: {
		toSession: async (sessionId, opts) => {
			// Keep open file/board/port preview when new chat becomes a real session.
			await goto(withCurrentWindow(scope.sessionRoute(spaceId, sessionId)), {
				replace: opts?.replace ?? true,
				reset: false,
			});
		},
		toTask: (taskRunId) => openTask(taskRunId),
		toTurn: async (sessionId, sequence) => {
			// Merge turn + current preview; buildSpaceSessionTurnRoute alone drops preview.
			await goto(
				withWindowParam(
					scope.sessionRoute(spaceId, sessionId),
					new URLSearchParams({ turn: String(sequence) }),
					readWindowFromSearch(
						typeof window !== "undefined" ? window.location.search : null,
					),
				),
				{
					replace: true,
					reset: false,
				},
			);
		},
		toNewSession: async (opts) => {
			await goto(withCurrentWindow(scope.newSessionRoute(spaceId)), {
				replace: opts?.replace ?? false,
				reset: false,
			});
		},
	},
	onSessionForked: (session, fork) => scope.onSessionForked?.(session, fork),
	getConnectionState: () => connectionStateBox.current,
	canManageSessionAccess: () => canManageSessionAccess,
	hasSpace: () => Boolean(space),
});

// Host is the unique owner of chat controllers and session records.

const activeSessionId = $derived(sessionChat.activeSessionId);
const TASK_BROWSER_APP_REF = "tzwm/cohub/task-browser";
const appShell = $derived.by<AppRuntimeShellContext>(() => {
	const currentTurnSequence = sessionChat.currentTurnSequence;
	const currentTurn =
		currentTurnSequence == null
			? null
			: (sessionChat.activeTurnRailItems.find(
					(turn) => turn.sequence === currentTurnSequence,
				)?.id ?? null);
	return {
		surface: "workspace",
		space: { id: spaceId, name: space?.name ?? null },
		session: activeSessionId ? { id: activeSessionId } : null,
		turn: currentTurn ? { id: currentTurn } : null,
	};
});
const sessionRename = createSessionRenameController({
	getTarget: () => {
		const session = sessionChat.activeSession;
		return session &&
			session.spaceId === spaceId &&
			session.id === routeSessionId
			? {
					spaceId,
					sessionId: session.id,
					title: session.title ?? getSessionTitle(session),
				}
			: null;
	},
	rename: async (target, title) => {
		const result = await sdk
			.space(target.spaceId)
			.session(target.sessionId)
			.rename(title);
		sessionStore.merge(result.session);
	},
});

let resourceActionMenuOpen = $state(false);
let sessionArchiveFailed = $state(false);
const activeSessionRecord = $derived(
	activeSessionId ? sessionStore.get(activeSessionId) : undefined,
);

async function toggleActiveSessionArchive() {
	const session = activeSessionRecord;
	if (!session) return;
	sessionArchiveFailed = false;
	try {
		await setSessionArchived(session, !session.archivedAt);
	} catch {
		sessionArchiveFailed = true;
	}
}
let labelPickerResource = $state<{
	type: "session" | "checkpoint" | "file";
	ref: string;
	anchorEl: HTMLElement | null;
} | null>(null);
const portPreview = createPortPreviewController({
	getSpaceId: () => spaceId,
	getSpace: () => space,
	getPageMounted: () => pageMounted,
	getHasMinimalAccess: () => spaceHasMinimalAccess,
	onOpenPanel: () => {
		if (uiState.filesColumnHidden) uiState.setFilesColumnHidden(false);
	},
	onClosePanel: () => {
		queueMicrotask(() => {
			if (!activeWindowKind) previewLayout.exitFocus();
		});
	},
	onPortClosed: (port) => windowManager.tabClosed("port", port),
	onBeforeOpenPort: () => {},
});
const displayWindows = createDisplayWindowController({
	onOpenPanel: () => {
		if (uiState.filesColumnHidden) uiState.setFilesColumnHidden(false);
	},
	onClosePanel: () => {
		queueMicrotask(() => {
			if (!activeWindowKind) previewLayout.exitFocus();
		});
	},
	onDisplayClosed: (display) => windowManager.tabClosed("display", display),
});
const displayNames = $derived(
	Object.fromEntries(
		(cachedRuntimeStatus(spaceId)?.displays ?? []).map((item) => [
			item.id,
			item.name || item.id,
		]),
	),
);
async function openMessageUrl(href: string, event: MouseEvent) {
	// The Chats inbox spans Spaces, so only a Space workspace claims its links.
	const sessionLink =
		scope.kind === "space" && spaceId
			? sameSpaceSessionLink(href, page.url, spaceId)
			: null;
	if (sessionLink) {
		event.preventDefault();
		await goto(sessionHref(spaceId, sessionLink.sessionId, sessionLink.turn), {
			reset: false,
		});
		return;
	}
	try {
		const url = new URL(href, page.url.href);
		if (url.origin !== page.url.origin || !url.pathname.includes("/w/")) return;
		event.preventDefault();
		const result = await handleAppNavigationOpen({
			protocol: "cohub.app.navigation",
			version: 1,
			type: "open",
			requestId: crypto.randomUUID(),
			target: { kind: "app", ref: url.href },
		});
		if (!result.handled) window.location.assign(href);
	} catch {
		// Preserve ordinary browser navigation for malformed or unsupported URLs.
		window.location.assign(href);
	}
}

const appResolver = createAppNavigationResolver(
	sdk.apps,
	(appId) =>
		appPreview.previews.find((tab) => tab.appId === appId && tab.detail)
			?.detail,
);
const appNavigator = createAppNavigator({
	getContext: () => spaceId,
	resolve: (target) => appResolver.resolve(target.ref, target.launch),
	open: ({ detail, launch }, message, current) =>
		openResolvedAppNavigation(
			message,
			detail.app.id,
			appDisplayTitle(detail.app.meta, detail.app.slug),
			{
				source: "user",
				...(activeSessionId ? { sessionId: activeSessionId } : {}),
			},
			launch,
			detail.app.meta,
			current,
		),
});

async function handleAppNavigationOpen(message: AppNavigationOpenMessage) {
	if (message.target.kind === "app") return appNavigator.open(message);
	appNavigator.cancel();
	return openWorkspaceNavigation(message.target);
}

const fileHandlers = createFileHandlerResolver({
	loader: sdk.apps,
	listSpaceApps: async (id) => (await sdk.apps.listBySpace(id)).apps,
	readInstalled: async (id) => (await readInstalledApps(id)).document,
});

type WorkspaceFileOpen = {
	position?: unknown;
	/** Links and navigation keep the file back-stack; a tree click starts fresh. */
	preserveHistory?: boolean;
	source?: WorkspaceAppOpenContext["source"];
	/** Skip the Space's default App, or open with a specific one. */
	using?: { kind: "builtin" } | { kind: "app"; appId: string; label?: string };
};

/** Opens a file with its default App, or built in (always for checkpoints). */
async function openWorkspaceFile(
	path: string,
	options: WorkspaceFileOpen = {},
) {
	if (!activeFsReadonly && options.using?.kind !== "builtin") {
		const app =
			options.using?.kind === "app"
				? options.using
				: await resolveDefaultFileApp(path);
		if (app) {
			await openWorkspaceApp({
				appId: app.appId,
				label: app.label,
				launch: null,
				openContext: { source: options.source ?? "user", file: { path } },
				surface: "window",
			});
			return;
		}
	}
	if (workspaceFilePreviewKind(path) === "board") {
		await openInlineBoard(path);
		return;
	}
	if (options.preserveHistory === false) {
		await openInlineFile(path);
		return;
	}
	await windowManager.openFile(path, {
		preserveHistory: true,
		position: options.position ?? null,
	});
}

/** Past this, a file opens built in rather than wait on the network. */
const FILE_HANDLER_WAIT_MS = 1_500;

async function resolveDefaultFileApp(path: string) {
	// An unreadable or unreachable `.cohub/apps.json` must never keep a file
	// from opening. Normally the warm cache answers at once.
	let timer: ReturnType<typeof setTimeout> | undefined;
	const resolved = await Promise.race([
		fileHandlers.resolveDefault(spaceId, path).catch(() => null),
		new Promise<null>((resolve) => {
			timer = setTimeout(() => resolve(null), FILE_HANDLER_WAIT_MS);
		}),
	]).finally(() => clearTimeout(timer));
	if (!resolved) return null;
	if (!resolved.app) {
		showWorkspaceNotice(
			m.open_with_unavailable({ app: resolved.ref }, { locale: getLocale() }),
		);
		return null;
	}
	return {
		appId: resolved.app.appId,
		label: appDisplayTitle(resolved.app.meta, resolved.app.slug),
	};
}

// File opens consult the installed Apps; warm the cache so the first stays instant.
$effect(() => {
	if (spaceId && workspaceDataAllowed)
		void readInstalledApps(spaceId).catch(() => {});
});

$effect(() => {
	const label = (space?.name || space?.title)?.trim();
	if (!space || !label) return;
	pushHostShortcut({
		id: `space:${space.id}`,
		label,
		path: buildSpaceRootRoute(space.id),
	});
});

let openWith = $state<{
	path: string;
	candidates: FileHandlerApp[] | null;
	defaultAppId: string | null;
} | null>(null);

async function openFileWith(path: string) {
	openWith = { path, candidates: null, defaultAppId: null };
	const [candidates, defaultAppId] = await Promise.all([
		fileHandlers.listCandidates(spaceId, path).catch(() => []),
		fileHandlers.resolveDefault(spaceId, path).then(
			(resolved) => resolved?.app?.appId ?? null,
			() => null,
		),
	]);
	if (openWith?.path !== path) return;
	openWith = { path, candidates, defaultAppId };
}

async function pickOpenWith(choice: OpenWithChoice, always: boolean) {
	const current = openWith;
	openWith = null;
	if (!current) return;
	if (always) {
		try {
			const saved = await saveDefaultFileHandler(
				{
					read: (id) => readInstalledApps(id, { refresh: true }),
					write: writeInstalledApps,
					loadApp: fileHandlers.loadApp,
				},
				{
					spaceId,
					path: current.path,
					appId: choice.kind === "app" ? choice.appId : null,
				},
			);
			if (saved) cacheInstalledApps(spaceId, saved);
		} catch {
			showWorkspaceNotice(m.open_with_save_failed({}, { locale: getLocale() }));
		}
	}
	const picked =
		choice.kind === "app"
			? current.candidates?.find((app) => app.appId === choice.appId)
			: null;
	void openWorkspaceFile(current.path, {
		using: picked
			? {
					kind: "app",
					appId: picked.appId,
					label: appDisplayTitle(picked.meta, picked.slug),
				}
			: choice,
	});
}

let appRouteSequence = 0;
async function hydrateAppRoute(ref: WindowRef, hash: string) {
	const target = parseAppWindowKey(ref.key);
	if (!target) return;
	const sequence = ++appRouteSequence;
	const targetSpace = spaceId;
	const existing = appPreview.previews.find((tab) => tab.key === ref.key);
	if (
		existing &&
		existing.launch?.hash !== hash &&
		!(await appPreview.settle(ref.key))
	) {
		if (sequence === appRouteSequence && targetSpace === spaceId)
			windowManager.syncCurrent();
		return;
	}
	if (sequence !== appRouteSequence || targetSpace !== spaceId) return;
	if (existing?.launch?.hash === hash) {
		windowManager.activate("app", ref.key, false);
		return;
	}
	windowManager.openApp(
		{
			appId: target.appId,
			launch: { hash },
			openContext: {
				source: "user",
				...(activeSessionId ? { sessionId: activeSessionId } : {}),
				...(target.path ? { file: { path: target.path } } : {}),
			},
		},
		{ syncUrl: false, source: "route" },
	);
}

function openResourceApp(
	kind: ResourceAppKind,
	target: ResourceAppTarget | null = null,
) {
	return handleAppNavigationOpen({
		protocol: "cohub.app.navigation",
		version: 1,
		type: "open",
		requestId: crypto.randomUUID(),
		target: {
			kind: "app",
			ref: resourceAppRef({ kind }),
			launch: resourceAppLaunch(spaceId, target),
		},
	});
}

async function openResourceOrFallback(target: ResourceAppTarget) {
	const targetSpace = spaceId;
	const result = await openResourceApp(target.kind, target);
	if (result.handled || targetSpace !== spaceId) return;
	const segment = {
		task: "tasks",
		checkpoint: "checkpoints",
		cronjob: "cronjobs",
		app: "apps",
	}[target.kind];
	const search = new URLSearchParams({ native: "1" });
	if (target.base) search.set("base", target.base);
	await goto(
		`${buildSpaceRootRoute(spaceId)}/${segment}/${target.id}?${search}`,
		{
			replace: true,
		},
	);
}

async function openWorkspaceNavigation(
	target: AppNavigationTarget,
	source: WorkspaceAppOpenContext["source"] = "user",
) {
	if (target.kind === "file") {
		if (target.spaceId !== spaceId)
			return { handled: false as const, reason: "unsupported" as const };
		await openWorkspaceFile(target.path, {
			position: target.view ?? null,
			source,
		});
		return { handled: true as const };
	}
	if (
		target.kind === "session" ||
		target.kind === "task" ||
		target.kind === "checkpoint" ||
		target.kind === "cronjob"
	) {
		if (target.spaceId !== spaceId)
			return { handled: false as const, reason: "unsupported" as const };
		if (target.kind === "session") {
			await openSessionTurn(spaceId, target.sessionId, target.turnId);
			return { handled: true as const };
		}
		const route =
			target.kind === "task"
				? buildSpaceTaskRoute(spaceId, target.taskRunId)
				: target.kind === "checkpoint"
					? buildSpaceCheckpointRoute(spaceId, target.checkpointId)
					: buildSpaceCronjobRoute(spaceId, target.cronjobId);
		await goto(withCurrentWindow(route), { reset: false });
		return { handled: true as const };
	}
	return { handled: false as const, reason: "unsupported" as const };
}

async function loadPublishedAppMeta(appId: string) {
	return (await loadAppPreview(sdk.apps, appId)).app.meta ?? null;
}

function showWorkspaceNotice(message: string, action?: "delete") {
	workspaceNotice = { message, action };
	if (workspaceNoticeTimer) clearTimeout(workspaceNoticeTimer);
	workspaceNoticeTimer = setTimeout(() => {
		workspaceNotice = null;
		workspaceNoticeTimer = null;
	}, 3000);
}

let committingAppNavigation = false;
async function openWorkspaceApp(
	input: PublishedAppOpenInput,
	isCurrent?: () => boolean,
) {
	if (!isCurrent) appNavigator.cancel();
	if (input.launch?.hash) {
		const key = appWindowKey(input.appId, input.openContext.file?.path);
		const existing = appPreview.previews.find((tab) => tab.key === key);
		if (
			existing &&
			existing.launch?.hash !== input.launch.hash &&
			!(await appPreview.settle(key))
		) {
			if (!isCurrent || isCurrent()) windowManager.syncCurrent();
			return { ok: false as const, reason: "cancelled" as const };
		}
	}
	if (isCurrent && !isCurrent())
		return { ok: false as const, reason: "cancelled" as const };
	const opened = await openPublishedApp(input, {
		spaceId,
		isCurrent,
		loadMeta: loadPublishedAppMeta,
		openWindow: (open) => {
			committingAppNavigation = true;
			try {
				windowManager.openApp(open);
			} finally {
				committingAppNavigation = false;
			}
		},
		openOverlay: (open) => desktopLayers.openOverlay(open),
	});
	if (!opened.ok && opened.reason === "overlay_limit") {
		showWorkspaceNotice(OVERLAY_LIMIT_MESSAGE);
	}
	return opened;
}

async function openTaskBrowser() {
	try {
		const { detail, launch } = await resolveAppNavigation(
			sdk.apps,
			TASK_BROWSER_APP_REF,
		);
		await openWorkspaceApp({
			appId: detail.app.id,
			label: appDisplayTitle(detail.app.meta, detail.app.slug),
			launch: launch ?? null,
			openContext: {
				source: "user",
				...(activeSessionId ? { sessionId: activeSessionId } : {}),
			},
			meta: detail.app.meta,
		});
	} catch (error) {
		console.warn("[workspace] failed to open Task Browser", error);
	}
}

async function callOpenedApp(
	appId: string,
	surface: "window" | "overlay",
	call: { method: string; input?: unknown; commandId: string },
) {
	// Applying launch state changes the iframe source reactively. Flush that
	// update before calling so AppSurface resets the old runtime first; the
	// surface host then waits for the new document's ready handshake.
	await tick();
	return surface === "overlay"
		? desktopLayers.callSurface({ appId, ...call })
		: appPreview.callSurface({ key: appWindowKey(appId), ...call });
}

async function openResolvedAppNavigation(
	message: AppNavigationOpenMessage,
	appId: string,
	label: string,
	openContext: WorkspaceAppOpenContext,
	launch?: { search?: string; hash?: string },
	meta?: AppRecord["meta"],
	isCurrent = () => true,
) {
	const opened = await openWorkspaceApp(
		{
			appId,
			label,
			launch: launch ?? null,
			openContext,
			...(meta !== undefined ? { meta } : {}),
		},
		isCurrent,
	);
	if (!opened.ok) return { handled: true as const };
	if (!message.call) return { handled: true as const };
	const result = await callOpenedApp(appId, opened.surface, {
		method: message.call.method,
		input: message.call.input,
		commandId: message.requestId,
	});
	return result.ok
		? {
				handled: true as const,
				call: { ok: true as const, result: result.result },
			}
		: {
				handled: true as const,
				call: {
					ok: false as const,
					code: result.code,
					message: result.message,
				},
			};
}

/**
 * Maps a surface call result onto a desktop command outcome. `ok` is
 * `pending`, not `applied`: the App acknowledged delivery and settles the
 * command itself through `client.desktop.reportResult()`.
 */
function desktopCallOutcome(
	called: AppSurfaceCallOutcome | undefined,
): DesktopCommandOutcome {
	if (!called) {
		return {
			status: "rejected",
			error: {
				code: "surface_unavailable",
				message: "The App surface did not return a call result.",
			},
		};
	}
	if (called.ok) return { status: "pending" };
	return {
		status:
			called.code === "surface_not_supported" ||
			called.code === "method_not_found"
				? "unsupported"
				: "rejected",
		error: { code: called.code, message: called.message },
	};
}

/** Mounted App iframes across every host: tabs by window key, overlays by App id. */
const appSurfaces = createAppSurfaceRegistry();
/** Surface hosts of mounted App tabs, for the close handshake. */
const appSurfaceHosts = new Map<string, AppSurfaceHost>();
const appPreview = createAppPreviewController({
	getSpaceId: () => spaceId,
	surfaces: appSurfaces,
	prepareClose: (key) =>
		appSurfaceHosts.get(key)?.prepareClose() ?? Promise.resolve(false),
	onOpenPanel: () => {
		if (uiState.filesColumnHidden) uiState.setFilesColumnHidden(false);
	},
	onClosePanel: () => {
		queueMicrotask(() => {
			if (!activeWindowKind) previewLayout.exitFocus();
		});
	},
	onAppClosed: (key) => windowManager.tabClosed("app", key),
});

// Desktop overlay layer — manages App surfaces that float above the workspace.
const desktopLayers = createDesktopLayerManager({ surfaces: appSurfaces });
const inlineAppPreview = $derived(appPreview.preview);
const inlineAppTabs = $derived(appPreview.previews);
const activeInlineAppKey = $derived(appPreview.activeKey);
const previewEndpoints = $derived(portPreview.endpoints);
const inlinePortPreview = $derived(portPreview.preview);
const inlinePortTabs = $derived(portPreview.previews);
const activeInlinePort = $derived(portPreview.activePort);
const portReadyToast = $derived(portPreview.readyToast);
let workspaceNotice = $state<{ message: string; action?: "delete" } | null>(
	null,
);
let workspaceNoticeTimer: ReturnType<typeof setTimeout> | null = null;
const spaceStatus = createSpaceStatusController({
	getSpaceId: () => spaceId,
	getBootstrapStatus: () => bootstrapStatus,
	getPageVisible: () => pageVisible,
	getPageOnline: () => pageOnline,
	getPageMounted: () => pageMounted,
	onSpaceLoaded: (nextSpace) => {
		space = nextSpace;
		portPreview.setEndpoints(extractPublicEndpoints(nextSpace));
		cacheSpaceRecordSoon(nextSpace);
	},
});
const spaceLoadError = $derived(
	space && isUnreachableError(spaceStatus.loadFailure)
		? ""
		: spaceStatus.loadError,
);
const spaceAccessState = $derived.by<AccessState>(() => {
	if (spaceLoadError) {
		const state = classifyAccessError(spaceStatus.loadFailure, {
			isAuthenticated: authStore.isAuthenticated,
			resource: "space",
		});
		return state.kind === "error"
			? { ...state, message: spaceLoadError }
			: state;
	}
	if (!space) return { kind: "loading" };
	if (spaceHasMinimalAccess) return { kind: "minimal" };
	return { kind: "full" };
});
const isBlockingAccess = $derived(isBlockingAccessState(spaceAccessState));
let failedGuestAppId = $state<string | null>(null);
const guestAppId = $derived.by(() => {
	const appId = space?.guestAppId ?? null;
	if (!spaceHasMinimalAccess || appId === failedGuestAppId) return null;
	if (routeView === "session" && routeSessionId && !isNewSessionRoute)
		return null;
	return appId;
});
const effectiveRightSidebarCollapsed = $derived(
	!rightSidebarAvailable || uiState.rightSidebarCollapsed,
);
const isRightDrawerVisible = $derived(
	rightSidebarAvailable &&
		(uiState.rightIsDragging || uiState.mobileRightDrawerOpen),
);
const canViewTaskRuns = $derived(hasAccessPermission("taskrun.view"));
const sidePanel = createWorkspaceSidePanelController({
	getSpaceId: () => spaceId,
	getSessionId: () => (isNewSessionRoute ? null : (activeSessionId ?? null)),
	getCanViewTasks: () => rightSidebarAvailable && canViewTaskRuns,
	getCanViewFiles: () =>
		rightSidebarAvailable && hasAccessPermission("file.view"),
	getCanViewApps: () => rightSidebarAvailable,
	getCanViewCronjobs: () =>
		rightSidebarAvailable && hasAccessPermission("cronjob.view"),
	getVisible: () =>
		isMobile
			? isRightDrawerVisible
			: !filesColumnHidden && !effectiveRightSidebarCollapsed,
});
const spaceMembers = $derived(spaceStatus.members);
const spaceMembersLoadedFor = $derived(spaceStatus.membersLoadedFor);
const spaceUsage = $derived(spaceStatus.usage);
const spaceUsageLoadedFor = $derived(spaceStatus.usageLoadedFor);
const spaceSandbox = $derived(spaceStatus.sandbox);
const spaceSandboxLoadedFor = $derived(spaceStatus.sandboxLoadedFor);
let appPublishTarget = $state<{
	targetType: "file" | "directory" | "port";
	targetRef: string;
} | null>(null);
const fileWorkspace = createFileWorkspaceController({
	getSpaceId: () => spaceId,
	getActiveFsSource: () => activeFsSource,
	getActiveFsSourceKey: () => activeFsSourceKey,
	getCanEditFiles: () => canEditFiles,
	getActiveFsReadonly: () => activeFsReadonly,
	getSpaceHasMinimalAccess: () => spaceHasMinimalAccess,
	onOpenInlineFile: (path) => openInlineFile(path),
	onOpenInlineBoard: (path) => openInlineBoard(path),
	onCloseInlineBoard: () => closeInlineBoard(),
	onRenamePath: (fromPath, toPath) => {
		boardPreview.renamePath(fromPath, toPath);
		renameAppWindows(fromPath, toPath);
	},
	onOpenInlinePort: (port, url, optionsArg) =>
		openInlinePort(port, url, optionsArg),
	onCloseInlinePort: () => closeInlinePort(),
	onActivateFilePreview: () => {
		if (uiState.filesColumnHidden) uiState.setFilesColumnHidden(false);
	},
	onInlineFileClosed: (path) => windowManager.tabClosed("file", path),
	onClosePreviewFocusMode: () => {
		queueMicrotask(() => {
			if (!activeWindowKind) previewLayout.exitFocus();
		});
	},
});
const boardPreview = createBoardWindowController({
	getSpaceId: () => spaceId,
	getSourceKey: () => activeFsSourceKey,
	getReadonly: () => activeFsReadonly,
	getCheckpointId: () =>
		activeFsSource.kind === "checkpoint" ? activeFsSource.checkpointId : null,
	checkpointBoardMissing: () =>
		m.board_checkpoint_missing({}, { locale: getLocale() }),
	getFile: fileWorkspace.getActiveFsFile,
	onOpenPanel: () => {
		if (uiState.filesColumnHidden) uiState.setFilesColumnHidden(false);
	},
	onClosePanel: () => {
		queueMicrotask(() => {
			if (!activeWindowKind) previewLayout.exitFocus();
		});
	},
	onBoardClosed: (path) => windowManager.tabClosed("board", path),
	onBeforeOpenBoard: () => {},
	onMarkSavePending: fileWorkspace.markFileSavePending,
	onClearSavePendingSoon: fileWorkspace.clearFileSavePendingSoon,
});
const fileTree = $derived(fileWorkspace.fileTree);
const fileTreeLoading = $derived(fileWorkspace.fileTreeLoading);
const fileTreeError = $derived(fileWorkspace.fileTreeError);
const inlineFile = $derived(fileWorkspace.inlineFile);
const inlineFileTabs = $derived(fileWorkspace.inlineFileTabs);
const activeInlineFilePath = $derived(fileWorkspace.activeInlineFilePath);
const inlineFileCanGoBack = $derived(fileWorkspace.inlineFileCanGoBack);
const inlineBoard = $derived(boardPreview.board);
const inlineBoardTabs = $derived(boardPreview.boards);
const activeInlineBoardPath = $derived(boardPreview.activeBoardPath);

const windowManager = createWindowManager({
	getFileTabs: () => fileWorkspace.inlineFileTabs,
	getActiveFilePath: () => fileWorkspace.activeInlineFilePath,
	getBoardTabs: () => boardPreview.boards,
	getActiveBoardPath: () => boardPreview.activeBoardPath,
	getPortTabs: () => portPreview.previews,
	getActivePort: () => portPreview.activePort,
	getAppTabs: () => appPreview.previews,
	getActiveAppKey: () => appPreview.activeKey,
	getDisplayTabs: () => displayWindows.tabs,
	getActiveDisplay: () => displayWindows.active,
	openFile: (path, optionsArg) =>
		fileWorkspace.openInlineFile(path, optionsArg as never),
	activateFile: (path) => fileWorkspace.activateInlineFile(path),
	closeFile: (path, skipConfirm) =>
		fileWorkspace.closeInlineFileTab(path, skipConfirm),
	goBackFile: () => fileWorkspace.goBackInlineFile(),
	openBoard: (path) => boardPreview.openBoard(path),
	activateBoard: (path) => boardPreview.activateBoard(path),
	closeBoard: (path) => boardPreview.closeBoard(path ?? undefined),
	openPort: (port, url, optionsArg) =>
		portPreview.openPort(port, url, optionsArg),
	activatePort: (port) => portPreview.activatePort(port),
	closePort: (port) => portPreview.closePort(port ?? undefined),
	openApp: (input) => appPreview.openApp(input),
	activateApp: (key) => appPreview.activateApp(key),
	closeApp: (key) => appPreview.closeApp(key ?? undefined),
	openDisplay: (display) => displayWindows.open(display),
	activateDisplay: (display) => displayWindows.activate(display),
	closeDisplay: (display) => displayWindows.close(display ?? undefined),
	getPortEndpointUrl: (port) => previewEndpoints[port]?.url,
	syncUrl: (ref, replace = true) => syncPreviewQuery(ref, replace),
	onBudgetCleanup: () => {
		showWorkspaceNotice("Closed inactive previews to keep things fast.");
	},
});
/** App tabs whose surfaces stay mounted while inactive (MRU window). */
const retainedAppKeys = $derived(windowManager.retainedAppKeys());
const inlineFileCopied = $derived(fileWorkspace.inlineFileCopied);
const openAppPublish = (
	targetType: "file" | "directory" | "port",
	targetRef: string,
) => {
	appPublishTarget = { targetType, targetRef };
};
const inlineFilePreview = $derived(fileWorkspace.inlineFilePreview);
const inlineFileApp = $derived.by(() => {
	const filePath = inlineFile?.response?.path ?? null;
	if (!filePath || activeFsReadonly || authStore.userUuid !== space?.userUuid)
		return null;
	return (
		sidePanel.apps?.items.find(
			(work) =>
				work.status === "published" &&
				work.targetType === "file" &&
				work.targetRef === filePath,
		) ?? null
	);
});

const inlinePortEndpoint = $derived.by(() => {
	if (!inlinePortPreview) return null;
	return previewEndpoints[inlinePortPreview.port] ?? null;
});
const activeWindowKind = $derived(windowManager.activeKind);
const activeSpaceResource = $derived.by<ResourceAppTarget | null>(() => {
	if (activeWindowKind === "app") {
		const hash = inlineAppTabs.find((tab) => tab.key === activeInlineAppKey)
			?.launch?.hash;
		const launch = hash ? readResourceAppLaunch(hash) : null;
		if (launch?.spaceId === spaceId) return launch.target;
	}
	if (routeAppId) return { kind: "app", id: routeAppId };
	if (routeCronjobId) return { kind: "cronjob", id: routeCronjobId };
	return null;
});
const selectedFilePath = $derived(
	activeWindowFilePath(
		activeWindowKind,
		activeInlineFilePath,
		activeInlineBoardPath,
		activeInlineAppKey,
	),
);
let newChatBackgroundAppContext = $state<{
	appId: string;
	chip: AppComposerChip;
} | null>(null);

$effect(() => {
	if (activeWindowKind === "file" && inlineFile?.path) {
		sessionChat.reportActiveSource({
			kind: "file",
			path: inlineFile.path,
		});
		return;
	}
	if (activeWindowKind === "board" && inlineBoard?.path) {
		sessionChat.reportActiveSource({
			kind: "board",
			path: inlineBoard.path,
			boardId: inlineBoard.boardId,
		});
		return;
	}
	if (activeWindowKind === "app" && inlineAppPreview?.composerChip) {
		sessionChat.reportActiveSource({
			kind: "app",
			appId: inlineAppPreview.appId,
			...inlineAppPreview.composerChip,
		});
		return;
	}
	if (activeWindowKind === "app") {
		sessionChat.reportActiveSource(null);
		return;
	}
	if (activeWindowKind === "port" && inlinePortPreview) {
		sessionChat.reportActiveSource({
			kind: "port",
			port: inlinePortPreview.port,
			url: inlinePortEndpoint?.url ?? inlinePortPreview.url,
		});
		return;
	}
	const overlayChip = desktopLayers.composerChip;
	if (overlayChip) {
		sessionChat.reportActiveSource({
			kind: "app",
			appId: overlayChip.appId,
			...overlayChip.chip,
		});
		return;
	}
	if (activeWindowKind) {
		sessionChat.reportActiveSource(null);
		return;
	}
	if (newChatBackgroundAppContext) {
		sessionChat.reportActiveSource({
			kind: "app",
			appId: newChatBackgroundAppContext.appId,
			...newChatBackgroundAppContext.chip,
		});
		return;
	}
	sessionChat.reportActiveSource(null);
});

let workspaceBodyEl = $state<HTMLDivElement | null>(null);
const previewLayout = createWorkspaceLayoutController({
	getIsCompact: () => isMobile,
	getCanSplit: () => canSplitWorkspace,
	getWorkspaceBodyEl: () => workspaceBodyEl,
	getFilesAvailable: () => rightSidebarAvailable,
	getHasPreview: () => Boolean(activeWindowKind),
});
const previewFocusMode = $derived(previewLayout.focusMode);
const mainPanelHidden = $derived(previewLayout.mainHidden);
const locale = $derived(getLocale());
const mainPanelClip = createDeferredMount(
	() => mainPanelHidden,
	() => DURATION_PANEL,
);
const filesColumnHidden = $derived(previewLayout.filesColumnHidden);
const filesShellHidden = $derived(!isMobile && filesColumnHidden);
/**
 * Header icon / show-hide semantics: treat empty rail (tree collapsed, no
 * preview) the same as a folded column so the first click always paints.
 * Reads reactive deps directly so the header stays in lockstep with layout.
 */
const filesChromeEffectivelyHidden = $derived(
	isMobile
		? !uiState.mobileRightDrawerOpen
		: filesColumnHidden || (uiState.rightSidebarCollapsed && !activeWindowKind),
);
/**
 * Keep Files domain mounted through the column hide width tween so open
 * window tabs and tree state survive. Unmount after the shell finishes.
 * Initial mount follows hidden state so cold start never mounts-then-tears-down.
 */
const filesColumnMount = createDeferredMount(
	() => !filesShellHidden,
	() => DURATION_PANEL,
);
const filesColumnMounted = $derived(filesColumnMount.mounted);
const workspaceSplit = $derived(
	canSplitWorkspace && Boolean(activeWindowKind) && !filesShellHidden,
);
const filesTreeWidth = $derived(
	isMobile || filesColumnHidden || effectiveRightSidebarCollapsed
		? 0
		: uiState.rightSidebarWidth,
);
const mainDividerResize = $derived.by((): ResizeStart | null => {
	if (!canSplitWorkspace || mainPanelHidden || filesShellHidden) return null;
	if (activeWindowKind) return previewLayout.mainResize;
	return isMobile || effectiveRightSidebarCollapsed ? null : resizeFilesTree;
});

let pageMounted = $state(false);
let spaceFsEventGeneration = 0;
let lastSandboxFsSeq: number | null = null;
const spaceFsRefreshCoordinator = createSpaceFsRefreshCoordinator(
	refreshSpaceFsBatch,
	(error) => console.error("[files] Failed to refresh filesystem state", error),
);
const spaceBootstrap = createSpaceBootstrapController({
	getSpaceId: () => spaceId,
	getPageMounted: () => pageMounted,
	onEnterSpace: resetSpaceScopedState,
	onBootstrap: bootstrapSpace,
});
const bootstrapping = $derived(spaceBootstrap.bootstrapping);
let creatingSession = $state(false);
let mainRouteKey: { spaceId: string; key: string } | null = null;
const COMPOSER_EVENTS = [
	"cohub:composer-focus",
	"cohub:composer-insert",
	"cohub:composer-attach-files",
] as const;

$effect(() => {
	const key = [
		routeView,
		routeSessionId,
		routeTaskId,
		routeCheckpointId,
		routeCronjobId,
		routeAppId,
	].join("|");
	const previous = mainRouteKey;
	mainRouteKey = { spaceId, key };
	if (previous?.spaceId === spaceId && previous.key !== key) {
		untrack(() => previewLayout.setMainHidden(false));
	}
});

function revealMainPanel() {
	if (!mainPanelHidden) return;
	previewLayout.setMainHidden(false);
	flushSync();
}

$effect(() => {
	previewLayout.handleCompactChange(isMobile, canSplitWorkspace);
});

// Apply the space's configured default layout as a fallback — only on a fresh
// entry (no local layout prefs for this space yet) and never overriding an
// explicit `?preview=` in the URL. Runs once per space via uiState guard.
$effect(() => {
	const currentSpaceId = spaceId;
	const layout = spaceConfig?.ui?.workspace?.defaultLayout;
	if (!layout || !inSpaceScope) return;
	untrack(() => {
		const hasRoutePreview = Boolean(
			readWindowFromSearch(
				typeof window !== "undefined" ? window.location.search : null,
			) || readResourceAppTarget(page.url.searchParams),
		);
		const openLayout = uiState.applySpaceDefaultLayoutIfFresh(
			currentSpaceId,
			layout,
			{ hasRoutePreview, isMobile: isNarrow },
		);
		if (!openLayout || !layout.window || hasRoutePreview) return;
		if (isNarrow && routeView === "session" && !isNewSessionRoute) return;
		syncPreviewQuery(layout.window, true);
	});
});

let appliedPreviewContextKey: string | null = null;
let appliedPreviewSessionKey: string | null = null;
const spacePresence = createSpacePresenceController(() =>
	workspaceDataAllowed ? spaceId : "",
);
const danmakuController = createSpaceDanmakuController();
let danmakuCatchupTimer: ReturnType<typeof setTimeout> | null = null;
let danmakuCatchupGeneration = 0;
const danmakuCatchupInFlight = new Set<string>();

function danmakuUserKey() {
	return authStore.userUuid ?? "anonymous";
}

const danmakuEnabled = $derived(
	isSpaceDanmakuEnabled(danmakuUserKey(), spaceId),
);

function canRunDanmakuCatchup() {
	return (
		inSpaceScope &&
		pageMounted &&
		workspaceDataAllowed &&
		typeof document !== "undefined" &&
		document.visibilityState === "visible" &&
		document.hasFocus() &&
		danmakuEnabled &&
		!mainPanelHidden
	);
}

function resetDanmakuCatchup() {
	if (danmakuCatchupTimer) clearTimeout(danmakuCatchupTimer);
	danmakuCatchupTimer = null;
	danmakuCatchupGeneration += 1;
}

function scheduleDanmakuCatchup(delayMs = 450) {
	if (!canRunDanmakuCatchup() || danmakuCatchupTimer) return;
	const scheduledSpaceId = spaceId;
	const userKey = danmakuUserKey();
	const generation = danmakuCatchupGeneration;
	const key = JSON.stringify([userKey, scheduledSpaceId]);
	const isSameScope = () =>
		spaceId === scheduledSpaceId && userKey === danmakuUserKey();
	const isCurrent = () =>
		generation === danmakuCatchupGeneration &&
		isSameScope() &&
		canRunDanmakuCatchup();
	danmakuCatchupTimer = setTimeout(() => {
		danmakuCatchupTimer = null;
		if (!isCurrent() || danmakuCatchupInFlight.has(key)) return;
		danmakuCatchupInFlight.add(key);
		void runSpaceDanmakuCatchup({
			spaceId: scheduledSpaceId,
			userKey,
			getActiveSessionId: () => activeSessionId,
			fetchLimit: 100,
			playLimit: isMobile ? 40 : 100,
			isCurrent,
			fetchTurns: (options) => sdk.space(scheduledSpaceId).turns.list(options),
			enqueue: danmakuController.enqueueCatchup,
		})
			.catch((error) => {
				if (isCurrent())
					console.warn("[space] Failed to load message catch-up:", error);
			})
			.finally(() => {
				danmakuCatchupInFlight.delete(key);
				if (generation !== danmakuCatchupGeneration && isSameScope()) {
					scheduleDanmakuCatchup();
				}
			});
	}, delayMs);
}

const spaceRealtime = createSpaceRealtimeController({
	onTransportOpen: () => sessionChat.onTransportOpen(),
	onConnectionOpened: () => {
		fileWorkspace.retryFailedInlineFiles();
		void boardPreview.reconcileOpenBoards();
	},
	onConnectionRecovered: () => {
		void sessionChat.onConnectionRecovered();
		sidePanel.refresh();
		refreshWallet();
		dispatchAppsChanged({ spaceId });
		scheduleDanmakuCatchup();
	},
	onHidden: () => {
		sessionChat.onVisibilityChanged(false);
	},
	onVisible: () => {
		// Host owns list + active-session tail refresh (single path).
		sessionChat.onVisibilityChanged(true);
		scheduleDanmakuCatchup();
		refreshWallet();
	},
	onReconnect: () => {
		fileWorkspace.retryFailedInlineFiles();
		if (wsConnectionState === "open") {
			void sessionChat.refreshSessions();
			void boardPreview.reconcileOpenBoards();
		}
	},
	onStatusVisibilityChanged: () => scheduleStatusRefresh(),
});
const pageVisible = $derived(spaceRealtime.pageVisible);
const pageOnline = $derived(spaceRealtime.pageOnline);
$effect(() => {
	void pageOnline;
	untrack(scheduleStatusRefresh);
});
const wsConnectionState = $derived(spaceRealtime.connectionState);
const onlineUsers = $derived(
	spacePresence.users.filter((user) => user.userId !== authStore.userUuid),
);
$effect(() => {
	connectionStateBox.current = wsConnectionState;
});
// Keep host access/route context in sync with shell route.
$effect(() => {
	const route =
		routeView === "session" && routeSessionId === "new"
			? ({ kind: "new" } as const)
			: routeView === "session" && routeSessionId
				? ({
						kind: "session",
						sessionId: routeSessionId,
						turnSequence: routeTurnSequence,
					} as const)
				: ({ kind: "none" } as const);
	sessionChat.syncContext({
		spaceId,
		route,
		access: {
			spaceLoadError,
			spaceHasMinimalAccess,
			workspaceDataAllowed,
			spacePermissions: space
				? (space.access?.permissions ?? NO_PERMISSIONS)
				: readerView
					? NO_PERMISSIONS
					: undefined,
			spaceMember: space?.relation === "owner" || space?.relation === "member",
			canCreateSession,
			bootstrapping,
		},
	});
});
type RouteDetailHeaderMeta = {
	view: "checkpoint" | "cronjob" | "app" | "task";
	id: string;
	title: string;
};

let routeDetailHeaderMeta = $state<RouteDetailHeaderMeta | null>(null);
let taskRealtimeEvent = $state<{
	spaceId: string;
	payload: ChannelEnvelope;
	seq: number;
} | null>(null);
let taskRealtimeSeq = 0;
function normalizeTabTitleSegment(
	value: string | null | undefined,
	fallback: string,
	maxLength = 48,
): string {
	const normalized = value?.replace(/\s+/g, " ").trim() || fallback;
	return normalized.length > maxLength
		? `${normalized.slice(0, maxLength - 1)}…`
		: normalized;
}
const activeSessionState = $derived(sessionChat.activeSessionState);
const newChatBackground = $derived(
	spaceConfig?.ui?.newChat?.background ?? null,
);
const newChatBackgroundBoardPath = $derived(
	newChatBackground?.type === "board" ? newChatBackground.source.path : null,
);

async function toggleNewChatBackground(path: string, enabled: boolean) {
	const locale = getLocale();
	try {
		await setNewChatBoardBackground(spaceId, path, enabled, () =>
			confirm(m.newchat_bg_replace_confirm({}, { locale })),
		);
	} catch (error) {
		showWorkspaceNotice(
			error instanceof SyntaxError
				? m.newchat_bg_config_invalid({}, { locale })
				: m.newchat_bg_update_failed({}, { locale }),
		);
	}
}
const shouldShowNewChatBackground = $derived(
	Boolean(
		newChatBackground &&
			isNewSessionRoute &&
			!activeSessionId &&
			(activeSessionState?.turns.length ?? 0) === 0,
	),
);
const shouldShowNewChatProfile = $derived(
	Boolean(
		space &&
			isNewSessionRoute &&
			!activeSessionId &&
			(activeSessionState?.turns.length ?? 0) === 0 &&
			!shouldShowNewChatBackground,
	),
);
$effect(() => {
	if (!shouldShowNewChatBackground) newChatBackgroundAppContext = null;
});
$effect(() => {
	if (!shouldShowNewChatProfile || !space) return;
	untrack(() => {
		void spaceStatus.loadOverview(spaceId);
		if (
			hasAccessPermission("member.view") &&
			spaceMembersLoadedFor !== spaceId
		) {
			void loadSpaceMembers(spaceId);
		}
		if (spaceUsageLoadedFor !== spaceId) void loadSpaceUsage(spaceId);
		if (canViewSpaceCost(space?.access)) void spaceStatus.loadWallet(spaceId);
		if (
			hasAccessPermission("sandbox.view") &&
			spaceSandboxLoadedFor !== spaceId
		) {
			void loadSpaceSandbox(spaceId);
		}
	});
});
$effect(() => {
	if (!shouldShowNewChatProfile) return;
	const currentSpaceId = spaceId;
	const refreshOverview = (event: Event) => {
		const detail = (event as CustomEvent<{ spaceId?: string }>).detail;
		if (detail?.spaceId === currentSpaceId)
			void spaceStatus.loadOverview(currentSpaceId, true);
	};
	window.addEventListener(APPS_CHANGED_EVENT, refreshOverview);
	return () => window.removeEventListener(APPS_CHANGED_EVENT, refreshOverview);
});
function updateNewChatProfileOverflow() {
	const viewport = newChatProfileViewportEl;
	const content = newChatProfileContentEl;
	const body = newChatProfileBodyEl;
	if (!viewport || !content || !shouldShowNewChatProfile) {
		newChatProfileCanExpand = false;
		return;
	}
	const collapsedBodyOverflow = body
		? Math.max(0, body.scrollHeight - body.clientHeight)
		: 0;
	const naturalContentHeight = content.scrollHeight + collapsedBodyOverflow;
	const needsCollapse = naturalContentHeight > viewport.clientHeight + 2;
	newChatProfileCanExpand = needsCollapse;
	if (body) {
		const nonBodyHeight = content.scrollHeight - body.clientHeight;
		const expandControlReserve = needsCollapse ? 42 : 0;
		newChatProfileBodyMaxHeight = Math.max(
			112,
			viewport.clientHeight - nonBodyHeight - expandControlReserve - 4,
		);
	}
}
$effect(() => {
	const viewport = newChatProfileViewportEl;
	const content = newChatProfileContentEl;
	const body = newChatProfileBodyEl;
	if (!shouldShowNewChatProfile || !viewport || !content) return;
	void tick().then(updateNewChatProfileOverflow);
	const observer = new ResizeObserver(updateNewChatProfileOverflow);
	observer.observe(viewport);
	observer.observe(content);
	if (body) observer.observe(body);
	return () => observer.disconnect();
});
const activeRouteDetailHeader = $derived.by(() => {
	const meta = routeDetailHeaderMeta;
	if (!meta || meta.view !== routeView) return null;
	const routeIdByView = {
		checkpoint: routeCheckpointId,
		cronjob: routeCronjobId,
		app: routeAppId,
		task: routeTaskId,
	} satisfies Record<RouteDetailHeaderMeta["view"], string | null>;
	return routeIdByView[meta.view] === meta.id ? meta : null;
});
const presenceMeta = $derived.by(() => {
	const panels: Record<string, unknown>[] = [];
	if (activeSessionId ?? routeSessionId) panels.push({ kind: "session" });
	if (inlineFile?.path || routePreviewRef?.kind === "file")
		panels.push({ kind: "file" });
	if (activeRouteDetailHeader)
		panels.push({ kind: activeRouteDetailHeader.view });
	return { panels };
});

const browserTabTitle = $derived.by(() => {
	const spaceTitle = normalizeTabTitleSegment(
		space?.name || space?.title || spaceId,
		"Space",
		36,
	);
	const spaceDescriptionTitle = space?.description?.trim()
		? normalizeTabTitleSegment(space.description, "", 64)
		: null;
	const routeTitle = (() => {
		if (routeView === "space") return null;
		if (routeView === "session") {
			if (isNewSessionRoute) return null;
			return activeSessionState?.session
				? normalizeTabTitleSegment(
						getSessionTitle(activeSessionState.session),
						"Chat",
					)
				: "Chat";
		}
		if (routePreviewRef?.kind === "file") {
			return normalizeTabTitleSegment(
				routePreviewRef.key.split("/").pop(),
				"File",
				44,
			);
		}
		if (routeView === "checkpoint") {
			return normalizeTabTitleSegment(
				activeRouteDetailHeader?.title ||
					(routeCheckpointId ? `Save ${routeCheckpointId.slice(0, 8)}` : null),
				"Save",
			);
		}
		if (routeView === "checkpoint-new") return "New save";
		if (routeView === "cronjob") {
			return normalizeTabTitleSegment(
				activeRouteDetailHeader?.title,
				"Cronjob",
			);
		}
		if (routeView === "cronjob-new") return "New cronjob";
		if (routeView === "app")
			return normalizeTabTitleSegment(activeRouteDetailHeader?.title, "Work");
		if (routeView === "task")
			return normalizeTabTitleSegment(activeRouteDetailHeader?.title, "Task");
		return null;
	})();
	if (routeTitle) return `${routeTitle} · ${spaceTitle} — Cohub`;
	return spaceDescriptionTitle
		? `${spaceTitle} · ${spaceDescriptionTitle} — Cohub`
		: `${spaceTitle} — Cohub`;
});
const bootstrapMeta = $derived(space?.meta?.bootstrap ?? null);
const bootstrapStatus = $derived(bootstrapMeta?.status ?? null);
const canCreateSession = $derived(Boolean(space && !creatingSession));
async function loadPreviewEndpoints() {
	await portPreview.loadEndpoints();
}

function closePortReadyToast() {
	portPreview.closeReadyToast();
}

function previewPortFromToast() {
	portPreview.previewFromToast();
}

function applyPortsChanged(payload: ChannelEnvelope) {
	portPreview.applyPortsChanged(payload);
}

function loadSpace() {
	return spaceStatus.loadSpace();
}
function retryLoadSpace() {
	void spaceStatus.loadSpace().then((ok) => {
		if (!ok) return;
		spaceBootstrap.resetLoaded();
		spaceBootstrap.runForCurrentSpace();
	});
}
function loadSpaceMembers(currentSpaceId = spaceId) {
	return spaceStatus.loadMembers(currentSpaceId);
}
function loadSpaceUsage(currentSpaceId = spaceId) {
	return spaceStatus.loadUsage(currentSpaceId);
}
function loadSpaceSandbox(currentSpaceId = spaceId) {
	return spaceStatus.loadSandbox(currentSpaceId);
}

function refreshWallet() {
	if (spaceStatus.wallet) void spaceStatus.loadWallet(spaceId, true);
	else if (shouldShowNewChatProfile && canViewSpaceCost(space?.access))
		void spaceStatus.loadWallet(spaceId);
}

function scheduleStatusRefresh() {
	spaceStatus.scheduleRefresh();
}

/**
 * Display identities for board cursors and automation markers.
 *
 * Board awareness carries an actor id and a fallback name; presence is what has
 * the avatar. Includes the local user so a marker for our own agent still shows
 * our avatar rather than falling back to initials.
 */
const boardCollaborators = $derived.by(() => {
	const map = new Map<string, BoardCollaboratorProfile>();
	for (const user of spacePresence.users) {
		map.set(user.userId, {
			userId: user.userId,
			displayName: displayUserName(user.profile, user.userId),
			avatarUrl: user.profile?.avatarUrl ?? null,
		});
	}
	return map;
});

async function openSessionTurn(
	targetSpaceId: string,
	sessionId: string,
	turnId?: string | null,
) {
	const sequence = turnId
		? await sdk
				.space(targetSpaceId)
				.session(sessionId)
				.turns.get(turnId)
				.then((response) => response.turn.sequence)
				.catch(() => null)
		: null;
	await goto(sessionHref(targetSpaceId, sessionId, sequence), {
		reset: false,
	});
}

function sessionHref(
	targetSpaceId: string,
	sessionId: string | null,
	turn: string | number | null,
) {
	const href = new URL(
		withCurrentWindow(
			sessionId
				? scope.sessionRoute(targetSpaceId, sessionId)
				: scope.newSessionRoute(targetSpaceId),
		),
		window.location.origin,
	);
	if (turn != null) href.searchParams.set("turn", String(turn));
	return `${href.pathname}${href.search}`;
}

async function openBoardActivity(activity: BoardAutomationActivity) {
	const sessionId = activity.source.sessionId;
	if (!sessionId) return;
	await openSessionTurn(
		activity.source.spaceId ?? spaceId,
		sessionId,
		activity.source.turnId,
	);
}
function userTitle(
	profile: UserProfile | null | undefined,
	userUuid: string | null | undefined,
): string {
	return [displayUserName(profile, userUuid), userUuid]
		.filter(Boolean)
		.join(" · ");
}
function themeCssChanged(
	changes: Array<{ path?: string; oldPath?: string }> | undefined,
) {
	return changes?.some(
		(change) => isThemeCssPath(change.path) || isThemeCssPath(change.oldPath),
	);
}
function spaceConfigChanged(
	changes: Array<{ path?: string; oldPath?: string }> | undefined,
) {
	return changes?.some(
		(change) =>
			isSpaceConfigPath(change.path) || isSpaceConfigPath(change.oldPath),
	);
}
function normalizeSandboxFsPayload(
	payload: SpaceFsChangedPayload,
): SpaceFsChangedPayload | null {
	const result = reconcileSpaceFsSequence(payload, lastSandboxFsSeq);
	lastSandboxFsSeq = result.lastSeq;
	return result.payload;
}

function enqueueSpaceFsChanged(payload: ChannelEnvelope) {
	const rawPayload = payload.payload as SpaceFsChangedPayload;
	const eventSpaceId = payload.spaceId ?? spaceId;
	const installedAppsChanged =
		rawPayload.resync ||
		rawPayload.changes?.some(
			(change) =>
				change.path === SPACE_INSTALLED_APPS_PATH ||
				change.oldPath === SPACE_INSTALLED_APPS_PATH,
		);
	if (installedAppsChanged) {
		invalidateInstalledApps(eventSpaceId);
		dispatchInstalledAppsChanged(eventSpaceId);
		// Re-warm, so the next file open reads the new defaults from memory.
		if (eventSpaceId === spaceId)
			void readInstalledApps(eventSpaceId).catch(() => {});
	}

	if (eventSpaceId !== spaceId) return;
	const eventPayload = normalizeSandboxFsPayload(rawPayload);
	if (!eventPayload) return;
	const generation = spaceFsEventGeneration;
	const sourceKey = activeFsSourceKey;
	void spaceFsRepo
		.invalidateFsChanged(eventSpaceId, eventPayload)
		.then(({ refreshDirs }) => {
			if (generation !== spaceFsEventGeneration || eventSpaceId !== spaceId)
				return;
			scheduleSpaceFsRefresh({
				eventPayload,
				dirs: refreshDirs,
				eventSpaceId,
				sourceKey,
				generation,
			});
		})
		.catch((error) => {
			console.error("[files] Failed to apply filesystem change", error);
		});
}

function isCurrentSpaceFsRefresh(batch: SpaceFsRefreshBatch) {
	return (
		batch.generation === spaceFsEventGeneration &&
		spaceId === batch.eventSpaceId &&
		activeFsSource.kind === "live" &&
		activeFsSourceKey === batch.sourceKey
	);
}

function scheduleSpaceFsRefresh(input: {
	eventPayload: SpaceFsChangedPayload;
	dirs: Set<string>;
	eventSpaceId: string;
	sourceKey: string;
	generation: number;
}) {
	const { eventPayload, eventSpaceId } = input;
	if (eventPayload.resync || themeCssChanged(eventPayload.changes))
		refreshThemeCss(eventSpaceId);
	if (eventPayload.resync || spaceConfigChanged(eventPayload.changes))
		refreshSpaceConfig(eventSpaceId);
	const backgroundPath =
		newChatBackground?.source.kind === "space"
			? newChatBackground.source.path
			: null;
	if (
		backgroundPath &&
		(eventPayload.resync ||
			eventPayload.changes?.some(
				(change) =>
					change.path === backgroundPath || change.oldPath === backgroundPath,
			))
	)
		emitBackgroundFileChanged(backgroundPath);

	const changes = eventPayload.changes ?? [];
	invalidateFilePreviews(eventSpaceId, changes);

	const batch: SpaceFsRefreshBatch = {
		eventSpaceId,
		sourceKey: input.sourceKey,
		generation: input.generation,
		resync: Boolean(eventPayload.resync),
		dirs: input.dirs,
		boardManifestPaths: new Set(),
		inlineFilePaths: new Set(),
	};
	if (!isCurrentSpaceFsRefresh(batch)) return;
	if (batch.resync) {
		spaceFsRefreshCoordinator.enqueue(batch);
		return;
	}

	for (const change of eventPayload.changes ?? []) {
		if (change.kind === "rename" && change.oldPath && change.path) {
			boardPreview.renamePath(change.oldPath, change.path);
			fileWorkspace.renamePath(change.oldPath, change.path);
			renameAppWindows(change.oldPath, change.path);
		} else if (change.kind === "delete" && change.path) {
			boardPreview.closeBoardsAtPath(change.path, change.nodeType === "dir");
			appPreview.closeFilesAtPath(change.path, change.nodeType === "dir");
		}
		if (
			change.path &&
			change.kind !== "delete" &&
			boardPreview.hasBoard(change.path)
		)
			batch.boardManifestPaths.add(change.path);

		const isOwnPendingChange = fileWorkspace.isOwnPendingFileSave(
			change.path,
			eventPayload.source,
			change.kind,
			eventPayload.mutationId,
		);
		for (const tab of fileWorkspace.inlineFileTabs) {
			if (change.path !== tab.path && change.oldPath !== tab.path) continue;
			const disposition = classifyInlineFileFsChange({
				change,
				current: tab.response,
				dirty: fileWorkspace.isInlineFileDirty(tab.path),
				ownMutation: isOwnPendingChange,
			});
			if (disposition === "acknowledged") continue;
			if (disposition === "deleted") fileWorkspace.closeInlineFileTab(tab.path);
			else if (disposition === "refresh" && change.path)
				batch.inlineFilePaths.add(change.path);
			else fileWorkspace.markInlineFileExternalChange(tab.path);
		}
	}
	spaceFsRefreshCoordinator.enqueue(batch);
}

async function refreshVisibleFsDirs(batch: SpaceFsRefreshBatch) {
	if (batch.dirs.has("")) await loadFileTree(true);
	if (!isCurrentSpaceFsRefresh(batch)) return;
	const refreshes: Promise<void>[] = [];
	for (const dir of batch.dirs) {
		if (!dir) continue;
		const node = fileWorkspace.findFsNode(dir);
		if (!node?.isOpen) continue;
		fileWorkspace.markDirectoryUnloaded(dir);
		refreshes.push(
			expandDirectory({ ...node, isOpen: false, isLoaded: false }),
		);
	}
	await Promise.all(refreshes);
}

async function refreshSpaceFsBatch(batch: SpaceFsRefreshBatch) {
	if (!isCurrentSpaceFsRefresh(batch)) return;
	if (batch.resync) {
		const inlineRefreshes = inlineFileTabs
			.filter((tab) => !fileWorkspace.isInlineFileDirty(tab.path))
			.map((tab) => fileWorkspace.refreshInlineFile(tab.path));
		await Promise.all([
			loadFileTree(true),
			boardPreview.reconcileOpenBoards(),
			...inlineRefreshes,
		]);
		return;
	}

	const boardRefreshes = [...batch.boardManifestPaths].map((path) =>
		boardPreview.refreshBoardManifest(path),
	);
	const inlineRefreshes = [...batch.inlineFilePaths]
		.filter((path) => !fileWorkspace.isInlineFileDirty(path))
		.map((path) => fileWorkspace.refreshInlineFile(path));
	await Promise.all([
		refreshVisibleFsDirs(batch),
		...boardRefreshes,
		...inlineRefreshes,
	]);
}

async function handleWsEvent(payload: ChannelEnvelope) {
	try {
		sidePanel.ingest(payload);
		// Shell consumers only. Chat kernel is a single fan-out below so we never
		// double-apply session/task semantics against the same host state.
		if (payload.type === "space.ports.changed") {
			applyPortsChanged(payload);
		} else if (payload.type === SPACE_WALLET_UPDATED_EVENT) {
			refreshWallet();
		} else if (payload.type === "app.version.published") {
			const published = parseAppVersionPublished(payload);
			if (published) {
				dispatchAppsChanged({
					spaceId,
					app: published.app,
					version: published.version,
				});
			}
		} else if (
			payload.type === "app.domain.updated" ||
			payload.type === "app.domain.removed"
		) {
			const change = parseAppDomainEvent(payload);
			if (change) dispatchAppDomainsChanged(change);
		} else if (payload.type === "label.assignments.updated") {
			const snapshot = parseResourceLabelRealtimePayload({
				spaceId: payload.spaceId,
				payload: payload.payload,
			});
			if (snapshot?.spaceId === spaceId)
				await syncResourceLabelsToCache(snapshot);
		} else if (
			payload.type === "task.created" ||
			payload.type === "task.updated"
		) {
			// Route-detail host still observes task envelopes for the right panel.
			const eventPayload = payload.payload as {
				task?: Partial<TaskRunRecord> & {
					id?: string;
					spaceId?: string;
				};
			};
			const task = eventPayload.task;
			if (task?.id) {
				const eventSpaceId = task.spaceId ?? payload.spaceId ?? spaceId;
				if (eventSpaceId === spaceId) {
					taskRealtimeSeq += 1;
					taskRealtimeEvent = { spaceId, payload, seq: taskRealtimeSeq };
					mergeCachedTaskRun(spaceId, { ...task, id: task.id });
				}
			}
		}

		const targetSessionId =
			typeof payload.sessionId === "string" ? payload.sessionId : null;
		if (
			payload.type === "session.turn.created" &&
			targetSessionId &&
			targetSessionId !== activeSessionId
		) {
			const turn = payload.payload.turn as
				| {
						id?: unknown;
						sequence?: unknown;
						userUuid?: unknown;
						meta?: unknown;
						createdAt?: unknown;
						authorProfile?: {
							displayName?: unknown;
							avatarUrl?: unknown;
						} | null;
				  }
				| undefined;
			const senderUuid =
				typeof turn?.userUuid === "string" ? turn.userUuid : null;
			if (
				senderUuid &&
				senderUuid !== authStore.userUuid &&
				readRecordedTurnInitiator(turn?.meta) === "human" &&
				canRunDanmakuCatchup()
			) {
				const text = extractDanmakuText(turn);
				if (text) {
					const ap = turn?.authorProfile;
					const authorName =
						(ap && typeof ap.displayName === "string"
							? ap.displayName.trim()
							: "") || fallbackUserName(senderUuid);
					const avatarUrl =
						ap && typeof ap.avatarUrl === "string" ? ap.avatarUrl : null;
					const turnId = typeof turn?.id === "string" ? turn.id : payload.id;
					const sequence =
						typeof turn?.sequence === "number" ? turn.sequence : null;
					if (sequence !== null) {
						danmakuController.push({
							id: turnId,
							text,
							sessionId: targetSessionId,
							sequence,
							userUuid: senderUuid,
							authorName,
							avatarUrl,
							createdAt:
								typeof turn?.createdAt === "string"
									? turn.createdAt
									: new Date(payload.timestamp).toISOString(),
							source: "live",
						});
						rememberSpaceDanmakuTurn(danmakuUserKey(), spaceId, turnId);
					}
				}
			}
		}

		// One chat ingest path — host owns session/task/generation reconciliation.
		await sessionChat.ingestRealtimeEnvelope(payload);
	} catch (error) {
		console.error("[WS] handleWsEvent error:", error);
	}
}
onDestroy(() => {
	setHostTabDirty(false);
	if (activeSessionId) sessionChat.captureCurrentScrollAnchor(activeSessionId);
	sessionChat.flushComposerDraft();
	sessionChat.dispose();
	if (workspaceNoticeTimer) clearTimeout(workspaceNoticeTimer);
	spaceBootstrap.resetLoaded();
	// A flush still running must not navigate away from wherever we went.
	appNavigator.cancel();
	appRouteSequence += 1;
	heldNavigation = null;
});

/** The navigation held while dirty Apps flush; any later navigation supersedes it. */
let heldNavigation: Navigation | null = null;
let flushingApps = false;
/** The one resumed navigation the guard lets through, by destination. */
let releasedHref: string | null = null;

async function resumeHeldNavigation() {
	flushingApps = true;
	let clean = false;
	try {
		clean = await appPreview.flushAll();
	} catch {
		// A failed flush counts as unsaved work; the viewer decides.
	} finally {
		flushingApps = false;
	}
	const target = heldNavigation;
	heldNavigation = null;
	if (!target?.to) return;
	if (!clean || fileWorkspace.hasDirtyInlineFiles()) {
		if (!confirm(m.workspace_leave_unsaved({}, { locale: getLocale() })))
			return;
	}
	releasedHref = target.to.url.href;
	// Back and forward stay history moves instead of new entries.
	if (target.type === "popstate") history.go(target.delta);
	else void goto(target.to.url);
}

// One guard for everything leaving the workspace would lose: file drafts that
// are still syncing and App documents with unsaved work. Asks at most once.
beforeNavigate((navigation) => {
	if (navigation.shallow) return;
	const destination = navigation.to?.url;
	const resource = destination && resourceFromUrl(destination);
	if (
		resource &&
		resource.spaceId === spaceId &&
		!navigation.willUnload &&
		destination?.searchParams.get("native") !== "1"
	) {
		navigation.cancel();
		void openResourceOrFallback(resource.target);
		return;
	}
	appNavigator.cancel();
	if (activeSessionId) sessionChat.captureCurrentScrollAnchor(activeSessionId);
	sessionChat.flushComposerDraft();
	void fileWorkspace.persistInlineFileDrafts();
	void fileWorkspace.flushInlineFiles();
	// Only the resumed navigation passes; any other one clears the release.
	const released = releasedHref === navigation.to?.url.href;
	releasedHref = null;
	heldNavigation = null;
	if (released) return;
	const appsDirty = appPreview.hasDirty();
	if (!appsDirty && !fileWorkspace.hasDirtyInlineFiles()) return;
	// Cancelling an unload makes the browser ask the viewer itself.
	if (navigation.willUnload) {
		navigation.cancel();
		return;
	}
	const fromUrl = navigation.from?.url;
	const toUrl = navigation.to?.url;
	if (!fromUrl || !toUrl) return;
	// Query-only changes (preview open/close) keep drafts and App windows.
	if (toSpaceIdPath(fromUrl.pathname) === toSpaceIdPath(toUrl.pathname)) return;
	const fsSourceChanging =
		fromUrl.pathname.includes("/checkpoints/") !==
		toUrl.pathname.includes("/checkpoints/");
	const sameSpace =
		Boolean(spaceId) &&
		scope.spaceAt(toUrl, (id) =>
			sessionChat.hasSession(id) ? spaceId : null,
		) === spaceId;
	// Only prompt when unsaved work cannot survive the transition.
	if (!fsSourceChanging && sameSpace) return;
	if (!appsDirty) {
		if (!confirm(m.workspace_leave_unsaved({}, { locale: getLocale() })))
			navigation.cancel();
		return;
	}
	// Apps flush asynchronously: hold the navigation, then resume it.
	navigation.cancel();
	heldNavigation = navigation;
	if (!flushingApps) void resumeHeldNavigation();
});

onNavigate(({ shallow }) => {
	if (!shallow && fileWorkspace.hasDirtyInlineFiles())
		return fileWorkspace.persistInlineFileDrafts();
});

const unsavedWork = $derived(
	appPreview.hasDirty() || fileWorkspace.hasDirtyInlineFiles(),
);
$effect(() => setHostTabDirty(unsavedWork));
onMount(() => trackUnsavedWork(() => unsavedWork));
onMount(() =>
	reachability.onReconnect(() => {
		if (spaceStatus.loadFailure) retryLoadSpace();
	}),
);

function resizeFilesTree(): ResizeSession | null {
	if (isMobile || effectiveRightSidebarCollapsed || !workspaceBodyEl)
		return null;
	const startWidth = uiState.rightSidebarWidth;
	const maxWidth =
		workspaceBodyEl.clientWidth -
		(mainPanelHidden ? 0 : MAIN_PANEL_MIN_WIDTH) -
		(activeWindowKind ? PREVIEW_MIN_WIDTH : 0);
	return {
		move: (dx) =>
			uiState.setRightSidebarWidth(Math.min(startWidth - dx, maxWidth), false),
		end: () => uiState.setRightSidebarWidth(uiState.rightSidebarWidth),
	};
}

function toggleRightSidebar() {
	// Main header: hide/show Files chrome with consistent show/hide semantics.
	// Handles empty-rail (tree collapsed, no preview) so the first click always paints.
	previewLayout.toggleFilesChrome();
}

function syncPreviewQuery(ref: WindowRef | null, replace = true) {
	if (!committingAppNavigation) appNavigator.cancel();
	appRouteSequence += 1;
	if (typeof window === "undefined") return;
	const search = new URLSearchParams(window.location.search);
	// Canonicalize the legacy public-slug query when preview state changes.
	search.delete("file");
	const appTab =
		ref?.kind === "app"
			? appPreview.previews.find((tab) => tab.key === ref.key)
			: null;
	const resource = appTab?.launch?.hash
		? readResourceAppLaunch(appTab.launch.hash)
		: null;
	search.delete("appHash");
	if (appTab?.launch?.hash && appTab.launch.hash.length <= 2048)
		search.set("appHash", appTab.launch.hash);
	writeResourceAppTarget(
		search,
		resource?.spaceId === spaceId ? resource.target : null,
	);
	const next = withWindowParam(window.location.pathname, search, ref);
	const current = `${window.location.pathname}${window.location.search}`;
	if (next === current) return;
	void goto(next, {
		shallow: true,
		replace,
		state: {
			...page.state,
			workspacePreview: ref ? encodeWindowParam(ref) : null,
		},
	});
}

function currentPreviewRef(): WindowRef | null {
	return windowManager.currentRef();
}
async function loadFileTree(force = false) {
	await fileWorkspace.loadFileTree(force);
}
async function expandDirectory(node: SpaceFsNode) {
	await fileWorkspace.expandDirectory(node);
}
async function refreshFileTree() {
	await fileWorkspace.refreshFileTree();
}
async function handleCreateFile(parentPath: string) {
	await fileWorkspace.handleCreateFile(parentPath);
}
async function handleCreateBoard(parentPath: string) {
	await fileWorkspace.handleCreateBoard(parentPath);
}
async function handleCreateDir(parentPath: string) {
	await fileWorkspace.handleCreateDir(parentPath);
}
async function handleRenameNode(node: SpaceFsNode) {
	const prevPath = node.path;
	await fileWorkspace.handleRenameNode(node);
	// If active preview path changed via rename, keep query in sync.
	const next = currentPreviewRef();
	if (next) windowManager.syncCurrent();
	else if (routePreviewRef?.key === prevPath) syncPreviewQuery(null, true);
}
async function handleMoveNode(node: SpaceFsNode, targetDir: string) {
	const prevPath = node.path;
	await fileWorkspace.handleMoveNode(node, targetDir);
	const next = currentPreviewRef();
	if (next) windowManager.syncCurrent();
	else if (routePreviewRef?.key === prevPath) syncPreviewQuery(null, true);
}
function handleDownloadNode(node: SpaceFsNode) {
	fileWorkspace.handleDownloadNode(node);
}
async function handleDeleteNode(node: SpaceFsNode) {
	const origin = spaceId;
	const deleted = await fileWorkspace.handleDeleteNode(node);
	if (!deleted || origin !== spaceId) return;
	showWorkspaceNotice(
		m.file_deleted_notice({ name: node.name }, { locale: getLocale() }),
		"delete",
	);
	boardPreview.closeBoardsAtPath(node.path, node.type === "dir");
	appPreview.closeFilesAtPath(node.path, node.type === "dir");
}
async function openInlineFile(
	path: string,
	options: { syncUrl?: boolean } = {},
) {
	if (filesColumnHidden) previewLayout.setFilesColumnHidden(false);
	await windowManager.openFile(path, options);
}
async function openSpaceFile(path: string, fileSpaceId: string) {
	if (fileSpaceId === spaceId)
		return openWorkspaceFile(path, { preserveHistory: false });
	await goto(buildSpaceFileWindowRoute(fileSpaceId, path));
}
async function openLinkedInlineFile(target: string | WorkspaceFileLinkTarget) {
	if (typeof target === "string") await openWorkspaceFile(target);
	else await openWorkspaceFile(target.path, { position: target.position });
}
const resolveWorkspaceAsset: ResolveWorkspaceAsset =
	fileWorkspace.resolveActiveFsAsset;
async function goBackInlineFile() {
	await windowManager.goBackFile();
}
function closeInlineFile() {
	windowManager.closeActive();
}
async function openInlineBoard(
	path: string,
	options: { syncUrl?: boolean } = {},
) {
	if (filesColumnHidden) previewLayout.setFilesColumnHidden(false);
	await windowManager.openBoard(path, options);
}
async function openTask(taskRunId: string, taskSpaceId = spaceId) {
	if (!taskSpaceId) return;
	await goto(withCurrentWindow(buildSpaceTaskRoute(taskSpaceId, taskRunId)), {
		reset: false,
	});
}
function closeInlineBoard() {
	const path = activeInlineBoardPath;
	if (path) windowManager.close("board", path);
	else windowManager.closeActive();
}
async function commitInlineBoard(
	boardId: string,
	patch: import("@cohub/protocol").BoardPatch,
) {
	await boardPreview.commitBoard(boardId, patch);
}
function playInlineBoard(
	boardId: string,
	command: import("@cohub/protocol").BoardPlaybackCommand,
) {
	return boardPreview.playBoard(boardId, command);
}
async function retryInlineBoardSave(boardId: string) {
	await boardPreview.retryBoardSave(boardId);
}
function openInlinePort(
	port: string,
	url: string,
	options: { autoOpened?: boolean; syncUrl?: boolean } = {},
) {
	if (filesColumnHidden) previewLayout.setFilesColumnHidden(false);
	windowManager.openPort(port, url, options);
}
function activateInlineFileTab(path: string) {
	windowManager.activate("file", path);
}
function activateInlineBoardTab(path: string) {
	windowManager.activate("board", path);
}
function activateInlinePortTab(port: string) {
	windowManager.activate("port", port);
}
function closeInlinePort() {
	const port = activeInlinePort;
	if (port) windowManager.close("port", port);
	else windowManager.closeActive();
}
function closeInlineFileTab(path: string, skipConfirm = false) {
	windowManager.close("file", path, skipConfirm);
}
function closeInlineBoardTab(path?: string) {
	windowManager.close("board", path ?? activeInlineBoardPath);
}
function closeInlinePortTab(port?: string) {
	windowManager.close("port", port ?? activeInlinePort);
}
/** File windows follow a moved file without remounting their App. */
function renameAppWindows(fromPath: string, toPath: string) {
	for (const [from, to] of appPreview.renamePath(fromPath, toPath)) {
		windowManager.renameTab("app", from, to);
	}
}
function activateInlineAppTab(key: string) {
	windowManager.activate("app", key);
}
function closeInlineAppTab(key?: string) {
	windowManager.close("app", key ?? activeInlineAppKey);
}
function retryInlineApp(key: string) {
	void appPreview.retry(key);
}
/**
 * The panel owns the iframe, so it hands its surface host up on mount and clears
 * it on unmount. Keep the disposers here so a remount never leaves a stale
 * invoker pointing at a detached frame.
 */
const appSurfaceDisposers = new Map<string, () => void>();
function handleAppComposerChip(key: string, chip: AppComposerChip | null) {
	appPreview.setComposerChip(key, chip);
}
function handleNewChatBackgroundComposerChip(
	appId: string,
	chip: AppComposerChip | null,
) {
	if (chip) {
		newChatBackgroundAppContext = { appId, chip };
		return;
	}
	if (newChatBackgroundAppContext?.appId === appId) {
		newChatBackgroundAppContext = null;
	}
}
function registerAppSurface(key: string, host: AppSurfaceHost | null) {
	appSurfaceDisposers.get(key)?.();
	appSurfaceDisposers.delete(key);
	if (!host) {
		appSurfaceHosts.delete(key);
		return;
	}
	appSurfaceHosts.set(key, host);
	appSurfaceDisposers.set(
		key,
		appSurfaces.register({ id: key, surface: "app" }, (input) =>
			host.call(input),
		),
	);
}
function downloadInlineFile() {
	fileWorkspace.downloadInlineFile();
}
async function retryInlineFile() {
	const path = fileWorkspace.activeInlineFilePath;
	if (!path) return;
	await fileWorkspace.openInlineFile(path, { forceReload: true });
}
async function saveInlineFile() {
	await fileWorkspace.saveInlineFile();
}
function updateInlineFileDraft(path: string, draft: string) {
	fileWorkspace.updateInlineFileDraft(path, draft);
}
async function retryInlineFileSave() {
	await fileWorkspace.retryInlineFileSave();
}
async function overwriteInlineFile() {
	await fileWorkspace.overwriteInlineFile();
}
async function reloadInlineFile() {
	await fileWorkspace.reloadInlineFile();
}
function handleUploadFiles(
	files: File[] | LocalUploadEntry[],
	targetDir: string,
) {
	fileWorkspace.handleUploadFiles(files, targetDir);
}
async function handleFileKeyboardSave(event: KeyboardEvent) {
	if (
		(event.metaKey || event.ctrlKey) &&
		event.key.toLowerCase() === "s" &&
		inlineFile
	) {
		event.preventDefault();
		await saveInlineFile();
	}
	if (event.key === "Escape" && (inlineFile || inlinePortPreview)) {
		event.preventDefault();
		if (inlinePortPreview) closeInlinePort();
		else closeInlineFile();
		return;
	}
	// Overlays have no chrome of their own, so Escape is the one host-owned way
	// to get rid of an App that never calls requestClose().
	if (event.key === "Escape" && desktopLayers.count > 0) {
		event.preventDefault();
		desktopLayers.dismissAll();
	}
}
async function copyInlineFileContent() {
	await fileWorkspace.copyInlineFileContent();
}
function getFileActionNode(path: string): SpaceFsNode {
	return fileWorkspace.getFileActionNode(path);
}

function insertPathReference(path: string) {
	insertComposerSnippet(` \`${path}\` `);
	uiState.mobileRightDrawerOpen = false;
}

function insertActiveSessionReference() {
	if (!activeSessionId) return;
	insertPathReference(`/sessions/${activeSessionId}.jsonl`);
}

function insertFilePathReference(path: string) {
	insertPathReference(path);
}

function editResourceLabels(
	resourceType: "session" | "checkpoint" | "file",
	resourceRef: string,
	anchorEl: HTMLElement | null = null,
) {
	labelPickerResource = { type: resourceType, ref: resourceRef, anchorEl };
}

function hasResourceActions() {
	// Session header actions are always session-scoped.
	return Boolean(activeSessionState?.session) && !readerView;
}

function closeResourceActionMenu() {
	resourceActionMenuOpen = false;
}

function insertHeaderReference() {
	// Always insert the active session reference from the session header.
	insertActiveSessionReference();
	closeResourceActionMenu();
}

function focusComposerSoon() {
	requestAnimationFrame(() => {
		window.dispatchEvent(new CustomEvent("cohub:composer-focus"));
	});
}

async function jumpRelativeTurn(direction: 1 | -1) {
	const railItems = sessionChat.activeTurnRailItems;
	if (!activeSessionId || railItems.length === 0) return;
	const current = sessionChat.currentTurnSequence;
	const sorted = railItems.map((turn) => turn.sequence).sort((a, b) => a - b);
	if (sorted.length === 0) return;
	let target: number | undefined;
	if (current == null) {
		target = direction > 0 ? sorted[0] : sorted.at(-1);
	} else if (direction > 0) {
		target = sorted.find((sequence) => sequence > current) ?? sorted.at(-1);
	} else {
		target = sorted.findLast((sequence) => sequence < current) ?? sorted[0];
	}
	if (target == null || target === current) return;
	await sessionChat.jumpToTurn(target);
}

function handleSessionVimKeydown(event: KeyboardEvent) {
	if (event.defaultPrevented || isComposingKeyboardEvent(event)) return;
	if (routeView !== "session" || !activeSessionState) return;
	const key = event.key.toLowerCase();
	if (
		(event.metaKey || event.ctrlKey) &&
		event.shiftKey &&
		!event.altKey &&
		key === "m"
	) {
		event.preventDefault();
		sessionChat.setComposerMode("agent");
		sessionChat.showModelSelector = true;
		void sessionChat.loadModelsCatalog();
		void sessionChat.loadGenerationModelsCatalog();
		return;
	}
	if (isEditableShortcutTarget(event.target)) return;
	if (key !== "g") sessionChat.scroll.clearPendingVimG();
	if (
		event.shiftKey &&
		!event.altKey &&
		!event.metaKey &&
		!event.ctrlKey &&
		key === "g"
	) {
		event.preventDefault();
		sessionChat.scroll.clearPendingVimG();
		sessionChat.scroll.scrollTimelineToBottom(() =>
			sessionChat.scrollToBottomNow(),
		);
		return;
	}
	if (
		event.shiftKey &&
		!event.altKey &&
		!event.metaKey &&
		!event.ctrlKey &&
		(key === "j" || key === "k")
	) {
		event.preventDefault();
		void jumpRelativeTurn(key === "j" ? 1 : -1);
		return;
	}
	if (
		!event.altKey &&
		!event.metaKey &&
		!event.ctrlKey &&
		!event.shiftKey &&
		key === "g"
	) {
		event.preventDefault();
		if (sessionChat.scroll.vimPendingGActive) {
			sessionChat.scroll.clearPendingVimG();
			sessionChat.scroll.scrollTimelineToTop(
				() => sessionChat.beginUserScroll(),
				(top) => sessionChat.setProgrammaticScrollTop(top),
				() => sessionChat.updateCurrentTurnSequence(),
			);
			return;
		}
		sessionChat.scroll.armPendingVimG();
		return;
	}
	if (event.altKey || event.metaKey || event.ctrlKey || event.shiftKey) return;
	if (key === "i") {
		event.preventDefault();
		focusComposerSoon();
		return;
	}
	if (key === "j") {
		event.preventDefault();
		sessionChat.scroll.scrollTimelineByLines(1, () =>
			sessionChat.beginUserScroll(),
		);
		return;
	}
	if (key === "k") {
		event.preventDefault();
		sessionChat.scroll.scrollTimelineByLines(-1, () =>
			sessionChat.beginUserScroll(),
		);
	}
}

onMount(() => {
	pageMounted = true;
	spaceRealtime.start();
	spacePresence.start();
	sessionChat.loadSessionScrollAnchors();
	window.addEventListener("keydown", handleSessionVimKeydown);
	const handleAppsChanged = (event: Event) => {
		appResolver.clear();
		const detail = (
			event as CustomEvent<{ spaceId?: string; app?: { id?: string } }>
		).detail;
		if (detail?.spaceId !== spaceId || typeof detail.app?.id !== "string")
			return;
		// A republished App may declare different file handlers.
		fileHandlers.clear();
		appPreview.refreshIfOpen(detail.app.id);
	};
	window.addEventListener(APPS_CHANGED_EVENT, handleAppsChanged);
	const stopSessionSync = startSessionSync();
	const offSpaceConfigUpdated = subscribeSpaceConfig((config) => {
		spaceConfig = config;
	});
	const offSpaceConfigBackgroundAction = subscribeSpaceConfigBackgroundAction(
		(payload) => {
			if (!shouldShowNewChatBackground) return;
			void sessionChat.applyBackgroundComposerPayload(payload);
		},
	);
	const handleAppNavigationRequest = (event: Event) => {
		const request = (event as CustomEvent<AppNavigationOpenRequest>).detail;
		if (!request || request.spaceId !== spaceId) return;
		event.preventDefault();
		void handleAppNavigationOpen(request.message).then((result) => {
			if (
				!result.handled &&
				request.fallbackHref &&
				request.spaceId === spaceId
			)
				void goto(request.fallbackHref, { reset: false });
		});
	};
	window.addEventListener(
		APP_NAVIGATION_OPEN_EVENT,
		handleAppNavigationRequest,
	);
	const handleOpenInlineFileEvent = (e: Event) => {
		const custom = e as CustomEvent<{ spaceId?: string; path?: string }>;
		if (custom.detail?.spaceId !== spaceId || !custom.detail?.path) return;
		void openInlineFile(custom.detail.path);
	};
	const handleResourceActionMenuKeydown = (e: KeyboardEvent) => {
		if (e.key === "Escape") {
			closeResourceActionMenu();
		}
	};
	const handleResourceActionMenuClickOutside = (e: MouseEvent) => {
		const target = e.target as HTMLElement;
		if (!target.closest("[data-resource-actions]")) {
			closeResourceActionMenu();
		}
	};
	const flushInlineFiles = () => {
		void fileWorkspace.flushInlineFiles();
	};
	const handleVisibilityChange = () => {
		if (document.visibilityState === "hidden") {
			flushInlineFiles();
			return;
		}
		scheduleDanmakuCatchup();
	};
	const handleWindowFocus = () => scheduleDanmakuCatchup();
	window.addEventListener("cohub:open-inline-file", handleOpenInlineFileEvent);
	for (const type of COMPOSER_EVENTS) {
		window.addEventListener(type, revealMainPanel, { capture: true });
	}
	window.addEventListener("keydown", handleFileKeyboardSave);
	window.addEventListener("keydown", handleResourceActionMenuKeydown);
	window.addEventListener("blur", flushInlineFiles);
	window.addEventListener("focus", handleWindowFocus);
	document.addEventListener("visibilitychange", handleVisibilityChange);
	document.addEventListener("click", handleResourceActionMenuClickOutside);
	scheduleStatusRefresh();
	scheduleDanmakuCatchup();
	// Serve desktop commands addressed at this tab while a workspace is mounted.
	const offDesktopCommandHost = registerDesktopCommandHost(
		async (command, context) => {
			if (command.type !== "desktop.open") {
				return {
					status: "unsupported",
					error: {
						code: "unsupported_command",
						message: `This Cohub version cannot handle "${command.type}".`,
					},
				};
			}
			// An app window lives inside one workspace; refuse rather than navigate away.
			if (context.source?.spaceId && context.source.spaceId !== spaceId) {
				return {
					status: "desktop_host_unavailable",
					error: {
						code: "space_mismatch",
						message:
							"This Cohub tab is showing a different Space than the one the command came from.",
					},
				};
			}

			if (command.target.kind === "file") {
				await openWorkspaceNavigation(
					{ kind: "file", spaceId, path: command.target.path },
					"desktop_command",
				);
				return { status: "applied" };
			}

			const openContext: WorkspaceAppOpenContext = {
				source: "desktop_command",
				...(context.source?.sessionId
					? { sessionId: context.source.sessionId }
					: {}),
				...(context.source?.turnId ? { turnId: context.source.turnId } : {}),
				...(context.source?.toolCallId
					? { toolCallId: context.source.toolCallId }
					: {}),
			};

			// Compact wire form: absent surface already means window.
			const opened = await openWorkspaceApp({
				appId: command.target.appId,
				label: command.target.label,
				launch: command.target.launch ?? null,
				openContext,
				surface: command.target.surface === "overlay" ? "overlay" : "window",
			});
			if (!opened.ok) {
				return {
					status: "rejected",
					error: {
						code: "overlay_limit",
						message: OVERLAY_LIMIT_MESSAGE,
					},
				};
			}
			if (!command.call) return { status: "applied" };
			return desktopCallOutcome(
				await callOpenedApp(command.target.appId, opened.surface, {
					commandId: context.commandId,
					...command.call,
				}),
			);
		},
	);
	return () => {
		offDesktopCommandHost();
		if (activeSessionId)
			sessionChat.captureCurrentScrollAnchor(activeSessionId);
		window.removeEventListener("keydown", handleSessionVimKeydown);
		window.removeEventListener(APPS_CHANGED_EVENT, handleAppsChanged);
		stopSessionSync();
		offSpaceConfigUpdated();
		offSpaceConfigBackgroundAction();
		danmakuController.dispose();
		spaceStatus.dispose();
		boardPreview.dispose();
		fileWorkspace.dispose();
		portPreview.dispose();
		for (const dispose of appSurfaceDisposers.values()) dispose();
		appSurfaceDisposers.clear();
		appResolver.clear();
		appPreview.dispose();
		desktopLayers.dismissAll();
		appSurfaces.clear();
		sessionChat.scroll.stopVimScroll();
		sessionChat.scroll.clearPendingVimG();
		sessionChat.persistSessionScrollAnchorsNow();
		pageMounted = false;
		spacePresence.dispose();
		spaceRealtime.dispose();
		window.removeEventListener(
			APP_NAVIGATION_OPEN_EVENT,
			handleAppNavigationRequest,
		);
		window.removeEventListener(
			"cohub:open-inline-file",
			handleOpenInlineFileEvent,
		);
		for (const type of COMPOSER_EVENTS) {
			window.removeEventListener(type, revealMainPanel, { capture: true });
		}
		window.removeEventListener("keydown", handleFileKeyboardSave);
		window.removeEventListener("keydown", handleResourceActionMenuKeydown);
		window.removeEventListener("blur", flushInlineFiles);
		window.removeEventListener("focus", handleWindowFocus);
		document.removeEventListener("visibilitychange", handleVisibilityChange);
		document.removeEventListener("click", handleResourceActionMenuClickOutside);
		resetDanmakuCatchup();
		deactivateSpaceConfig();
	};
});
function resetSpaceScopedState(currentSpaceId: string) {
	appResolver.clear();
	spaceFsEventGeneration += 1;
	spaceFsRefreshCoordinator.reset();
	lastSandboxFsSeq = null;
	// Chat-scoped state (sessions/turns/tasks/scroll/generation/share) lives on host.
	sessionChat.enterSpace(currentSpaceId);
	space = null;
	spaceConfig = null;
	spaceStatus.reset();
	newChatProfileExpanded = false;
	newChatProfileCanExpand = false;
	newChatProfileBodyMaxHeight = 320;
	newChatProfileViewportEl = null;
	newChatProfileContentEl = null;
	newChatProfileBodyEl = null;
	spaceRealtime.resetRecoveredConnection();
	// Chat-owned UI (turn rail / route turn) is reset by sessionChat.enterSpace.
	// Entering a Space is a context teardown: run it through the coordinator so the
	// previews being discarded cannot write their URL over the incoming route.
	windowManager.resetForContext(() => {
		fileWorkspace.resetForSpace(currentSpaceId, { force: true });
		boardPreview.closeBoard();
		portPreview.setEndpoints({});
		portPreview.closePort();
		portPreview.closeReadyToast();
	});
	taskRealtimeEvent = null;
	taskRealtimeSeq = 0;
	resourceActionMenuOpen = false;
	routeDetailHeaderMeta = null;
	creatingSession = false;
}

async function bootstrapSpace(currentSpaceId: string) {
	let sessionLoad: Promise<void> | null = null;
	const spaceLoad = loadSpace();
	const routeSession =
		routeView === "session" && routeSessionId && routeSessionId !== "new"
			? routeSessionId
			: null;
	try {
		// Prepare once. Repeat calls used to re-trigger tail reconcile and look like auto-refresh.
		if (routeSession) {
			const known = scope.knownSession?.(routeSession);
			if (known) sessionChat.upsertSessionRecord(known, { cache: false });
			sessionChat.prepareRouteSession(routeSession);
			sessionLoad = sessionChat
				.loadSessionState(routeSession)
				.catch(() => undefined);
		}
		const cacheRead = spaceRecordRepo.getCached(currentSpaceId);
		const applyCached = (cached: Awaited<typeof cacheRead> | null) => {
			if (!cached?.space || space || spaceId !== currentSpaceId) return false;
			space = cached.space;
			portPreview.setEndpoints(extractPublicEndpoints(cached.space));
			return true;
		};
		const cachedSpace = await withBootstrapCacheTimeout(cacheRead);
		if (spaceId !== currentSpaceId) return;
		if (!applyCached(cachedSpace) && !space && !(await spaceLoad)) {
			applyCached(await cacheRead.catch(() => null));
		}
		if (spaceId !== currentSpaceId) return;
		if (workspaceDataAllowed) {
			void sessionChat.refreshSessions();
			void loadPreviewEndpoints();
			void loadFileTree();
		}
		if (routeSession) {
			await sessionLoad;
			if (spaceId !== currentSpaceId) return;
			void sessionChat.loadTurnIndex(routeSession);
		}
	} catch {
		// Non-blocking; bootstrapping released by controller
	}
}

// React to space changes: reset state and reload data
$effect(() => {
	spaceBootstrap.runForCurrentSpace();
});
$effect(() => {
	const currentSpaceId = spaceId;
	const allowed = workspaceDataAllowed;
	untrack(() => {
		if (allowed) activateSpaceConfig(currentSpaceId);
		else deactivateSpaceConfig();
	});
});
// Close mobile right drawer when the sidebar becomes unavailable (e.g.
// entering a minimal-access space) so it doesn't linger from a previous space.
$effect(() => {
	uiState.mobileRightDrawerAvailable = rightSidebarAvailable;
	if (!rightSidebarAvailable) uiState.mobileRightDrawerOpen = false;
	return () => {
		uiState.mobileRightDrawerAvailable = false;
		uiState.mobileRightDrawerOpen = false;
	};
});
$effect(() => {
	if (!pageMounted) return;
	const enabled =
		inSpaceScope && workspaceDataAllowed && danmakuEnabled && !mainPanelHidden;
	void spaceId;
	void danmakuUserKey();
	resetDanmakuCatchup();
	danmakuController.clear();
	if (enabled) untrack(() => scheduleDanmakuCatchup());
});
$effect(() => {
	if (
		pageMounted &&
		!activeWindowKind &&
		!routePreviewRef &&
		!readResourceAppTarget(page.url.searchParams)
	) {
		untrack(() => {
			previewLayout.exitFocus();
			previewLayout.setMainHidden(false);
		});
	}
});
// Port deep-link guard: if a ?preview=port:XXXX URL is pending but the endpoint
// never arrives (stale link, sandbox not running), clear the preview param and
// undo focus after a timeout.
let portDeepLinkTimer: ReturnType<typeof setTimeout> | null = null;
$effect(() => {
	const ref = routePreviewRef;
	const hasActive = activeWindowKind;
	if (ref?.kind === "port" && !hasActive && previewFocusMode && pageMounted) {
		if (portDeepLinkTimer) clearTimeout(portDeepLinkTimer);
		portDeepLinkTimer = setTimeout(() => {
			portDeepLinkTimer = null;
			// Re-check: endpoint may have arrived during the wait.
			if (
				routePreviewRef?.kind === "port" &&
				!activeWindowKind &&
				previewFocusMode
			) {
				syncPreviewQuery(null, true);
				previewLayout.exitFocus();
			}
		}, 8000);
		return () => {
			if (portDeepLinkTimer) {
				clearTimeout(portDeepLinkTimer);
				portDeepLinkTimer = null;
			}
		};
	}
});
// React to space changes: subscribe to WS events for the new space
$effect(() => {
	const currentSpaceId = spaceId;
	spacePresence.syncSpace();
	spacePresence.updateMeta(presenceMeta);
	if (!pageMounted || !currentSpaceId) return;
	// Shared refcounted room: Sessions host (and any other panel) can join the
	// same space without opening a second sdk.space(id).subscribe.
	return subscribeSpaceChannel(currentSpaceId, (event) => {
		if (event.type === "space.fs.changed") {
			enqueueSpaceFsChanged(event);
			void sessionChat.ingestRealtimeEnvelope(event);
			return;
		}
		void handleWsEvent(event);
	});
});
$effect(() => {
	// Route adapter: external context first, then one-way route hydration.
	const currentSpaceId = spaceId;
	const sourceKey = activeFsSourceKey;
	const preview = routePreviewRef;
	const resourceTarget = readResourceAppTarget(routeSearchParams);
	const appHash =
		preview?.kind === "app" ? readAppHash(routeSearchParams) : null;
	const sessionKey =
		routeView === "session" && routeSessionId ? routeSessionId : null;
	// Retry pending port deep-links when sandbox endpoints arrive.
	if (preview?.kind === "port") void previewEndpoints[preview.key]?.url;
	untrack(() => {
		const contextKey = `${currentSpaceId}\0${sourceKey}`;
		// 1) Space / FS source transition. Tear down through the coordinator so the
		// dying context cannot write its own URL over the route we are navigating to.
		if (contextKey !== appliedPreviewContextKey) {
			windowManager.resetForContext(() => {
				// beforeNavigate already confirmed discard when FS source changes.
				fileWorkspace.switchSource(sourceKey, { force: true });
				// Source change invalidates non-file previews; file tabs already cleared by switchSource.
				for (const tab of [...boardPreview.boards])
					boardPreview.closeBoard(tab.path);
				for (const tab of [...portPreview.previews])
					portPreview.closePort(tab.port);
				appPreview.closeAll();
				displayWindows.closeAll();
			});
			appliedPreviewContextKey = contextKey;
		}

		if (appHash && preview?.kind === "app") {
			void hydrateAppRoute(preview, appHash);
			return;
		}
		appRouteSequence += 1;
		if (resourceTarget) {
			void openResourceOrFallback(resourceTarget);
			return;
		}

		// 2) Compact session navigation returns to chat without disposing preview
		// runtimes. Explicit closes have already removed their tabs before the URL
		// changes, so only a session-key transition can enter this suspended state.
		const sessionChanged =
			appliedPreviewSessionKey !== null &&
			sessionKey !== appliedPreviewSessionKey;
		appliedPreviewSessionKey = sessionKey;
		if (
			isNarrow &&
			sessionChanged &&
			!preview &&
			windowManager.suspendForRoute()
		) {
			return;
		}

		// 3) URL is authoritative only when this adapter is triggered by route
		// context. Internal tab changes are intentionally not dependencies here.
		const result = windowManager.applyRoute(preview);
		if (!result.ok) {
			// Wait for trusted port endpoint; effect re-runs when endpoints update.
			return;
		}
	});
});

const spaceFileDomainProps = $derived.by<
	Omit<
		SpaceFileDomainProps,
		| "inlineFileViewMode"
		| "inlineFileZoom"
		| "inlineFilePanX"
		| "inlineFilePanY"
		| "appPublishTarget"
	>
>(() => ({
	spaceId,
	sidePanel,
	hasSession: Boolean(activeSessionId && !isNewSessionRoute),
	canViewTasks: canViewTaskRuns,
	canManageCronjobs: hasAccessPermission("cronjob.manage"),
	spaceOwnerUsername,
	spaceSlug,
	spaceHasMinimalAccess,
	activeFsReadonly,
	activeCheckpointId:
		activeFsSource.kind === "checkpoint" ? activeFsSource.checkpointId : null,
	canEditFiles,
	activeFsSidebarSubtitle,
	isMobile,
	isPreviewMobile: isNarrow,
	isRightDrawerVisible,
	previewFocusMode,
	previewMainHidden: mainPanelHidden,
	rightSidebarCollapsed: effectiveRightSidebarCollapsed,
	rightSidebarWidth: uiState.rightSidebarWidth,
	rightDragOffsetPx: uiState.rightDragOffsetPx,
	rightIsDragging: uiState.rightIsDragging,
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
	onOpenBoardActivity: openBoardActivity,
	inlinePortPreview,
	inlinePortTabs,
	activeInlinePort,
	inlineAppTabs,
	retainedAppKeys,
	activeInlineAppKey,
	appShell,
	displayTabs: displayWindows.tabs,
	activeDisplay: displayWindows.active,
	displayNames,
	canControlDisplays: hasAccessPermission("command.execute"),
	onlineUsers,
	activeWindowKind,
	inlinePortEndpoint,
	previewEndpoints,
	inlineFilePreview,
	inlineFileDiff: fileWorkspace.inlineFileDiff,
	inlineFileDiffLoading: fileWorkspace.inlineFileDiffLoading,
	inlineFileDiffError: fileWorkspace.inlineFileDiffError,
	inlineFileCopied,
	inlineFileApp,
	inlineFileDragging: fileWorkspace.inlineFileDragging,
	uploadPaneVisible: fileWorkspace.uploadPaneVisible,
	uploadPaneTargetDir: fileWorkspace.uploadPaneTargetDir,
	pendingUploadFiles: fileWorkspace.pendingUploadFiles,
	pendingUploadEntries: fileWorkspace.pendingUploadEntries,
	onSpaceUpdated: (nextSpace: SpaceRecord) => {
		space = nextSpace;
	},
	onMobileRightDrawerClose: () => {
		uiState.mobileRightDrawerOpen = false;
	},
	onSetUploadPaneVisible: (visible: boolean) => {
		fileWorkspace.uploadPaneVisible = visible;
	},
	onToggleDirectory: expandDirectory,
	onRefreshFileTree: refreshFileTree,
	onCreateFile: handleCreateFile,
	onCreateBoard: handleCreateBoard,
	onCreateDir: handleCreateDir,
	onRenameNode: handleRenameNode,
	onMoveNode: handleMoveNode,
	onDeleteNode: handleDeleteNode,
	onDownloadNode: handleDownloadNode,
	onUploadFiles: handleUploadFiles,
	onInsertPathReference: insertPathReference,
	onOpenSpaceFile: openSpaceFile,
	onOpenWorkspaceFile: (path) =>
		openWorkspaceFile(path, { preserveHistory: false }),
	onOpenFileWith: (path) => void openFileWith(path),
	onOpenLinkedInlineFile: openLinkedInlineFile,
	resolveWorkspaceAsset,
	onOpenTask: openTask,
	activeSpaceResource,
	onOpenResource: (target) => void openResourceOrFallback(target),
	onOpenApp: ({ appId, name, meta }) =>
		void openWorkspaceApp({
			appId,
			label: name,
			meta,
			openContext: {
				source: "user",
				...(activeSessionId ? { sessionId: activeSessionId } : {}),
			},
		}),
	onOpenSession: (sessionId, sessionSpaceId) =>
		openSessionTurn(sessionSpaceId, sessionId),
	onRevealPath: (path) => fileWorkspace.revealPath(path),
	onJumpToTurn: (sequence) => sessionChat.jumpToTurnAndUpdateUrl(sequence),
	onOpenTaskBrowser: openTaskBrowser,
	onActivateInlineBoard: activateInlineBoardTab,
	onCloseInlineBoardTab: closeInlineBoardTab,
	onActivateInlinePort: activateInlinePortTab,
	onCloseInlinePortTab: closeInlinePortTab,
	onActivateDisplay: (display: string) =>
		windowManager.activate("display", display),
	onCloseDisplayTab: (display: string) =>
		windowManager.close("display", display),
	onActivateInlineApp: activateInlineAppTab,
	onCloseInlineAppTab: closeInlineAppTab,
	onRetryInlineApp: retryInlineApp,
	onRegisterAppSurface: registerAppSurface,
	onAppComposerChip: handleAppComposerChip,
	onAppWindowState: (key, state) => appPreview.setWindowState(key, state),
	onNavigationOpen: handleAppNavigationOpen,
	onActivateInlineFile: activateInlineFileTab,
	onCloseInlineFileTab: closeInlineFileTab,
	onBackInlineFile: goBackInlineFile,
	onDownloadInlineFile: downloadInlineFile,
	onRetryInlineFile: retryInlineFile,
	onCopyInlineFileContent: copyInlineFileContent,
	onUpdateInlineFileDraft: updateInlineFileDraft,
	onRetryInlineFileSave: retryInlineFileSave,
	onOverwriteInlineFile: overwriteInlineFile,
	onReloadInlineFile: reloadInlineFile,
	onOpenInlinePort: openInlinePort,
	onCommitInlineBoard: commitInlineBoard,
	onPlayInlineBoard: playInlineBoard,
	onRetryInlineBoardSave: retryInlineBoardSave,
	newChatBackgroundBoardPath,
	onToggleNewChatBackground:
		canEditFiles && !activeFsReadonly ? toggleNewChatBackground : undefined,
	onTogglePreviewFocusMode: previewLayout.toggleFocus,
	onTogglePreviewMain: previewLayout.toggleMain,
	treeResize: resizeFilesTree,
	treeVisible: isMobile
		? uiState.mobileRightDrawerOpen
		: !effectiveRightSidebarCollapsed,
	onToggleTree: rightSidebarAvailable ? previewLayout.toggleTree : undefined,
	onEditResourceLabels: editResourceLabels,
	onInsertFilePathReference: insertFilePathReference,
	onGetFileActionNode: getFileActionNode,
	onUploadComplete: fileWorkspace.handleUploadComplete,
	onOpenAppPublish: openAppPublish,
	onOpenMarketplace: () => {
		if (!PUBLIC_MARKETPLACE_APP_ID) return;
		void openWorkspaceApp({
			appId: PUBLIC_MARKETPLACE_APP_ID,
			label: "Marketplace",
			openContext: { source: "user" },
		});
	},
	onOpenInstalledApp: (app) => {
		if (app.source.type !== "marketplace") {
			window.open(app.url, "_blank", "noopener,noreferrer");
			return;
		}
		void openWorkspaceApp({
			appId: app.source.appId,
			label: app.snapshot.name,
			openContext: { source: "user" },
		});
	},
	onCloseAppPublish: () => {
		appPublishTarget = null;
	},
	onVisibleLinesChange: (path, range) =>
		sessionChat.reportFileVisibleLines(path, range),
	onBoardViewStateChange: (state) => sessionChat.reportBoardView(state),
}));

const knownSpace = $derived(
	inSpaceScope ? null : (scope.knownSpace?.(spaceId) ?? null),
);
const headerContext = $derived({
	routeView,
	spaceId,
	space,
	activeSession: activeSessionState?.session,
	activeSessionArchived: Boolean(activeSessionRecord?.archivedAt),
	activeSessionRunning: Boolean(activeSessionRecord?.activeTurn),
	sessionArchiveFailed,
	activeSessionLoaded: activeSessionState?.loaded ?? false,
	activeSessionLoading: activeSessionState?.loading ?? false,
	isNewSessionRoute,
	onlineUsers,
	activeRouteDetailHeader,
	activeSessionId,
	canManageSessionAccess,
	isActiveSessionPublic: activeSessionId
		? sessionChat.share.hasPermission(activeSessionId)
		: false,
	spaceHasMinimalAccess,
	readerView,
	signedIn: authStore.isAuthenticated,
	workspaceDataAllowed,
	capabilities: sessionChat.activeSessionCapabilities,
	rightSidebarAvailable,
	// Icon tracks effective hide (column folded or empty rail with no preview).
	rightSidebarCollapsed: filesChromeEffectivelyHidden,
	spaceIdentity: inSpaceScope
		? null
		: {
				name:
					space?.name?.trim() ||
					space?.title?.trim() ||
					knownSpace?.name ||
					m.spaces_default_name({}, { locale: getLocale() }),
				profile: space
					? getSpacePublicProfile(space)
					: (knownSpace?.publicProfile ?? null),
				href:
					routeSessionId && !isNewSessionRoute
						? withWindowParam(
								buildSpaceSessionRoute(spaceId, routeSessionId),
								null,
								routePreviewRef,
							)
						: null,
			},
});
$effect(() => {
	const session = sessionChat.activeSession;
	const currentSpace = space;
	if (!session || !scope.onActiveSession) return;
	untrack(() => scope.onActiveSession?.(session, currentSpace));
});
const sessionRenameState = $derived(sessionRename.state);
const resourceActionState = $derived({
	open: resourceActionMenuOpen,
	available: hasResourceActions(),
});
const headerActions = {
	openShareModal: (id: string) => sessionChat.openShareModal(id),
	openDisplay: (displayId: string) => {
		if (filesColumnHidden) previewLayout.setFilesColumnHidden(false);
		windowManager.openDisplay(displayId);
	},
	startSessionRename: sessionRename.start,
	cancelSessionRename: sessionRename.cancel,
	submitSessionRename: sessionRename.submit,
	setSessionRenameValue: sessionRename.setValue,
	toggleResourceActionMenu: () => {
		resourceActionMenuOpen = !resourceActionMenuOpen;
	},
	closeResourceActionMenu,
	labelHeaderResource: (anchorEl?: HTMLElement | null) => {
		if (activeSessionState?.session)
			void editResourceLabels(
				"session",
				activeSessionState.session.id,
				anchorEl ?? null,
			);
	},
	insertHeaderReference,
	toggleSessionArchive: toggleActiveSessionArchive,
	toggleRightSidebar,
	pickSpace: () => scope.pickSpace?.(),
};
</script>

<svelte:head>
	<title>{browserTabTitle}</title>
</svelte:head>


{#snippet PanelLoadingState(label: string, compact = false)}
	<CenteredLoading label={label} size={compact ? "compact" : "panel"} />
{/snippet}

{#snippet UserMetaItem(profile: UserProfile | null | undefined, userUuid: string | null | undefined)}
	{#if userUuid}
		<UserIdentity
			name={displayUserName(profile, userUuid)}
			avatarUrl={profile?.avatarUrl}
			seed={userUuid}
			username={profile?.username}
			title={userTitle(profile, userUuid)}
			size="xxs"
			class="text-[11px] text-text-tertiary"
		/>
	{/if}
{/snippet}

{#snippet CopyIdMetaItem(id: string, copied: boolean, onCopy: () => void, label = "Copy ID")}
	<button
		type="button"
		class="inline-flex min-h-6 min-w-0 max-w-full items-center gap-1.5 font-mono text-[11px] text-text-placeholder transition-colors hover:text-text-secondary"
		onclick={onCopy}
		title={label}
	>
		<span class="truncate">{id}</span>
		{#if copied}
			<Check class="h-3 w-3 shrink-0 text-success-soft" />
		{:else}
			<Copy class="h-3 w-3 shrink-0" />
		{/if}
	</button>
{/snippet}

{#if guestAppId && space}
	<SpaceGuestApp
		appId={guestAppId}
		space={{ id: space.id, name: space.name }}
		onJoined={retryLoadSpace}
		onUnavailable={() => (failedGuestAppId = guestAppId)}
	/>
{:else if isBlockingAccess}
	<AccessStateView state={spaceAccessState} retry={retryLoadSpace} />
{:else}
{#if portReadyToast}
	<PortReadyToastView
		port={portReadyToast.port}
		url={portReadyToast.url}
		onPreview={previewPortFromToast}
		onClose={closePortReadyToast}
	/>
{/if}
{#if workspaceNotice}
	{#key workspaceNotice}
		<div role="status" class="workspace-notice toast-surface pointer-events-none">
			{#if workspaceNotice.action}<OperationMark operation={workspaceNotice.action} />{/if}
			<span class="break-words">{workspaceNotice.message}</span>
		</div>
	{/key}
{:else if spaceStatus.restored}
	<div role="status" class="workspace-notice toast-surface restore-feedback pointer-events-none">
		<OperationMark operation="restore" />
		{m.cp_restore_ready({}, { locale: getLocale() })}
	</div>
{/if}
<div
	bind:this={workspaceBodyEl}
	class="workspace-body relative flex-1 min-h-0 flex overflow-hidden bg-[var(--chat-bg)]"
	class:workspace-body--split={workspaceSplit}
	style:--main-panel-width={`${uiState.mainPanelWidth}px`}
	style:--files-tree-width={`${filesTreeWidth}px`}
	style:--main-panel-min-width={`${MAIN_PANEL_MIN_WIDTH}px`}
	style:--preview-min-width={`${PREVIEW_MIN_WIDTH}px`}
>
  {#if inSpaceScope}
    <SpaceDanmakuLayer controller={danmakuController} {spaceId} hidden={mainPanelHidden} />
  {/if}
  <DesktopLayerHost
    manager={desktopLayers}
    surfaces={appSurfaces}
    shell={appShell}
    onNavigationOpen={handleAppNavigationOpen}
  />
  <div
    class="workspace-main relative min-h-0 flex flex-col min-w-0 bg-bg-content"
    class:workspace-main--hidden={mainPanelHidden}
    class:workspace-main--clipped={mainPanelClip.mounted}
    aria-hidden={mainPanelHidden}
    inert={mainPanelHidden ? true : undefined}
  >
    <div class="workspace-main-header relative z-20 shrink-0 overflow-visible bg-bg-primary">
      <SpaceWorkspaceHeader
        context={headerContext}
        sessionRename={sessionRenameState}
        resourceActions={resourceActionState}
        actions={headerActions}
      />
    </div>
    <div class="workspace-main-body flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden">
    {#if isRouteDetailView}
      <SpaceRouteDetailHost
        route={{
          view: routeView as RouteDetailView,
          checkpointId: routeCheckpointId,
          cronjobId: routeCronjobId,
          appId: routeAppId,
          taskId: routeTaskId,
        }}
        {spaceId}
        {space}
        {spaceLoadError}
        {spaceHasMinimalAccess}
        {canEditSpace}
        {canManageApp}
        {taskRealtimeEvent}
        ownerUsername={spaceOwnerUsername}
        {spaceSlug}
        onHeaderMeta={(meta) => {
          routeDetailHeaderMeta = meta;
        }}
        onPreviewApp={(app) => {
          void openWorkspaceApp({
            appId: app.id,
            label: appDisplayTitle(app.meta, app.slug),
            openContext: { source: "user" },
            meta: app.meta,
          });
        }}
      />
    {:else}
      <SessionChatPanel
        host={sessionChat}
        {shouldShowNewChatBackground}
        {newChatBackground}
        newChatBackgroundSpaceId={spaceId}
        onNewChatBackgroundComposerChip={handleNewChatBackgroundComposerChip}
        onNavigationOpen={handleAppNavigationOpen}
        onOpenUrl={openMessageUrl}
        {shouldShowNewChatProfile}
        {newChatProfileExpanded}
        bind:newChatProfileViewportEl
      >
        {#snippet newChatProfile()}
          <NewChatSpaceProfile
            {spaceId}
            {space}
            members={spaceMembers}
            usage={spaceUsage}
            overview={spaceStatus.overview}
            wallet={spaceStatus.wallet}
            onOpenResourceList={(kind) => void openResourceApp(kind)}
            sandbox={spaceSandbox}
            sandboxLoadedFor={spaceSandboxLoadedFor}
            expanded={newChatProfileExpanded}
            canExpand={newChatProfileCanExpand}
            bodyMaxHeight={newChatProfileBodyMaxHeight}
            bind:contentEl={newChatProfileContentEl}
            bind:bodyEl={newChatProfileBodyEl}
            onToggleExpanded={() => {
              newChatProfileExpanded = !newChatProfileExpanded;
            }}
          />
        {/snippet}
      </SessionChatPanel>
    {/if}
    </div>
    {#if previewLayout.mainCollapsePending}
      <div class="main-collapse-hint" role="status">
        <span class="toast-surface">{m.preview_release_to_hide_chat({}, { locale })}</span>
      </div>
    {/if}
  </div>
  {#if mainDividerResize}
    <ResizeHandle label={m.window_resize_panel({}, { locale })} resize={mainDividerResize} layer="workspace" />
  {/if}
  {#if filesColumnMounted || isNarrow}
  <div
    class="files-column-shell min-h-0"
    class:files-column-shell--mobile={isNarrow}
    class:files-column-shell--hidden={filesShellHidden}
    aria-hidden={filesShellHidden}
    inert={filesShellHidden ? true : undefined}
  >
    <div class="files-column-shell-inner min-h-0 flex">
      <SpaceFileDomain
        {...spaceFileDomainProps}
        bind:inlineFileViewMode={fileWorkspace.inlineFileViewMode}
        bind:inlineFileZoom={fileWorkspace.inlineFileZoom}
        bind:inlineFilePanX={fileWorkspace.inlineFilePanX}
        bind:inlineFilePanY={fileWorkspace.inlineFilePanY}
        bind:appPublishTarget
      />
    </div>
  </div>
  {/if}
  <OpenWithDialog
    open={Boolean(openWith)}
    path={openWith?.path ?? ""}
    candidates={openWith?.candidates ?? null}
    defaultAppId={openWith?.defaultAppId ?? null}
    canSetDefault={canEditFiles && !activeFsReadonly}
    onPick={(choice, always) => void pickOpenWith(choice, always)}
    onClose={() => (openWith = null)}
  />
  <SessionShareDialog
    open={sessionChat.share.open && !!sessionChat.share.sessionId}
    shareUrl={sessionChat.share.shareUrl}
    isPublic={sessionChat.share.isCurrentPublic}
    loadingAccess={sessionChat.share.loadingAccess}
    saving={sessionChat.share.saving}
    copied={sessionChat.share.copied}
    error={sessionChat.share.error}
    onClose={sessionChat.share.close}
    onCopyLink={sessionChat.share.copyLink}
    onSetPublic={sessionChat.share.setPublic}
  />
</div>
{/if}

{#if labelPickerResource}
	<ResourceLabelPicker
		{spaceId}
		resourceType={labelPickerResource.type}
		resourceRef={labelPickerResource.ref}
		anchorEl={labelPickerResource.anchorEl}
		onClose={() => {
			labelPickerResource = null;
		}}
	/>
{/if}

<style>
  /*
   * Files column shell: clip the whole (preview + tree) unit when the header
   * hides files. 0fr / 1fr grid is width-accurate without measuring the
   * variable preview+tree size, and only paints the shell (cheap).
   */
  .files-column-shell {
    display: grid;
    flex: 0 0 auto;
    min-width: 0;
    min-height: 0;
    grid-template-columns: 1fr;
    transition:
      flex-grow var(--motion-panel-duration) var(--ease-out),
      grid-template-columns var(--motion-panel-duration) var(--ease-out),
      opacity var(--motion-panel-fade-duration) var(--ease-out);
  }

  .workspace-body--split .files-column-shell {
    flex-grow: 1;
  }

  .files-column-shell--hidden {
    grid-template-columns: 0fr;
    opacity: 0;
    pointer-events: none;
  }

  /* Mobile: drawer/overlay lives inside domain — shell is a transparent host. */
  .files-column-shell--mobile {
    display: contents;
  }

  .files-column-shell--mobile .files-column-shell-inner {
    display: contents;
  }

  .files-column-shell-inner {
    display: flex;
    min-width: 0;
    overflow: hidden;
  }

  .workspace-main {
    flex: 1 1 0%;
    transition:
      flex var(--motion-panel-duration) var(--ease-out),
      opacity var(--motion-panel-fade-duration) var(--ease-out);
  }

  @media (min-width: 680px) {
    .workspace-body--split .workspace-main {
      flex: 0 0
        clamp(
          min(
            var(--main-panel-min-width),
            calc((100% - var(--files-tree-width)) / 2)
          ),
          var(--main-panel-width),
          calc(100% - var(--files-tree-width) - var(--preview-min-width))
        );
    }

    .workspace-body--split .workspace-main--hidden {
      flex-basis: 0px;
      opacity: 0;
      pointer-events: none;
      transition:
        flex var(--motion-panel-duration) var(--ease-out),
        opacity var(--motion-panel-fade-collapse-duration) var(--ease-out);
    }
  }

  @media (horizontal-viewport-segments: 2) {
    .workspace-body--split .workspace-main:not(.workspace-main--hidden) {
      flex: 0 0
        max(
          260px,
          calc(env(viewport-segment-width 0 0, 50%) - var(--shell-rail-width, 0px))
        );
    }

    .workspace-body--split .workspace-main:not(.workspace-main--hidden) ~ .files-column-shell {
      margin-left: max(
        0px,
        calc(
          env(viewport-segment-left 1 0, 0px) -
            env(viewport-segment-right 0 0, 0px)
        )
      );
    }
  }

  .workspace-main--clipped {
    overflow: hidden;
  }

  .workspace-main--clipped > :global(*) {
    min-width: var(--main-panel-min-width);
  }

  :global(body.layout-resizing) .workspace-main,
  :global(body.layout-resizing) .files-column-shell {
    transition: none !important;
  }

  @media (prefers-reduced-motion: reduce) {
    .workspace-main,
    .files-column-shell {
      transition: none !important;
    }
  }

  .main-collapse-hint {
    position: absolute;
    inset: 0;
    z-index: var(--z-workspace-chrome);
    display: flex;
    align-items: center;
    justify-content: center;
    background: color-mix(in srgb, var(--overlay-scrim-strong) 18%, transparent);
    color: var(--text-primary);
    font-size: 12px;
    font-weight: 500;
    pointer-events: none;
    animation: main-collapse-hint-in var(--motion-fast) var(--ease-out);
  }

  .main-collapse-hint > span {
    padding: 6px 12px;
    border-radius: 999px;
  }

  @keyframes main-collapse-hint-in {
    from {
      opacity: 0;
    }
  }

  @media (prefers-reduced-motion: reduce) {
    .main-collapse-hint {
      animation: none;
    }
  }

  .workspace-notice {
    position: fixed;
    right: 1rem;
    bottom: calc(1rem + var(--safe-area-bottom, 0px));
    z-index: var(--z-workspace-toast);
    max-width: min(22rem, calc(100vw - 2rem));
    color: var(--color-text-secondary);
    font-size: 0.75rem;
    line-height: 1rem;
    padding: 0.625rem 0.75rem;
  }

  :global(.port-ready-toast) {
    --toast-offset: -4px;
    position: fixed;
    left: 50%;
    top: calc(58px + env(safe-area-inset-top, 0px));
    z-index: var(--z-fullscreen);
    display: flex;
    max-width: min(680px, calc(100vw - 24px));
    min-width: min(520px, calc(100vw - 24px));
    transform: translateX(-50%);
    align-items: center;
    justify-content: space-between;
    gap: 14px;
    padding: 9px 10px 9px 12px;
  }
  :global(.port-ready-action) {
    display: inline-flex;
    min-height: 28px;
    align-items: center;
    justify-content: center;
    gap: 5px;
    border-radius: 6px;
    border: 1px solid var(--border-subtle);
    background: transparent;
    padding: 0 8px;
    color: var(--text-secondary);
    font-size: 12px;
    font-weight: 500;
    text-decoration: none;
    transition: background var(--motion-fast) var(--ease-out), border-color var(--motion-fast) var(--ease-out), color var(--motion-fast) var(--ease-out);
  }
  :global(.port-ready-action:hover) {
    border-color: var(--border-strong);
    background: var(--bg-hover);
    color: var(--text-primary);
  }
  :global(.port-ready-action.primary) {
    border-color: color-mix(in srgb, var(--brand) 35%, var(--border-subtle));
    background: color-mix(in srgb, var(--brand) 12%, transparent);
    color: var(--brand);
  }
  :global(.port-ready-action.primary:hover) {
    border-color: color-mix(in srgb, var(--brand) 55%, var(--border-subtle));
    background: color-mix(in srgb, var(--brand) 18%, transparent);
  }
  :global(.port-ready-close) {
    display: inline-flex;
    height: 28px;
    width: 28px;
    align-items: center;
    justify-content: center;
    border: 0;
    border-radius: 6px;
    background: transparent;
    color: var(--text-tertiary);
    cursor: pointer;
    transition: background var(--motion-fast) var(--ease-out), color var(--motion-fast) var(--ease-out);
  }
  :global(.port-ready-close:hover) {
    background: var(--bg-hover);
    color: var(--text-secondary);
  }
  @media (max-width: 640px) {
    :global(.port-ready-toast) {
      left: 12px;
      right: 12px;
      top: 52px;
      min-width: 0;
      max-width: none;
      transform: none;
      align-items: stretch;
      flex-direction: column;
      gap: 8px;
    }
  }
  /* File viewer */
  :global(.icon-btn) {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    width: 32px;
    height: 32px;
    border: none;
    border-radius: 6px;
    background: transparent;
    color: var(--text-tertiary);
    text-decoration: none;
    cursor: pointer;
  }
  :global(.icon-btn:hover) { background: var(--bg-hover); color: var(--text-secondary); }
  :global(.action-btn) {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    gap: 6px;
    min-height: 32px;
    padding: 0 10px;
    border-radius: 6px;
    border: 1px solid var(--border-subtle);
    background: var(--bg-hover);
    color: var(--text-secondary);
    font-size: 12px;
    cursor: pointer;
    text-decoration: none;
  }
  :global(.action-btn:disabled) { opacity: 0.5; cursor: not-allowed; }
  :global(.action-btn.primary) {
    background: var(--brand);
    border-color: var(--brand);
    color: var(--brand-contrast-fg);
  }
  :global(.action-btn.primary:hover) { opacity: 0.9; }
  :global(.menu-item) {
    display: flex;
    width: 100%;
    align-items: center;
    gap: 8px;
    padding: 7px 10px;
    border: none;
    background: transparent;
    color: var(--text-secondary);
    font-size: 12px;
    text-align: left;
    cursor: pointer;
  }
  :global(.menu-item:hover:not(:disabled)) {
    background: var(--bg-hover);
    color: var(--text-primary);
  }
  :global(.menu-item:disabled) {
    cursor: default;
    opacity: 0.5;
  }
  :global(.menu-item.danger) {
    color: var(--color-error-soft);
  }
  :global(.menu-item.danger:hover) {
    background: var(--color-error-bg);
    color: var(--color-error-soft);
  }
  :global(.toggle-btn) {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    gap: 5px;
    min-height: 28px;
    padding: 0 8px;
    border-radius: 6px;
    border: 1px solid transparent;
    background: transparent;
    color: var(--text-tertiary);
    font-size: 12px;
    cursor: pointer;
  }
  :global(.toggle-btn:hover) { background: var(--bg-hover); color: var(--text-secondary); }
  :global(.toggle-btn.active) {
    border-color: var(--border-subtle);
    background: var(--bg-hover);
    color: var(--text-primary);
  }
  :global(.segmented-btn) {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    min-height: 24px;
    padding: 0 10px;
    border-radius: 4px;
    border: none;
    background: transparent;
    color: var(--text-tertiary);
    font-size: 11px;
    font-weight: 500;
    cursor: pointer;
    transition:
      background-color var(--motion-fast) var(--ease-out),
      color var(--motion-fast) var(--ease-out),
      box-shadow var(--motion-fast) var(--ease-out);
    white-space: nowrap;
  }
  :global(.segmented-btn:hover) { color: var(--text-secondary); }
  :global(.segmented-btn.active) {
    background: var(--bg-elevated);
    color: var(--text-primary);
    font-weight: 600;
    box-shadow: 0 1px 3px rgba(0,0,0,0.08), 0 1px 1px rgba(0,0,0,0.04);
  }
  :global(.zoom-btn) {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    width: 28px;
    height: 28px;
    border: none;
    border-radius: 5px;
    background: transparent;
    color: var(--text-tertiary);
    cursor: pointer;
    flex-shrink: 0;
  }
  :global(.zoom-btn:hover) { background: var(--bg-hover); color: var(--text-secondary); }
</style>
