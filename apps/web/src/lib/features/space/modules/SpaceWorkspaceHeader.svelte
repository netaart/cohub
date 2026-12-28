<script lang="ts">
import type {
	SessionRecord,
	SpacePresenceUser,
	SpacePublicProfile,
	SpaceRecord,
} from "@neta-art/cohub";
import {
	Archive,
	ArchiveRestore,
	Check,
	ChevronDown,
	Gauge,
	Globe,
	ListTree,
	Loader2,
	Menu,
	MoreHorizontal,
	PanelRightClose,
	PanelRightOpen,
	Pin,
	PinOff,
	Share2,
	TextCursorInput,
	X,
} from "lucide-svelte";
import type { SessionCapabilities } from "#lib/access/session-capabilities.ts";
import { floatNear } from "#lib/actions/portal.ts";
import { appHomeHref } from "#lib/app-entry.ts";
import { redirectToSignIn } from "#lib/auth-redirect.ts";
import ColumnHeader from "#lib/components/ColumnHeader.svelte";
import SessionHookSettings from "#lib/components/SessionHookSettings.svelte";
import SessionStatsDetails from "#lib/components/SessionStatsDetails.svelte";
import SpaceAvatar from "#lib/components/SpaceAvatar.svelte";
import StatsPopover from "#lib/components/StatsPopover.svelte";
import { getSessionTitle } from "#lib/features/session-chat/index.ts";
import { spaceSummaryOf } from "#lib/features/sessions/chats-inbox.svelte.ts";
import { sessionPins } from "#lib/features/sessions/session-pins.svelte.ts";
import { getLocale } from "#lib/i18n/locale.svelte.ts";
import { isComposingKeyboardEvent } from "#lib/keyboard.ts";
import { m } from "#lib/paraglide/messages.js";
import { buildSpaceRootRoute } from "#lib/space-routes.ts";
import { uiState } from "#lib/stores/ui.svelte.ts";
import { syncStatus } from "#lib/sync/sync-status.svelte.ts";
import SpacePresenceStack from "./SpacePresenceStack.svelte";
import SpaceRuntimeStatus from "./SpaceRuntimeStatus.svelte";

type HeaderRouteView =
	| "space"
	| "session"
	| "checkpoint"
	| "checkpoint-new"
	| "cronjob"
	| "cronjob-new"
	| "app"
	| "task";

type RouteDetailHeader = {
	view: "checkpoint" | "cronjob" | "app" | "task";
	id: string;
	title: string;
};

export type SpaceWorkspaceHeaderContext = {
	routeView: HeaderRouteView;
	spaceId: string;
	space: SpaceRecord | null;
	activeSession: SessionRecord | undefined;
	activeSessionArchived: boolean;
	activeSessionRunning: boolean;
	sessionArchiveFailed: boolean;
	activeSessionLoaded: boolean;
	activeSessionLoading: boolean;
	isNewSessionRoute: boolean;
	onlineUsers: SpacePresenceUser[];
	activeRouteDetailHeader: RouteDetailHeader | null;
	activeSessionId: string | null;
	canManageSessionAccess: boolean;
	isActiveSessionPublic: boolean;
	spaceHasMinimalAccess: boolean;
	readerView: boolean;
	signedIn: boolean;
	workspaceDataAllowed: boolean;
	capabilities: SessionCapabilities;
	rightSidebarAvailable: boolean;
	rightSidebarCollapsed: boolean;
	/** Chats inbox only; a null `href` picks another Space for a draft. */
	spaceIdentity: SpaceIdentity | null;
};

export type SpaceIdentity = {
	name: string;
	profile: SpacePublicProfile | null;
	href: string | null;
};

export type SessionRenameState = {
	failed: boolean;
	renaming: boolean;
	value: string;
	saving: boolean;
};

export type ResourceActionState = {
	open: boolean;
	available: boolean;
};

export type SpaceWorkspaceHeaderActions = {
	openShareModal: (sessionId: string) => void;
	startSessionRename: () => void;
	cancelSessionRename: () => void;
	submitSessionRename: () => void | Promise<void>;
	setSessionRenameValue: (value: string) => void;
	toggleResourceActionMenu: () => void;
	closeResourceActionMenu: () => void;
	labelHeaderResource: (anchorEl?: HTMLElement | null) => void | Promise<void>;
	insertHeaderReference: () => void;
	toggleSessionArchive: () => void | Promise<void>;
	toggleRightSidebar: () => void | Promise<void>;
	openDisplay: (displayId: string) => void;
	pickSpace?: () => void;
};

type Props = {
	context: SpaceWorkspaceHeaderContext;
	sessionRename: SessionRenameState;
	resourceActions: ResourceActionState;
	actions: SpaceWorkspaceHeaderActions;
};

let { context, sessionRename, resourceActions, actions }: Props = $props();

const locale = $derived(getLocale());
let sessionRenameInputEl: HTMLInputElement | null = $state(null);
let resourceActionsRootEl: HTMLElement | null = $state(null);
let statsOpen = $state(false);
const statsSessionId = $derived(context.activeSessionId);
$effect(() => {
	statsSessionId;
	statsOpen = false;
});
let sessionRenameFocused = $state(false);

const spaceTitle = $derived(
	context.space?.name ||
		context.space?.title ||
		context.spaceIdentity?.name ||
		context.spaceId,
);
const showSessionTitle = $derived(
	context.routeView === "session" &&
		(context.activeSession || context.isNewSessionRoute),
);
const routeHeaderTitle = $derived.by(() => {
	if (context.routeView === "checkpoint" && context.activeRouteDetailHeader) {
		return context.activeRouteDetailHeader.title.slice(0, 36) || "Checkpoint";
	}
	if (context.routeView === "checkpoint-new") return "New save";
	if (context.routeView === "cronjob" && context.activeRouteDetailHeader) {
		return context.activeRouteDetailHeader.title;
	}
	if (context.routeView === "cronjob-new") return "New cronjob";
	if (context.routeView === "app" && context.activeRouteDetailHeader) {
		return context.activeRouteDetailHeader.title;
	}
	if (context.routeView === "task" && context.activeRouteDetailHeader) {
		return context.activeRouteDetailHeader.title;
	}
	return null;
});

$effect(() => {
	if (!sessionRename.renaming) {
		sessionRenameFocused = false;
		return;
	}
	if (sessionRenameFocused || !sessionRenameInputEl) return;
	sessionRenameFocused = true;
	sessionRenameInputEl.focus();
	sessionRenameInputEl.select();
});

function runAction(action: (() => void | Promise<void>) | undefined) {
	if (!action) return;
	Promise.resolve(action()).catch((error) => {
		console.error("Workspace header action failed", error);
	});
}

function handleSessionRenameKeydown(event: KeyboardEvent) {
	if (
		event.key === "Enter" &&
		!sessionRename.saving &&
		!isComposingKeyboardEvent(event)
	) {
		event.preventDefault();
		void actions.submitSessionRename();
	}
	if (event.key === "Escape" && !sessionRename.saving) {
		event.preventDefault();
		actions.cancelSessionRename();
	}
}
</script>

{#snippet SpaceCrumb(identity: SpaceIdentity)}
	{#if identity.href}
		<a href={identity.href} class="space-crumb" title={m.chat_open_in_space({}, { locale })}>
			<SpaceAvatar name={identity.name} profile={identity.profile} seed={context.spaceId} size="xs" />
			<span class="truncate">{identity.name}</span>
		</a>
	{:else}
		<button type="button" class="space-crumb" title={m.chat_change_space({}, { locale })} onclick={actions.pickSpace}>
			<SpaceAvatar name={identity.name} profile={identity.profile} seed={context.spaceId} size="xs" />
			<span class="truncate">{identity.name}</span>
			<ChevronDown class="h-3 w-3 shrink-0 opacity-70" />
		</button>
	{/if}
	<span class="shrink-0 text-text-placeholder" aria-hidden="true">/</span>
{/snippet}

{#snippet HeaderActions()}
	{#if context.workspaceDataAllowed}
		<SpaceRuntimeStatus
			spaceId={context.spaceId}
			canManage={context.space?.access?.permissions.includes("sandbox.manage") === true}
			canView={context.space?.access?.permissions.includes("sandbox.view") === true}
			canControl={context.space?.access?.permissions.includes("command.execute") === true}
			people={context.onlineUsers}
			onOpenDisplay={actions.openDisplay}
		/>
	{/if}
	{#if context.activeSessionId && context.canManageSessionAccess}
		<button
			type="button"
			class="header-action {context.isActiveSessionPublic ? 'is-shared' : ''}"
			onclick={() => actions.openShareModal(context.activeSessionId!)}
			title={context.isActiveSessionPublic ? "Session is public" : "Share session"}
		>
			{#if context.isActiveSessionPublic}
				<Globe />
				<span class="hidden text-[13px] font-medium lg:inline">Shared</span>
			{:else}
				<Share2 />
				<span class="hidden text-[13px] font-medium lg:inline">Share</span>
			{/if}
		</button>
	{/if}

	{#if resourceActions.available}
		<div class="relative" data-resource-actions>
			<button
				type="button"
				class="header-action"
				onclick={(event) => {
					event.stopPropagation();
					resourceActionsRootEl = event.currentTarget;
					actions.toggleResourceActionMenu();
				}}
				title={m.space_header_more_actions({}, { locale })}
				aria-haspopup="menu"
				aria-expanded={resourceActions.open}
			>
				<MoreHorizontal />
			</button>
			{#if resourceActions.open && resourceActionsRootEl}
				<div
					class="menu-surface w-44 overflow-hidden py-1"
					role="menu"
					data-resource-actions
					use:floatNear={{
						getAnchor: () => resourceActionsRootEl,
						placement: "bottom-end",
						gap: 4,
						width: 176,
						zIndex: 120,
					}}
				>
					{#if context.capabilities.label}
						<button
							type="button"
							class="menu-item"
							onclick={() => {
								void actions.labelHeaderResource(resourceActionsRootEl);
								actions.closeResourceActionMenu();
							}}
							role="menuitem"
						>
							<ListTree class="h-3.5 w-3.5" />
							<span>{m.inline_label_as({}, { locale })}</span>
						</button>
					{/if}
					{#if context.routeView === "session" && context.activeSession}
						<button type="button" class="menu-item" role="menuitem" onclick={() => { actions.closeResourceActionMenu(); statsOpen = true; }}>
							<Gauge class="h-3.5 w-3.5" />
							<span>{m.stats_menu({}, { locale })}</span>
						</button>
					{/if}
					{#if context.capabilities.prompt}
						<button type="button" class="menu-item" onclick={actions.insertHeaderReference} role="menuitem">
							<TextCursorInput class="h-3.5 w-3.5" />
							<span>{m.space_header_insert_reference({}, { locale })}</span>
						</button>
					{/if}
					{#if context.routeView === "session" && context.activeSession}
						{@const session = context.activeSession}
						{@const pinned = sessionPins.isPinned(session.id)}
						{@const archived = context.activeSessionArchived}
						<button
							type="button"
							class="menu-item"
							role="menuitem"
							onclick={() => {
								actions.closeResourceActionMenu();
								const space = context.space?.id === session.spaceId ? spaceSummaryOf(context.space) : null;
								void sessionPins.setPinned({ ...session, space }, !pinned);
							}}
						>
							{#if pinned}<PinOff class="h-3.5 w-3.5" />{:else}<Pin class="h-3.5 w-3.5" />{/if}
							<span class="truncate">{pinned ? m.session_unpin({}, { locale }) : m.session_pin({}, { locale })}</span>
						</button>
						{#if context.capabilities.edit}
							<button
								type="button"
								class="menu-item"
								role="menuitem"
								disabled={!archived && context.activeSessionRunning}
								title={!archived && context.activeSessionRunning ? m.session_archive_running({}, { locale }) : undefined}
								onclick={() => {
									actions.closeResourceActionMenu();
									runAction(actions.toggleSessionArchive);
								}}
							>
								{#if archived}<ArchiveRestore class="h-3.5 w-3.5" />{:else}<Archive class="h-3.5 w-3.5" />{/if}
								<span class="truncate">{archived ? m.session_unarchive({}, { locale }) : m.session_archive({}, { locale })}</span>
							</button>
						{/if}
					{/if}
				</div>
			{/if}
		</div>
	{/if}

	{#if context.activeSession && statsOpen}
		<StatsPopover title={m.stats_session({}, { locale })} bind:open={statsOpen} anchor={resourceActionsRootEl}>
			{#key context.activeSession.id}
				<SessionStatsDetails session={context.activeSession} />
				{#if context.signedIn}<SessionHookSettings session={context.activeSession} />{/if}
			{/key}
		</StatsPopover>
	{/if}

	{#if context.rightSidebarAvailable}
		<button
			type="button"
			class="header-action"
			onclick={() => runAction(actions.toggleRightSidebar)}
			title={`${context.rightSidebarCollapsed ? m.side_panel_show({}, { locale }) : m.side_panel_hide({}, { locale })} (Ctrl+Alt+→ / ⌃⌥→)`}
			aria-label={context.rightSidebarCollapsed ? m.side_panel_show({}, { locale }) : m.side_panel_hide({}, { locale })}
		>
			{#if context.rightSidebarCollapsed}
				<PanelRightOpen />
			{:else}
				<PanelRightClose />
			{/if}
		</button>
	{/if}
{/snippet}

<ColumnHeader inset="list">
		{#snippet left()}
			<div class="flex min-w-0 items-center gap-1.5 overflow-hidden">
				{#if context.readerView}
					<a href={appHomeHref()} class="reader-mark" aria-label={m.sidebar_cohub_home({}, { locale })} title={m.sidebar_home({}, { locale })}>C</a>
				{:else}
					<button
						type="button"
						class="header-action min-[680px]:hidden"
						onclick={() => (uiState.mobileDrawerOpen = !uiState.mobileDrawerOpen)}
						aria-label={m.space_header_toggle_nav({}, { locale })}
					>
						<Menu />
					</button>
				{/if}
				{#if showSessionTitle}
					{#if context.spaceIdentity}
						{@render SpaceCrumb(context.spaceIdentity)}
					{:else if context.readerView}
						<svelte:element
							this={context.spaceHasMinimalAccess ? "span" : "a"}
							href={context.spaceHasMinimalAccess ? undefined : buildSpaceRootRoute(context.spaceId)}
							class="space-crumb"
							title={spaceTitle}
						>
							<SpaceAvatar name={spaceTitle} profile={context.space?.publicProfile} seed={context.spaceId} size="xs" />
							<span class="truncate max-sm:hidden">{spaceTitle}</span>
						</svelte:element>
						<span class="shrink-0 text-text-placeholder" aria-hidden="true">/</span>
					{:else}
						<a
							href={buildSpaceRootRoute(context.spaceId)}
							class="inline-flex shrink-0 items-center text-text-primary transition-colors hover:text-text-secondary lg:hidden"
							title={spaceTitle}
							aria-label={m.space_header_open_space({}, { locale })}
						>
							<SpaceAvatar name={spaceTitle} profile={context.space?.publicProfile} seed={context.spaceId} size="xs" />
						</a>
					{/if}
					<div class="flex min-w-0 flex-1 items-center gap-1.5 overflow-hidden">
						{#if sessionRename.renaming && context.activeSession}
							<input
								bind:this={sessionRenameInputEl}
								value={sessionRename.value}
								type="text"
								class="max-w-[40vw] min-w-0 flex-1 rounded bg-bg-hover-strong px-1 py-0.5 text-[13px] leading-tight text-text-primary outline-none"
								placeholder={m.space_header_session_name_ph({}, { locale })}
								maxlength={80}
								aria-invalid={sessionRename.failed}
								disabled={sessionRename.saving}
								oninput={(event) => {
									actions.setSessionRenameValue(event.currentTarget.value);
								}}
								onkeydown={handleSessionRenameKeydown}
							/>
							<button type="button" class="shrink-0 rounded p-0.5 text-status-running transition-colors hover:bg-bg-hover" disabled={sessionRename.saving} onclick={() => void actions.submitSessionRename()} title={m.common_save({}, { locale })}>
								<Check class="h-3.5 w-3.5" />
							</button>
							<button type="button" class="shrink-0 rounded p-0.5 text-text-tertiary transition-colors hover:bg-bg-hover hover:text-text-primary" disabled={sessionRename.saving} onclick={actions.cancelSessionRename} title={m.common_cancel({}, { locale })}>
								<X class="h-3.5 w-3.5" />
							</button>
						{:else if context.activeSession && !context.capabilities.edit}
							<span class="min-w-0 flex-1 truncate text-[13px] text-text-secondary">{getSessionTitle(context.activeSession)}</span>
						{:else}
							<button
								type="button"
								class="min-w-0 flex-1 truncate text-[13px] text-text-secondary transition-colors hover:text-text-primary"
								onclick={context.activeSession ? actions.startSessionRename : undefined}
								title={context.activeSession ? "Click to rename" : m.chat_new_chat({}, { locale })}
							>
								{context.activeSession ? getSessionTitle(context.activeSession) : m.chat_new_chat({}, { locale })}
							</button>
							{#if context.activeSessionLoading && context.activeSessionLoaded}
								<Loader2 class="h-3.5 w-3.5 shrink-0 animate-spin text-text-placeholder" aria-label="Syncing" />
							{/if}
							{#if syncStatus.phase === "connecting"}
								<span class="inline-flex shrink-0 items-center text-[12px] text-warning">{m.sync_connecting({}, { locale })}</span>
							{/if}
						{/if}
					</div>
				{:else if routeHeaderTitle}
					<a href={buildSpaceRootRoute(context.spaceId)} class="inline-flex shrink-0 items-center text-text-primary transition-colors hover:text-text-secondary lg:hidden" title={spaceTitle} aria-label={m.space_header_open_space({}, { locale })}>
						<SpaceAvatar name={spaceTitle} profile={context.space?.publicProfile} seed={context.spaceId} size="xs" />
					</a>
					<span class="min-w-0 truncate text-[13px] text-text-secondary">{routeHeaderTitle}</span>
				{:else}
					<a href={buildSpaceRootRoute(context.spaceId)} class="inline-flex min-w-0 items-center gap-1.5 truncate text-left text-[13px] text-text-primary transition-colors hover:text-text-secondary">
						<SpaceAvatar name={spaceTitle} profile={context.space?.publicProfile} seed={context.spaceId} size="xs" />
						{spaceTitle}
					</a>
				{/if}
			</div>
		{/snippet}

		{#snippet right()}
			<SpacePresenceStack users={context.onlineUsers} spaceId={context.spaceId} />
			{@render HeaderActions()}
			{#if context.readerView && !context.signedIn}
				<button type="button" class="reader-sign-in" onclick={() => void redirectToSignIn()}>
					{m.access_sign_in({}, { locale })}
				</button>
			{/if}
		{/snippet}
	</ColumnHeader>
	{#if sessionRename.renaming && sessionRename.failed}
		<div class="border-b border-border-subtle px-3 py-1.5 text-[12px] text-error-soft" role="alert">
			{m.session_rename_failed({}, { locale })}
		</div>
	{:else if context.sessionArchiveFailed}
		<div class="border-b border-border-subtle px-3 py-1.5 text-[12px] text-error-soft" role="alert">
			{m.session_archive_failed({}, { locale })}
		</div>
	{:else if sessionPins.failed && context.routeView === "session"}
		<div class="border-b border-border-subtle px-3 py-1.5 text-[12px] text-error-soft" role="alert">
			{m.session_pin_failed({}, { locale })}
		</div>
	{/if}

<style>
	.space-crumb {
		display: inline-flex;
		min-width: 0;
		max-width: 16rem;
		flex-shrink: 0;
		align-items: center;
		gap: 6px;
		margin-inline: -4px;
		padding: 2px 4px;
		border-radius: 5px;
		font-size: 13px;
		color: var(--text-primary);
		transition: background-color 100ms;
	}

	a.space-crumb:hover,
	button.space-crumb:hover {
		background: var(--bg-hover);
	}

	.reader-mark {
		display: inline-flex;
		width: 24px;
		height: 24px;
		flex-shrink: 0;
		align-items: center;
		justify-content: center;
		border-radius: 6px;
		background: var(--color-brand);
		color: var(--color-brand-contrast-fg);
		font-size: 11px;
		font-weight: 700;
		transition: background-color 100ms;
	}

	.reader-mark:hover {
		background: var(--color-brand-hover);
	}

	.reader-sign-in {
		flex-shrink: 0;
		border-radius: 6px;
		padding: 4px 10px;
		font-size: 12px;
		font-weight: 500;
		background: var(--color-brand);
		color: var(--color-brand-contrast-fg);
		transition: background-color 100ms;
	}

	.reader-sign-in:hover {
		background: var(--color-brand-hover);
	}

	.header-action.is-shared {
		color: var(--color-success-soft);
	}

	.header-action.is-shared:hover {
		background: var(--color-success-bg);
		color: var(--color-success);
	}
</style>
