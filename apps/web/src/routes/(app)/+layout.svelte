<script lang="ts">
import "../../app.css";
import { onMount } from "svelte";
import { OPEN_ABOUT_EVENT } from "#lib/about.ts";
import { createWorkspaceAccess } from "#lib/access/workspace-access.svelte.ts";
import { scheduleCacheCleanup } from "#lib/cache/cleanup.ts";
import AboutDialog from "#lib/components/AboutDialog.svelte";
import AccessStateView from "#lib/components/AccessStateView.svelte";
import BillingConversionCenter from "#lib/components/BillingConversionCenter.svelte";
import CenteredLoading from "#lib/components/CenteredLoading.svelte";
import CommandPalette from "#lib/components/CommandPalette.svelte";
import ContextMenuHost from "#lib/components/context-menu/ContextMenuHost.svelte";
import DownloadToasts from "#lib/components/DownloadToasts.svelte";
import DragGhostLayer from "#lib/components/DragGhostLayer.svelte";
import FeedbackDialog from "#lib/components/FeedbackDialog.svelte";
import HelpPanel from "#lib/components/HelpPanel.svelte";
import MediaLightbox from "#lib/components/MediaLightbox.svelte";
import MobileSidebarDrawer from "#lib/components/MobileSidebarDrawer.svelte";
import MobileTabBar from "#lib/components/MobileTabBar.svelte";
import { mediaLightbox } from "#lib/components/media-lightbox.ts";
import NotificationAlerts from "#lib/components/notifications/NotificationAlerts.svelte";
import ResizeHandle from "#lib/components/ResizeHandle.svelte";
import Sidebar from "#lib/components/Sidebar.svelte";
import SignInChooser from "#lib/components/SignInChooser.svelte";
import CustomThemeLayers from "#lib/custom-theme/CustomThemeLayers.svelte";
import { createDeferredMount } from "#lib/deferred-mount.svelte.ts";
import { linkDeviceDisplays } from "#lib/device-display.svelte.ts";
import { installHostDownloads } from "#lib/downloads.svelte.ts";
import { pointerDrag } from "#lib/drag/pointer-drag.svelte.ts";
import CheckoutReturnHandler from "#lib/features/billing/CheckoutReturnHandler.svelte";
import SpaceWalletReturn from "#lib/features/billing/SpaceWalletReturn.svelte";
import { startDesktopCommandListener } from "#lib/features/desktop-command/bus.ts";
import GlobalMarkCapture from "#lib/features/preview-mark/ui/GlobalMarkCapture.svelte";
import { buildDisplayWindowRoute } from "#lib/features/space/modules/window-route.ts";
import { attachDrawerSwipe } from "#lib/gestures/drawer-swipe.ts";
import { markHostReady } from "#lib/host-bridge.ts";
import { getLocale } from "#lib/i18n/locale.svelte.ts";
import {
	isComposingKeyboardEvent,
	isEditableShortcutTarget,
	isKeyboardClaimed,
} from "#lib/keyboard.ts";
import { DESKTOP_SHELL_MIN_WIDTH_PX } from "#lib/layout/breakpoints.ts";
import {
	useMediumShell,
	useNarrowShell,
} from "#lib/layout/compact-shell.svelte.ts";
import {
	pauseLayoutTweensOnWindowResize,
	type ResizeStart,
} from "#lib/layout/pointer-resize.ts";
import {
	readShellChrome,
	readSpaceAccessLevel,
} from "#lib/layout/shell-chrome.svelte.ts";
import { startLiveLists } from "#lib/lists/live-lists.ts";
import { resolveAppArea, shouldHideMobileTabBar } from "#lib/mobile-nav.ts";
import { DURATION_PANEL } from "#lib/motion.ts";
import {
	beginMobileSessionViewTransition,
	resolveMobileSessionNavTransition,
} from "#lib/navigation-transition.ts";
import { notificationAlerts } from "#lib/notifications/alerts.svelte.ts";
import { m } from "#lib/paraglide/messages.js";
import { leaveStaleClient, staleClient } from "#lib/stale-client.ts";
import { version } from "$app/env";
import { beforeNavigate, goto, onNavigate } from "$app/navigation";
import { navigating, page, updated } from "$app/state";
import "#lib/theme.svelte.ts";
import { authStore } from "#lib/stores/auth.svelte.ts";
import { initSpacePinRealtime } from "#lib/stores/space-pins.svelte.ts";
import { LEFT_SIDEBAR_RAIL, uiState } from "#lib/stores/ui.svelte.ts";
import { installViewportOffsetGuard } from "#lib/viewport-offset-guard.ts";
import { resolveWorkspaceRouteContext } from "#lib/workspace-route.ts";

const VCONSOLE_DISABLED_STORAGE_KEY = "cohub:vconsole-disabled";

const { children } = $props();
const locale = $derived(getLocale());

// Mobile IM-style push: Chats list ↔ session detail.
onNavigate((navigation) => {
	if (navigation.shallow) return;
	const fromPath = navigation.from?.url.pathname ?? "";
	const toPath = navigation.to?.url.pathname ?? "";
	const kind = resolveMobileSessionNavTransition(fromPath, toPath);
	if (!kind) return;
	return beginMobileSessionViewTransition(kind, navigation);
});

// Leave only after page guards (unsaved work, in-app resources) let it through.
beforeNavigate(({ to, shallow, willUnload }) => {
	if (willUnload || shallow || !to) return;
	if (!updated.current && !staleClient.detected) return;
	const href = to.url.href;
	queueMicrotask(() => {
		if (navigating.to?.url.href === href) leaveStaleClient(version, href);
	});
});

const currentPath = $derived(page.url.pathname);
const isNarrowShell = $derived(useNarrowShell());
const isMediumShell = $derived(useMediumShell());
const sidebarArea = $derived(resolveAppArea(currentPath));
// Per-space layout prefs (sidebar width/collapsed) and the page-wide Space
// theme. Workspace space only — never sessions-inbox draft targets (those use
// newChatSpaceId, not spaceId).
const currentLayoutRoute = $derived(
	resolveWorkspaceRouteContext({
		pathname: currentPath,
		pageData: page.data as { spaceId?: unknown; sessionId?: unknown },
		params: { id: page.params.id },
	}),
);
const currentLayoutSpaceId = $derived(currentLayoutRoute.spaceId);
const readerChrome = $derived(
	readShellChrome(currentLayoutRoute, {
		isAuthenticated: authStore.isAuthenticated,
		userUuid: authStore.userUuid,
	}) === "reader",
);
const themeSpaceId = $derived(
	readerChrome &&
		currentLayoutSpaceId &&
		readSpaceAccessLevel(currentLayoutSpaceId) !== "full"
		? null
		: currentLayoutSpaceId,
);
const showMobileTabBar = $derived(
	isNarrowShell && !readerChrome && !shouldHideMobileTabBar(currentPath),
);
let showHelpPanel = $state(false);
let showAbout = $state(false);
let showFeedback = $state(false);
let authReady = $state(false);
const workspaceAccess = createWorkspaceAccess(() => currentLayoutSpaceId);

let leftDragOffsetPx = $state<number | null>(null);
let vConsole: InstanceType<typeof import("vconsole").default> | null = null;
let vConsoleRequestId = 0;
/**
 * Sidebar content mode lags collapse so the expanded tree can clip away
 * with the width tween instead of hard-swapping to the icon rail first.
 * Expand swaps content immediately so the reveal has real chrome to show.
 */
const effectiveLeftSidebarCollapsed = $derived(
	isMediumShell || uiState.leftSidebarCollapsed,
);
const leftSidebarExpandedMount = createDeferredMount(
	() => !effectiveLeftSidebarCollapsed,
	() => DURATION_PANEL,
);
const leftSidebarContentCollapsed = $derived(!leftSidebarExpandedMount.mounted);
/** True while shell is collapsing and still showing expanded content under clip. */
const leftSidebarCollapsing = $derived(
	effectiveLeftSidebarCollapsed && !leftSidebarContentCollapsed,
);
const leftSidebarShellWidth = $derived(
	effectiveLeftSidebarCollapsed ? LEFT_SIDEBAR_RAIL : uiState.leftSidebarWidth,
);
const leftSidebarInnerWidth = $derived(
	leftSidebarContentCollapsed ? LEFT_SIDEBAR_RAIL : uiState.leftSidebarWidth,
);

function shouldEnableVConsole() {
	if (localStorage.getItem(VCONSOLE_DISABLED_STORAGE_KEY) === "true") {
		return false;
	}

	if (import.meta.env.DEV) return true;

	const hostname = window.location.hostname;
	return (
		hostname === "localhost" ||
		hostname === "127.0.0.1" ||
		hostname.startsWith("dev.") ||
		hostname.startsWith("dev-") ||
		hostname.includes("-dev.")
	);
}

async function enableVConsole() {
	localStorage.removeItem(VCONSOLE_DISABLED_STORAGE_KEY);
	if (vConsole) return;

	const requestId = ++vConsoleRequestId;
	const { default: VConsole } = await import("vconsole");
	const instance = new VConsole({ theme: "dark" });
	if (requestId !== vConsoleRequestId) {
		instance.destroy();
		return;
	}
	vConsole = instance;
}

function disableVConsole() {
	localStorage.setItem(VCONSOLE_DISABLED_STORAGE_KEY, "true");
	vConsoleRequestId += 1;
	vConsole?.destroy();
	vConsole = null;
}

const isLeftDragging = $derived(leftDragOffsetPx !== null);
const isDrawerVisible = $derived(uiState.mobileDrawerOpen || isLeftDragging);

const LEFT_SIDEBAR_PAGE_MIN_WIDTH = 640;

const resizeLeftSidebar: ResizeStart = () => {
	if (window.innerWidth < DESKTOP_SHELL_MIN_WIDTH_PX) return null;
	const startWidth = uiState.leftSidebarWidth;
	const widthFor = (dx: number) =>
		Math.min(startWidth + dx, window.innerWidth - LEFT_SIDEBAR_PAGE_MIN_WIDTH);
	return {
		move: (dx) => uiState.setLeftSidebarWidth(widthFor(dx), false),
		end: () => uiState.setLeftSidebarWidth(uiState.leftSidebarWidth),
	};
};

$effect(() => {
	function openHelpPanel() {
		showHelpPanel = true;
	}
	function openFeedback() {
		showFeedback = true;
	}
	function openAbout() {
		showAbout = true;
	}
	function handleKeydown(e: KeyboardEvent) {
		if (
			e.defaultPrevented ||
			isComposingKeyboardEvent(e) ||
			isKeyboardClaimed(e)
		)
			return;
		if (e.key === "Escape" && showHelpPanel) {
			e.preventDefault();
			showHelpPanel = false;
			return;
		}
		if (e.key === "?" && !e.altKey && !e.metaKey && !e.ctrlKey) {
			if (isEditableShortcutTarget(e.target)) return;
			e.preventDefault();
			showHelpPanel = true;
			return;
		}
		if (e.ctrlKey && e.altKey && !e.metaKey && !e.shiftKey) {
			if (e.key === "ArrowLeft") {
				e.preventDefault();
				if (isMediumShell) {
					uiState.mobileDrawerOpen = !uiState.mobileDrawerOpen;
				} else {
					uiState.toggleLeftSidebarCollapsed();
				}
				return;
			}
			if (e.key === "ArrowRight") {
				e.preventDefault();
				uiState.toggleRightSidebarCollapsed();
				return;
			}
		}
	}
	window.addEventListener("cohub:open-help-panel", openHelpPanel);
	window.addEventListener("cohub:open-feedback", openFeedback);
	window.addEventListener(OPEN_ABOUT_EVENT, openAbout);
	window.addEventListener("keydown", handleKeydown, { capture: true });
	return () => {
		window.removeEventListener("cohub:open-help-panel", openHelpPanel);
		window.removeEventListener("cohub:open-feedback", openFeedback);
		window.removeEventListener(OPEN_ABOUT_EVENT, openAbout);
		window.removeEventListener("keydown", handleKeydown, { capture: true });
	};
});

// Close drawer on Escape
$effect(() => {
	function handleKeydown(e: KeyboardEvent) {
		if (e.key === "Escape") {
			if (uiState.mobileDrawerOpen) uiState.mobileDrawerOpen = false;
			if (uiState.mobileRightDrawerOpen) uiState.mobileRightDrawerOpen = false;
		}
	}
	window.addEventListener("keydown", handleKeydown);
	return () => window.removeEventListener("keydown", handleKeydown);
});

let drawerSwipe: ReturnType<typeof attachDrawerSwipe> | null = null;

$effect(() => {
	const swipe = attachDrawerSwipe(document, {
		viewportWidth: () => window.innerWidth,
		paused: () => pointerDrag.active || mediaLightbox.open,
		hasDrawer: (side) =>
			side === "left" ? !readerChrome : uiState.mobileRightDrawerAvailable,
		isOpen: (side) =>
			side === "left"
				? uiState.mobileDrawerOpen
				: uiState.mobileRightDrawerOpen,
		setOpen: (side, open) => {
			if (side === "left") uiState.mobileDrawerOpen = open;
			else uiState.mobileRightDrawerOpen = open;
		},
		onDrag: (drag) => {
			leftDragOffsetPx = drag?.side === "left" ? drag.offsetPx : null;
			uiState.rightIsDragging = drag?.side === "right";
			if (drag?.side === "right") uiState.rightDragOffsetPx = drag.offsetPx;
		},
	});
	drawerSwipe = swipe;
	return () => {
		swipe.detach();
		drawerSwipe = null;
	};
});

$effect(() => {
	if (pointerDrag.active) drawerSwipe?.cancel();
});

$effect(() => {
	uiState.loadLayoutPrefs(currentLayoutSpaceId);
});

// Lock body scroll when drawer is open
$effect(() => {
	if (
		uiState.mobileDrawerOpen ||
		uiState.mobileRightDrawerOpen ||
		isLeftDragging ||
		uiState.rightIsDragging
	) {
		document.body.classList.add("drawer-open");
	} else {
		document.body.classList.remove("drawer-open");
	}
});

onMount(() => {
	window.cohubDisableVConsole = disableVConsole;
	window.cohubEnableVConsole = enableVConsole;

	if (shouldEnableVConsole()) {
		void enableVConsole();
	}

	let stopDesktopCommands: (() => void) | null = null;
	let stopNotifications: (() => void) | null = null;
	let stopLiveLists: (() => void) | null = null;
	const stopViewportOffsetGuard = installViewportOffsetGuard();
	const stopLayoutTweenPause = pauseLayoutTweensOnWindowResize();

	const stopHostDownloads = installHostDownloads();

	void authStore.ensureLoaded().finally(() => {
		authReady = true;
		markHostReady();
		scheduleCacheCleanup();
		if (authStore.isAuthenticated) {
			stopNotifications = notificationAlerts.start();
			// Listen in the shell, not a page, so delivery never depends on route.
			stopDesktopCommands = startDesktopCommandListener();
			stopLiveLists = startLiveLists();
			linkDeviceDisplays(({ spaceId, display }) => {
				void goto(
					buildDisplayWindowRoute(spaceId, display, new URL(location.href)),
				);
			});
		}
		initSpacePinRealtime();
	});

	// Register PWA Service Worker (conservative update: closes all tabs to activate)
	if ("serviceWorker" in navigator) {
		const register = () => void navigator.serviceWorker.register("/sw.js");
		if (document.readyState === "complete") register();
		else window.addEventListener("load", register, { once: true });
	}

	return () => {
		delete window.cohubDisableVConsole;
		delete window.cohubEnableVConsole;
		stopDesktopCommands?.();
		stopLiveLists?.();
		stopHostDownloads();
		stopViewportOffsetGuard();
		stopNotifications?.();
		vConsoleRequestId += 1;
		vConsole?.destroy();
		vConsole = null;
		stopLayoutTweenPause();
	};
});

// Mobile session action sheet was intentionally removed; current item actions live
// on hover for desktop sidebars and in the session/file headers for mobile.
</script>

<svelte:head>
	<link rel="icon" href="/favicon.svg" type="image/svg+xml" />
	<link rel="apple-touch-icon" href="/pwa/icon-192x192.png" />
</svelte:head>

{#if !authReady || workspaceAccess.state.kind === "loading"}
  <main class="app-shell safe-area-top h-full text-text-primary">
    <CenteredLoading label={m.shell_loading({}, { locale })} size="page" />
  </main>
{:else if workspaceAccess.state.kind !== "full"}
  <main class="app-shell safe-area-top flex h-full overflow-auto text-text-primary" aria-live="polite">
    <AccessStateView state={workspaceAccess.state} retry={workspaceAccess.retry} />
  </main>
{:else}
  <CustomThemeLayers spaceId={themeSpaceId} />
  <div
    class="app-shell safe-area-top h-full min-h-0 overflow-hidden flex flex-col min-[680px]:flex-row text-text-primary font-sans text-[13px] leading-[1.6] {showMobileTabBar ? 'max-[679px]:[--safe-area-bottom:0px]' : ''}"
    style:--shell-rail-width={`${isNarrowShell || readerChrome ? 0 : leftSidebarShellWidth}px`}
  >
    {#if !readerChrome}
    <!-- Desktop & medium foldable sidebar — icon rail at 680–959px, full sidebar at >= 960px -->
    <!-- z-30 keeps collapsed rail flyouts above main workspace stacking contexts.
         Width-only panel-shell: the icon rail stays interactive (no --collapsed). -->
    <div
      class="panel-shell hidden min-[680px]:flex relative z-30 {leftSidebarContentCollapsed ? 'panel-shell--overflow-visible' : ''} {leftSidebarCollapsing ? 'panel-shell--inert' : ''}"
      style={`width: ${leftSidebarShellWidth}px`}
      inert={leftSidebarCollapsing ? true : undefined}
    >
      <div
        class="panel-shell-inner relative {leftSidebarContentCollapsed ? 'overflow-visible' : 'overflow-hidden'} {!leftSidebarContentCollapsed ? 'border-r border-[color:var(--sidebar-border)]' : ''}"
        style={`width: ${leftSidebarInnerWidth}px`}
      >
        <Sidebar area={sidebarArea} collapsed={leftSidebarContentCollapsed} />
      </div>
    </div>
    {#if !effectiveLeftSidebarCollapsed}
      <ResizeHandle label={m.nav_resize_sidebar({}, { locale })} resize={resizeLeftSidebar} />
    {/if}
    {/if}

    <!-- Main content area — named VT surface only while session nav is active -->
    <main class="flex-1 min-h-0 flex flex-col min-w-0 overflow-hidden mobile-drawer-gesture-surface mobile-session-vt-surface">

      <!-- Page content -->
      <div class="flex-1 min-h-0 flex flex-col min-w-0 overflow-hidden">
        {@render children?.()}
      </div>
    </main>

    {#if showMobileTabBar}
      <MobileTabBar />
    {/if}
  </div>

  <!-- Mobile left drawer — outside flex container to avoid stacking context issues -->
  {#if !readerChrome}
    <MobileSidebarDrawer
      dragOffsetPx={leftDragOffsetPx ?? 0}
      isDragging={isLeftDragging}
      {isDrawerVisible}
    />
  {/if}

  <!-- Global media lightbox -->
  <MediaLightbox />
  <CommandPalette />
  <DragGhostLayer />
  <ContextMenuHost />
  <HelpPanel open={showHelpPanel} onClose={() => { showHelpPanel = false; }} />
  <AboutDialog open={showAbout} onClose={() => { showAbout = false; }} />
  <FeedbackDialog open={showFeedback} onClose={() => { showFeedback = false; }} />
  <BillingConversionCenter />
  <CheckoutReturnHandler />
  <SpaceWalletReturn />
  <NotificationAlerts />
  <DownloadToasts />
  <SignInChooser />
  <GlobalMarkCapture />

{/if}
