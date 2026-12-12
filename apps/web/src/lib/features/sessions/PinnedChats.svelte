<script lang="ts">
import type { UserSessionListItem } from "@neta-art/cohub";
import { ChevronUp } from "lucide-svelte";
import { flip } from "svelte/animate";
import { gridReorder } from "#lib/drag/grid-reorder.ts";
import {
	type ChatsVariant,
	chatHref,
	openChat,
} from "#lib/features/sessions/chat-navigation.ts";
import PinnedChatTile from "#lib/features/sessions/PinnedChatTile.svelte";
import { sessionPins } from "#lib/features/sessions/session-pins.svelte.ts";
import { getLocale } from "#lib/i18n/locale.svelte.ts";
import { useCompactShell } from "#lib/layout/compact-shell.svelte.ts";
import { m } from "#lib/paraglide/messages.js";

const {
	variant,
	activeSessionId = null,
	onNavigate,
}: {
	variant: ChatsVariant;
	activeSessionId?: string | null;
	onNavigate?: () => void;
} = $props();

const COLLAPSED_ROWS = 3;
const EXPANDED_ROWS = 6;
const GAP = 2;

const locale = $derived(getLocale());
const isMobile = $derived(useCompactShell());
const compact = $derived(variant === "sidebar");
const tileWidth = $derived(compact ? 54 : 64);
const rowHeight = $derived(compact ? 62 : 74);

let width = $state(0);
let expanded = $state(false);
let preview = $state<string[] | null>(null);
let dragging = $state<string | null>(null);

const sessions = $derived(sessionPins.sessions);
const byId = $derived(
	new Map(sessions.map((session) => [session.id, session])),
);
const ordered = $derived.by(() => {
	if (!preview) return sessions;
	const leading = new Set(preview);
	return [
		...preview.flatMap((id) => byId.get(id) ?? []),
		...sessions.filter((session) => !leading.has(session.id)),
	];
});
const columns = $derived(
	width > 0 ? Math.max(1, Math.floor((width + GAP) / (tileWidth + GAP))) : 0,
);
const capacity = $derived(columns * COLLAPSED_ROWS);
const overflowing = $derived(columns > 0 && ordered.length > capacity);
const visible = $derived(
	overflowing && !expanded ? ordered.slice(0, capacity - 1) : ordered,
);
const hidden = $derived(ordered.length - visible.length);

function open(session: UserSessionListItem) {
	onNavigate?.();
	void openChat(session, variant, isMobile);
}

function onEnd(ids: string[] | null) {
	if (ids) void sessionPins.reorder(ids);
	preview = null;
	dragging = null;
}
</script>

{#if sessions.length > 0}
	<nav aria-label={m.chats_pinned_label({}, { locale })} class="px-[var(--list-gutter-x)] pb-1.5">
		<ul
			bind:clientWidth={width}
			class="pinned-grid scrollbar-quiet"
			data-expanded={expanded || undefined}
			style:--tile-width={`${tileWidth}px`}
			style:--row-height={`${rowHeight}px`}
			style:--avatar={compact ? "36px" : "48px"}
			style:--gap={`${GAP}px`}
			style:--collapsed-rows={COLLAPSED_ROWS}
			style:--expanded-rows={EXPANDED_ROWS}
			{@attach gridReorder(() => ({
				enabled: visible.length > 1,
				ids: visible.map((session) => session.id),
				onStart: (id) => (dragging = id),
				onMove: (ids) => (preview = ids),
				onEnd,
				onExpand: () => (expanded = true),
			}))}
		>
			{#each visible as session (session.id)}
				<li data-reorder-id={session.id} animate:flip={{ duration: dragging === session.id ? 0 : 180 }}>
					<PinnedChatTile {session} href={chatHref(session, variant)} active={activeSessionId === session.id} {compact} onOpen={open} />
				</li>
			{/each}
			{#if hidden > 0}
				<li data-reorder-expand>
					<button type="button" class="more" aria-label={m.chats_pinned_more({ count: hidden }, { locale })} aria-expanded="false" onclick={() => (expanded = true)}>
						<span class="more-mark">+{hidden}</span>
						<span class="more-spacer"></span>
					</button>
				</li>
			{:else if expanded && overflowing}
				<li>
					<button type="button" class="more" aria-label={m.chats_pinned_less({}, { locale })} aria-expanded="true" onclick={() => (expanded = false)}>
						<span class="more-mark"><ChevronUp class="h-4 w-4" /></span>
						<span class="more-spacer"></span>
					</button>
				</li>
			{/if}
		</ul>
	</nav>
{/if}
{#if sessionPins.failed}
	<p role="alert" class="px-[calc(var(--list-gutter-x)+4px)] pb-1.5 text-[12px] text-error-soft">{m.session_pin_failed({}, { locale })}</p>
{/if}

<style>
	.pinned-grid {
		display: grid;
		grid-template-columns: repeat(auto-fill, minmax(var(--tile-width), 1fr));
		grid-auto-rows: var(--row-height);
		gap: var(--gap);
		max-height: calc(var(--row-height) * var(--collapsed-rows) + var(--gap) * (var(--collapsed-rows) - 1));
		overflow: hidden;
		overscroll-behavior: contain;
		user-select: none;
	}

	.pinned-grid[data-expanded] {
		max-height: min(
			calc(var(--row-height) * var(--expanded-rows) + var(--gap) * (var(--expanded-rows) - 1)),
			40dvh
		);
		overflow-y: auto;
	}

	.pinned-grid > li {
		position: relative;
		min-width: 0;
	}

	.pinned-grid :global([data-reorder-dragging]) {
		z-index: 1;
		pointer-events: none;
	}

	.pinned-grid :global([data-reorder-dragging] .tile) {
		background: var(--list-row-hover-bg);
		box-shadow: var(--shadow-md, 0 6px 16px rgb(0 0 0 / 0.12));
		transform: scale(1.06);
	}

	.pinned-grid:global([data-reorder-active]) {
		cursor: grabbing;
	}

	.more {
		display: flex;
		height: 100%;
		width: 100%;
		flex-direction: column;
		align-items: center;
		justify-content: center;
		gap: 4px;
		border-radius: 10px;
		color: var(--color-text-secondary);
		transition: background-color 100ms;
	}

	.more-spacer {
		height: 14px;
	}

	.more:hover {
		background: var(--list-row-hover-bg);
	}

	.more-mark {
		display: inline-flex;
		height: var(--avatar);
		width: var(--avatar);
		align-items: center;
		justify-content: center;
		border-radius: 12px;
		background: var(--list-row-hover-bg);
		font-size: 12px;
		font-weight: 500;
	}
</style>
