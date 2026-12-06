<script lang="ts">
import type { SessionRecord } from "@neta-art/cohub";
import {
	Archive,
	ArchiveRestore,
	Check,
	Link2Off,
	Pencil,
	TextCursorInput,
	X,
} from "lucide-svelte";
import { flushSync, type Snippet } from "svelte";
import { clock, minuteClock } from "#lib/clock.svelte.ts";
import ListRow from "#lib/components/list-page/ListRow.svelte";
import ListRowText from "#lib/components/list-page/ListRowText.svelte";
import type { ListRowDensity } from "#lib/components/list-page/list-row.ts";
import StatusGlyph, {
	type StatusGlyphMotion,
	type StatusGlyphShape,
	type StatusGlyphTone,
} from "#lib/components/StatusGlyph.svelte";
import SidebarActionButton from "#lib/components/sidebar/SidebarActionButton.svelte";
import UserAvatar from "#lib/components/UserAvatar.svelte";
import type { ContextMenuContent } from "#lib/context-menu/context-menu.svelte.ts";
import {
	linkEntries,
	MENU_SEPARATOR,
	removeLabelEntry,
} from "#lib/context-menu/menu.ts";
import { contextMenuTrigger } from "#lib/context-menu/trigger.ts";
import type { SessionRename } from "#lib/features/sessions/session-rename.svelte.ts";
import { formatElapsedMs } from "#lib/format-duration.ts";
import { getLocale } from "#lib/i18n/locale.svelte.ts";
import { isComposingKeyboardEvent } from "#lib/keyboard.ts";
import { m } from "#lib/paraglide/messages.js";
import {
	getSessionRowStatus,
	getSessionStoppedLabel,
	type SessionRowStatusKind,
} from "#lib/session-activity.ts";
import type { SessionRowTree } from "#lib/session-fork-tree.ts";
import {
	getSessionPreview,
	getSessionPreviewText,
} from "#lib/session-preview.ts";
import { getSessionActivityAt } from "#lib/session-sort.ts";
import { authStore } from "#lib/stores/auth.svelte.ts";
import { sessionAttributionName } from "#lib/stores/chats-filter.ts";
import { unreadTracker } from "#lib/stores/session-state.svelte.ts";
import { formatCompactAbsoluteTime } from "#lib/time-format.ts";

const {
	session,
	title,
	href,
	density,
	active = false,
	isMobile = false,
	showSourceBadge = false,
	avatar,
	tree,
	tooltip,
	draggable = false,
	showInsert = true,
	rename,
	removeLabelTitle,
	removeLabelDisabled = false,
	onNavigate,
	onInsert,
	onArchive,
	onRemoveLabel,
	onDragStart,
	onDragEnd,
}: {
	session: SessionRecord;
	title: string;
	href: string;
	density: ListRowDensity;
	active?: boolean;
	isMobile?: boolean;
	showSourceBadge?: boolean;
	avatar?: Snippet;
	tree?: SessionRowTree | null;
	tooltip?: string;
	draggable?: boolean;
	showInsert?: boolean;
	rename?: SessionRename;
	removeLabelTitle?: string;
	removeLabelDisabled?: boolean;
	onNavigate: (event: MouseEvent, session: SessionRecord) => void;
	onInsert?: (path: string) => void;
	onArchive?: (session: SessionRecord) => void;
	onRemoveLabel?: () => void;
	onDragStart?: (
		event: DragEvent,
		session: SessionRecord,
		title: string,
	) => void;
	onDragEnd?: () => void;
} = $props();

type Participant = {
	key: string;
	name: string;
	avatarUrl: string | null;
};

type Glyph = {
	shape: StatusGlyphShape;
	tone: StatusGlyphTone;
	motion?: StatusGlyphMotion;
	soft?: boolean;
};

const GLYPHS: Record<
	Exclude<SessionRowStatusKind, "idle" | "unread">,
	Glyph
> = {
	approval: { shape: "dot", tone: "warning", motion: "slow" },
	running: { shape: "dots", tone: "activity", motion: "active" },
	queued: { shape: "dots", tone: "muted", soft: true },
	stopping: { shape: "dots", tone: "muted", motion: "slow" },
	failed: { shape: "ring", tone: "error" },
	lost: { shape: "ring", tone: "warning", soft: true },
};

const locale = $derived(getLocale());
let rowElement = $state<HTMLElement | null>(null);
let renameInput = $state<HTMLInputElement | null>(null);
const rowId = $props.id();
const renameErrorId = `${rowId}-rename-error`;
const renaming = $derived(rename?.id === session.id && rename.owner === rowId);
const renameSaving = $derived(renaming && Boolean(rename?.saving));
const renameError = $derived(renaming ? (rename?.error ?? "") : "");

const dense = $derived(density === "dense");
const isUnread = $derived(
	unreadTracker.isUnread(session, session.lastMessageId),
);
const status = $derived(
	getSessionRowStatus(
		session,
		isUnread,
		locale,
		session.pendingApproval ? minuteClock.now : undefined,
	),
);
const glyph = $derived(
	status.kind === "idle" || status.kind === "unread"
		? null
		: GLYPHS[status.kind],
);
const startedAtMs = $derived(
	status.startedAt ? Date.parse(status.startedAt) : Number.NaN,
);
const statusText = $derived(
	Number.isFinite(startedAtMs)
		? m.session_activity_running_for(
				{ duration: formatElapsedMs(clock.now - startedAtMs, locale) },
				{ locale },
			)
		: status.label,
);
const time = $derived(formatCompactAbsoluteTime(getSessionActivityAt(session)));
const attribution = $derived(sessionAttributionName(session, locale));
const participants = $derived(
	visibleParticipants(sessionParticipants(session), authStore.userUuid),
);
const participantLabel = $derived(
	participants.length > 3
		? `${participants
				.slice(0, 3)
				.map((participant) => participant.name)
				.join(", ")} +${participants.length - 3}`
		: participants.map((participant) => participant.name).join(", "),
);
const hasMessages = $derived(
	Boolean(session.latestMessageText || session.lastMessageAt),
);
const preview = $derived(
	dense
		? null
		: attribution
			? getSessionPreview(session, title)
			: getSessionPreviewText(session),
);
const detail = $derived(status.errorMessage ?? preview);
const unread = $derived(status.kind === "unread");
const stoppedLabel = $derived(
	dense ? null : getSessionStoppedLabel(session, locale),
);
const showSourceLine = $derived(
	!dense && !stoppedLabel && !preview && hasMessages && Boolean(attribution),
);
const sourceBadge = $derived(
	showSourceBadge && !showSourceLine ? (attribution ?? "") : "",
);

const isFork = $derived(Boolean(tree && tree.depth > 0));
const guide = $derived(
	tree && (isFork || tree.hasChildren) ? (avatar ? "column" : "indent") : null,
);
const treeStyle = $derived(
	guide
		? `--tree-depth: ${tree?.depth}${guide === "indent" ? `; --tree-step: ${isMobile ? 10 : 12}px` : ""}`
		: undefined,
);

function railX(level: number) {
	return level === 1
		? "var(--tree-root-x)"
		: `calc(var(--tree-origin) + ${level - 1} * var(--tree-step))`;
}

const archived = $derived(Boolean(session.archivedAt));
const canToggleArchive = $derived(
	Boolean(onArchive) && (archived || !session.activeTurn),
);
const actionCount = $derived(
	isMobile
		? 0
		: (showInsert && onInsert ? 1 : 0) +
				(rename ? 1 : 0) +
				(canToggleArchive ? 1 : 0) +
				(onRemoveLabel ? 1 : 0),
);
const HOVER_ROOM = [
	"",
	"hover:pr-8 focus-within:pr-8",
	"hover:pr-12 focus-within:pr-12",
	"hover:pr-16 focus-within:pr-16",
	"hover:pr-20 focus-within:pr-20",
] as const;
const hoverRoomClass = $derived(HOVER_ROOM[actionCount] ?? "");

let restoreFocus = false;
let focused = false;

$effect(() => {
	if (!renaming) {
		focused = false;
		return;
	}
	if (renameSaving) return;
	const active = document.activeElement;
	if (focused && active && active !== document.body && active !== renameInput)
		return;
	focused = true;
	requestAnimationFrame(() => {
		renameInput?.focus();
		renameInput?.select();
	});
});

$effect(() => {
	if (!renaming || !rename) return;
	const controller = rename;
	const onPointerDown = (event: PointerEvent) => {
		if (
			controller.saving ||
			(event.target instanceof Element &&
				event.target.closest("[data-session-rename]"))
		)
			return;
		restoreFocus = false;
		void controller.submit(session);
	};
	document.addEventListener("pointerdown", onPointerDown, true);
	return () => document.removeEventListener("pointerdown", onPointerDown, true);
});

$effect(() => {
	if (renaming || !restoreFocus || !rowElement) return;
	restoreFocus = false;
	if (document.activeElement === document.body)
		rowElement.focus({ preventScroll: true });
});

function startRename() {
	rename?.start(session, title, rowId);
	// Focus within the menu tap, so touch keyboards open.
	flushSync();
	renameInput?.focus();
	renameInput?.select();
}

function menu(): ContextMenuContent {
	return {
		title,
		items: [
			rename && {
				id: "rename",
				label: m.common_rename({}, { locale }),
				icon: Pencil,
				run: startRename,
			},
			canToggleArchive &&
				onArchive && {
					id: "archive",
					label: archived
						? m.session_unarchive({}, { locale })
						: m.session_archive({}, { locale }),
					icon: archived ? ArchiveRestore : Archive,
					run: () => onArchive(session),
				},
			showInsert &&
				onInsert && {
					id: "insert",
					label: m.common_insert({}, { locale }),
					icon: TextCursorInput,
					run: () => onInsert(`/sessions/${session.id}.jsonl`),
				},
			MENU_SEPARATOR,
			...linkEntries(href),
			MENU_SEPARATOR,
			removeLabelEntry(removeLabelTitle, removeLabelDisabled, onRemoveLabel),
		],
	};
}

function sessionParticipants(record: SessionRecord): Participant[] {
	const list: Participant[] = [];
	const seen = new Set<string>();
	for (const profile of [
		record.userProfile,
		...(record.participantProfiles ?? []),
	]) {
		const name = profile?.displayName?.trim();
		if (!name) continue;
		const key = profile?.userUuid?.trim() || name.toLowerCase();
		if (seen.has(key)) continue;
		seen.add(key);
		list.push({ key, name, avatarUrl: profile?.avatarUrl ?? null });
	}
	return list;
}

function visibleParticipants(list: Participant[], viewer: string | null) {
	if (!viewer || list.some((participant) => participant.key !== viewer))
		return list;
	return [];
}
</script>

{#snippet leading()}
	{#if !isFork}{@render avatar?.()}{/if}
{/snippet}

{#snippet meta()}
	<span class="inline-flex items-center gap-1.5 {actionCount ? 'group-hover/row:hidden group-focus-within/row:hidden' : ''}">
		{#if sourceBadge}
			<span class="max-w-20 truncate rounded-[3px] bg-bg-hover-strong px-1.5 py-px text-[10px] font-medium leading-none text-text-tertiary" title={sourceBadge}>{sourceBadge}</span>
		{/if}
		{time}
		{#if dense && unread}{@render unreadDot()}{/if}
	</span>
{/snippet}

{#snippet people()}
	<span class="inline-flex min-w-0 shrink-0 items-center gap-1.5 {dense && !glyph ? 'max-w-[60%]' : 'max-w-[40%]'}" title={participantLabel}>
		<span class="inline-flex shrink-0 -space-x-1.5 opacity-80">
			{#each participants.slice(0, 3) as participant (participant.key)}
				<UserAvatar name={participant.name} avatarUrl={participant.avatarUrl} seed={participant.key} size="xxs" class="border-bg-primary {dense ? 'h-3.5 w-3.5' : ''}" />
			{/each}
		</span>
		<span class="min-w-0 truncate">{participantLabel}</span>
	</span>
{/snippet}

{#snippet secondLine()}
	{#if glyph}
		<span class="inline-flex w-full min-w-0 items-center gap-1.5 align-top">
			<span class="session-status" data-tone={glyph.tone} data-attention={status.kind === "approval" || undefined} title={statusText}>
				<StatusGlyph {...glyph} class="[--status-glyph-size:5px]" />
				<span class="truncate">{statusText}</span>
			</span>
			{#if detail}<span class="min-w-0 truncate" title={detail}>{detail}</span>{/if}
		</span>
	{:else if stoppedLabel}
		<span class="text-text-tertiary">{stoppedLabel}</span>
		{#if preview}<span title={preview}> · {preview}</span>{/if}
	{:else if detail}
		<span title={detail}>{detail}</span>
	{:else if showSourceLine}
		<span class="text-text-placeholder">{attribution}</span>
	{:else if !hasMessages}
		<span class="text-text-placeholder">{m.chats_row_no_messages({}, { locale })}</span>
	{/if}
{/snippet}

{#snippet unreadDot()}
	<StatusGlyph tone="activity" class="[--status-glyph-size:7px]" />
{/snippet}

{#snippet treeGuide()}
	{#if guide && tree}
		<span class="tree" aria-hidden="true">
			{#each tree.rails as level (level)}
				<span class="tree-line" style:left={railX(level)}></span>
			{/each}
			{#if isFork}
				<span class="tree-line" class:tree-elbow={tree.last} style:left={railX(tree.depth)}></span>
			{/if}
			{#if tree.hasChildren}
				<span class="tree-line tree-stem" style:left={railX(tree.depth + 1)}></span>
			{/if}
		</span>
	{/if}
{/snippet}

{#if renaming}
	<ListRow
		{density}
		active
		data-session-rename
		class="session-row"
		style={treeStyle}
		data-tree={guide ?? undefined}
		data-depth={guide ? tree?.depth : undefined}
		leading={avatar ? leading : undefined}
	>
		{@render treeGuide()}
		<div class="flex min-w-0 flex-1 flex-col">
			<input
				bind:this={renameInput}
				value={rename?.value ?? ""}
				type="text"
				class="min-w-0 flex-1 bg-transparent text-[length:var(--list-title-size)] leading-tight text-text-primary outline-none"
				placeholder={m.sidebar_session_name({}, { locale })}
				aria-label={m.sidebar_session_name({}, { locale })}
				aria-invalid={renameError ? true : undefined}
				aria-describedby={renameError ? renameErrorId : undefined}
				maxlength="80"
				disabled={renameSaving}
				onfocus={() => (restoreFocus = true)}
				oninput={(event) => {
					if (rename) rename.value = event.currentTarget.value;
				}}
				onkeydown={(event) => {
					if (renameSaving || isComposingKeyboardEvent(event)) return;
					if (event.key === "Enter") {
						event.preventDefault();
						void rename?.submit(session);
					} else if (event.key === "Escape") {
						event.preventDefault();
						rename?.cancel();
					}
				}}
			/>
			{#if renameError}
				<p id={renameErrorId} role="alert" class="truncate text-[10px] leading-3 text-error-soft" title={renameError}>{renameError}</p>
			{/if}
		</div>
		<button
			type="button"
			class="shrink-0 rounded p-0.5 text-status-running transition-colors hover:bg-bg-hover disabled:opacity-50"
			disabled={renameSaving}
			title={m.common_save({}, { locale })}
			onclick={() => void rename?.submit(session)}
		>
			<Check class="h-3.5 w-3.5" />
		</button>
		<button
			type="button"
			class="shrink-0 rounded p-0.5 text-text-tertiary transition-colors hover:bg-bg-hover hover:text-text-primary disabled:opacity-50"
			disabled={renameSaving}
			title={m.common_cancel({}, { locale })}
			onclick={() => rename?.cancel()}
		>
			<X class="h-3.5 w-3.5" />
		</button>
	</ListRow>
{:else}
	<ListRow
		bind:ref={rowElement}
		{density}
		{href}
		{active}
		class="session-row {hoverRoomClass}"
		style={treeStyle}
		data-tree={guide ?? undefined}
		data-depth={guide ? tree?.depth : undefined}
		data-unread={!dense && unread ? "" : undefined}
		aria-current={active ? "page" : undefined}
		title={tooltip}
		aria-label={[title, status.label, stoppedLabel, tooltip].filter(Boolean).join(', ')}
		draggable={!isMobile && draggable}
		leading={avatar ? leading : undefined}
		onclick={(event: MouseEvent) => onNavigate(event, session)}
		ondblclick={(event: MouseEvent) => !isMobile && rename?.doubleClick(event, session, title, rowId)}
		ondragstart={(event: DragEvent) => onDragStart?.(event, session, title)}
		ondragend={onDragEnd}
		{@attach contextMenuTrigger(menu)}
	>
		{@render treeGuide()}
		<ListRowText
			{title}
			{meta}
			lead={participants.length > 0 ? people : undefined}
			subtitle={dense && !glyph ? undefined : secondLine}
			status={!dense && unread ? unreadDot : undefined}
		/>
		{#snippet trailing()}
			{#if actionCount > 0}
				<span class="pointer-events-none absolute right-1.5 top-1/2 inline-flex -translate-y-1/2 items-center gap-0.5 opacity-0 transition-opacity group-hover/row:pointer-events-auto group-hover/row:opacity-100 group-focus-within/row:pointer-events-auto group-focus-within/row:opacity-100">
					{#if showInsert && onInsert}
						<SidebarActionButton icon={TextCursorInput} title={m.common_insert({}, { locale })} onClick={() => onInsert(`/sessions/${session.id}.jsonl`)} />
					{/if}
					{#if rename}
						<SidebarActionButton icon={Pencil} title={m.common_rename({}, { locale })} onClick={startRename} />
					{/if}
					{#if canToggleArchive && onArchive}
						<SidebarActionButton
							icon={archived ? ArchiveRestore : Archive}
							title={archived ? m.session_unarchive({}, { locale }) : m.session_archive({}, { locale })}
							onClick={() => onArchive(session)}
						/>
					{/if}
					{#if onRemoveLabel}
						<SidebarActionButton icon={Link2Off} title={removeLabelTitle ?? m.sidebar_remove_from_label_generic({}, { locale })} disabled={removeLabelDisabled} tone="danger" onClick={onRemoveLabel} />
					{/if}
				</span>
			{/if}
		{/snippet}
	</ListRow>
{/if}

<style>
	.session-status {
		--status-tone: var(--color-text-tertiary);
		display: inline-flex;
		flex-shrink: 0;
		max-width: 10rem;
		height: var(--list-subtitle-leading);
		align-items: center;
		gap: 5px;
		padding-inline: 6px;
		border-radius: var(--indicator-radius);
		background: color-mix(in oklab, var(--status-tone) 10%, transparent);
		color: var(--color-text-tertiary);
		font-size: var(--list-meta-size);
		font-weight: 500;
		font-variant-numeric: tabular-nums;
		line-height: 1;
	}

	.session-status[data-tone="activity"] {
		--status-tone: var(--activity);
		color: var(--color-text-secondary);
	}

	.session-status[data-tone="error"] {
		--status-tone: var(--color-status-error);
		color: var(--color-error-soft);
	}

	.session-status[data-tone="warning"] {
		--status-tone: var(--color-status-starting);
		color: var(--color-warning-soft);
	}

	.session-status[data-attention] {
		background: color-mix(in oklab, var(--status-tone) 18%, transparent);
		color: var(--color-text-primary);
	}

	:global(.session-row[data-unread]) {
		--list-subtitle-color: var(--color-text-secondary);
	}

	/* Rails are borders on integer x positions so every segment snaps alike. */
	:global(.session-row[data-tree="column"]) {
		--tree-step: 16px;
		--tree-root-x: calc(var(--list-row-pad-x) + var(--list-avatar-size) / 2 - 1px);
		--tree-origin: calc(
			var(--list-row-pad-x) + var(--list-avatar-size) + var(--list-row-gap) +
			1px - var(--tree-step)
		);
		--tree-text-x: calc(var(--tree-origin) + var(--tree-depth) * var(--tree-step) - 1px);
		--tree-title-y: calc(
			50% - (var(--list-text-gap) + var(--list-subtitle-leading)) / 2
		);
		--tree-stem-y: calc(
			50% +
			(var(--list-title-leading) + var(--list-text-gap) + var(--list-subtitle-leading)) /
			2 + 2px
		);
		--tree-reach-gap: 4px;
		--tree-radius: 10px;
		--tree-overhang: 0px;
	}

	:global(.session-row[data-tree="column"][data-depth="0"]) {
		--tree-stem-y: calc(50% + var(--list-avatar-size) / 2 + 4px);
	}

	:global(.session-row[data-tree="column"]:not([data-depth="0"]) .list-row-leading) {
		width: calc(var(--list-avatar-size) + (var(--tree-depth) - 1) * var(--tree-step));
	}

	:global(.session-row[data-tree="indent"]) {
		--tree-origin: calc(var(--list-row-pad-x) + var(--tree-step) - 7px);
		--tree-root-x: var(--tree-origin);
		--tree-text-x: calc(var(--tree-origin) + (var(--tree-depth) - 1) * var(--tree-step) + 7px);
		--tree-title-y: calc(6px + var(--list-title-leading) / 2);
		--tree-stem-y: calc(100% - 4px);
		--tree-reach-gap: 3px;
		--tree-radius: 4px;
		--tree-overhang: -2px;
		overflow: visible;
	}

	:global(.session-row[data-tree="indent"]:not([data-depth="0"])) {
		padding-left: var(--tree-text-x);
	}

	.tree {
		position: absolute;
		inset: 0 0 var(--tree-overhang);
		pointer-events: none;
	}

	.tree-line {
		position: absolute;
		top: 0;
		bottom: 0;
		border: 0 solid var(--list-tree-guide);
		border-left-width: var(--list-tree-width);
	}

	.tree-elbow {
		bottom: auto;
		right: calc(100% - var(--tree-text-x) + var(--tree-reach-gap));
		height: calc(var(--tree-title-y) + var(--list-tree-width) / 2);
		border-bottom-width: var(--list-tree-width);
		border-bottom-left-radius: var(--tree-radius);
	}

	.tree-stem {
		top: var(--tree-stem-y);
	}
</style>
