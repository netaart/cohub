<script lang="ts">
import type { UserSessionListItem } from "@neta-art/cohub";
import { minuteClock } from "#lib/clock.svelte.ts";
import { chatTitle } from "#lib/command-palette/chat-items.ts";
import SpaceAvatar from "#lib/components/SpaceAvatar.svelte";
import StatusGlyph from "#lib/components/StatusGlyph.svelte";
import type { ContextMenuContent } from "#lib/context-menu/context-menu.svelte.ts";
import { linkEntries, MENU_SEPARATOR } from "#lib/context-menu/menu.ts";
import { contextMenuTrigger } from "#lib/context-menu/trigger.ts";
import { sessionPinEntry } from "#lib/features/sessions/session-pins.svelte.ts";
import { getLocale } from "#lib/i18n/locale.svelte.ts";
import { m } from "#lib/paraglide/messages.js";
import { getSessionRowStatus } from "#lib/session-activity.ts";
import { sessionStatusGlyph } from "#lib/session-status-glyph.ts";
import { unreadTracker } from "#lib/stores/session-state.svelte.ts";

const {
	session,
	href,
	active,
	avatar,
	onOpen,
}: {
	session: UserSessionListItem;
	href: string;
	active: boolean;
	avatar: "md" | "lg";
	onOpen: (session: UserSessionListItem) => void;
} = $props();

const locale = $derived(getLocale());
const spaceName = $derived(
	session.space?.name?.trim() || m.spaces_default_name({}, { locale }),
);
const title = $derived(
	chatTitle(session) || m.sidebar_new_chat({}, { locale }),
);
const status = $derived(
	getSessionRowStatus(
		session,
		unreadTracker.isUnread(session, session.lastMessageId),
		locale,
		session.pendingApproval ? minuteClock.now : undefined,
	),
);
const glyph = $derived(sessionStatusGlyph(status.kind));

function menu(): ContextMenuContent {
	return {
		title,
		items: [sessionPinEntry(session), MENU_SEPARATOR, ...linkEntries(href)],
	};
}

function onclick(event: MouseEvent) {
	if (event.metaKey || event.ctrlKey || event.shiftKey || event.button !== 0)
		return;
	event.preventDefault();
	onOpen(session);
}
</script>

<a
	{href}
	draggable="false"
	class="tile"
	data-active={active || undefined}
	title={`${spaceName} · ${title}`}
	aria-label={[spaceName, title, status.label].filter(Boolean).join(", ")}
	aria-current={active ? "page" : undefined}
	{onclick}
	{@attach contextMenuTrigger(menu)}
>
	<span class="tile-avatar list-row-leading">
		<SpaceAvatar name={spaceName} profile={session.space?.publicProfile ?? null} seed={session.spaceId} size={avatar} />
		{#if glyph}
			<span class="badge" data-tone={glyph.tone}><StatusGlyph {...glyph} class="[--status-glyph-size:6px]" /></span>
		{:else if status.kind === "unread"}
			<span class="badge"><StatusGlyph tone="activity" class="[--status-glyph-size:7px]" /></span>
		{/if}
	</span>
	<span class="name">{spaceName}</span>
</a>

<style>
	.tile {
		display: flex;
		height: 100%;
		width: 100%;
		flex-direction: column;
		align-items: center;
		justify-content: center;
		gap: 4px;
		border-radius: var(--list-row-radius);
		color: var(--color-text-secondary);
		transition: background-color 100ms;
		-webkit-user-drag: none;
	}

	.tile:hover {
		background: var(--list-row-hover-bg);
	}

	.tile[data-active] {
		background: var(--list-row-active-bg);
		color: var(--color-text-primary);
	}

	.tile:focus-visible {
		outline: none;
		box-shadow: inset 0 0 0 2px color-mix(in oklab, var(--color-brand) 35%, transparent);
	}

	.tile-avatar {
		position: relative;
		display: flex;
		flex-shrink: 0;
		border-radius: calc(var(--list-avatar-size) * 0.28);
		transition: box-shadow 120ms, transform 120ms;
	}

	.name {
		max-width: 100%;
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
		font-size: 11px;
		line-height: 14px;
	}

	.badge {
		position: absolute;
		top: -3px;
		right: -3px;
		display: inline-flex;
		min-height: 13px;
		min-width: 13px;
		align-items: center;
		justify-content: center;
		border-radius: 999px;
		background: var(--color-bg-primary);
		padding: 0 3px;
	}
</style>
