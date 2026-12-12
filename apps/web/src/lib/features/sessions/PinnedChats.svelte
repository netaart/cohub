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

let {
	variant,
	activeSessionId = null,
	expanded = $bindable(false),
	expandable = $bindable(false),
	pull = 0,
	onNavigate,
}: {
	variant: ChatsVariant;
	activeSessionId?: string | null;
	expanded?: boolean;
	expandable?: boolean;
	pull?: number;
	onNavigate?: () => void;
} = $props();

const LAYOUT = {
	page: { rows: 1, avatar: "lg", avatarPx: 48, radius: 14, tile: 60, row: 70 },
	sidebar: {
		rows: 3,
		avatar: "md",
		avatarPx: 36,
		radius: 10,
		tile: 56,
		row: 58,
	},
} as const;
const EXPANDED_ROWS = 6;
const MIN_COLUMN_GAP = 6;
const ROW_GAP = 4;

const locale = $derived(getLocale());
const isMobile = $derived(useCompactShell());
const layout = $derived(LAYOUT[variant]);

let width = $state(0);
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
	width > 0
		? Math.max(
				1,
				Math.floor((width + MIN_COLUMN_GAP) / (layout.tile + MIN_COLUMN_GAP)),
			)
		: 0,
);
const capacity = $derived(columns * layout.rows);
const overflowing = $derived(columns > 0 && ordered.length > capacity);
const pulling = $derived(pull > 0 && !expanded);
const visible = $derived(
	overflowing && !expanded && !pulling
		? ordered.slice(0, capacity - 1)
		: ordered,
);

$effect(() => {
	expandable = overflowing;
});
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
	<nav aria-label={m.chats_pinned_label({}, { locale })} class="pinned-nav" style:--tile-width={`${layout.tile}px`} style:--avatar={`${layout.avatarPx}px`} style:--avatar-radius={`${layout.radius}px`}>
		<ul
			bind:clientWidth={width}
			class="pinned-grid scrollbar-quiet"
			data-pinned-grid
			data-expanded={expanded || undefined}
			data-pulling={pulling || undefined}
			style:--columns={columns || 1}
			style:--row-height={`${layout.row}px`}
			style:--row-gap={`${ROW_GAP}px`}
			style:--collapsed-rows={layout.rows}
			style:--expanded-rows={EXPANDED_ROWS}
			style:--pull={`${pulling ? pull : 0}px`}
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
					<PinnedChatTile {session} href={chatHref(session, variant)} active={activeSessionId === session.id} avatar={layout.avatar} onOpen={open} />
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
	.pinned-nav {
		padding: 2px calc(var(--list-content-x) - (var(--tile-width) - var(--avatar)) / 2) 8px;
	}

	.pinned-grid {
		display: grid;
		grid-template-columns: repeat(var(--columns), var(--tile-width));
		grid-auto-rows: var(--row-height);
		justify-content: space-between;
		row-gap: var(--row-gap);
		--collapsed-height: calc(var(--row-height) * var(--collapsed-rows) + var(--row-gap) * (var(--collapsed-rows) - 1));
		--expanded-height: max(
			var(--collapsed-height),
			min(calc(var(--row-height) * var(--expanded-rows) + var(--row-gap) * (var(--expanded-rows) - 1)), 40dvh)
		);
		max-height: min(calc(var(--collapsed-height) + var(--pull)), var(--expanded-height));
		overflow: hidden;
		overscroll-behavior: contain;
		user-select: none;
		transition: max-height 220ms cubic-bezier(0.2, 0, 0, 1);
	}

	.pinned-grid[data-expanded] {
		max-height: var(--expanded-height);
		overflow-y: auto;
	}

	.pinned-grid[data-pulling] {
		transition: none;
	}

	@media (prefers-reduced-motion: reduce) {
		.pinned-grid {
			transition: none;
		}
	}

	.pinned-grid > li {
		position: relative;
		min-width: 0;
	}

	.pinned-grid :global([data-reorder-dragging]) {
		z-index: 1;
		pointer-events: none;
	}

	.pinned-grid :global([data-reorder-dragging] .tile-avatar) {
		box-shadow: var(--shadow-md, 0 6px 16px rgb(0 0 0 / 0.12));
		transform: scale(1.08);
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
		color: var(--color-text-tertiary);
	}

	.more-spacer {
		height: 14px;
	}

	.more-mark {
		display: inline-flex;
		height: var(--avatar);
		width: var(--avatar);
		align-items: center;
		justify-content: center;
		border-radius: var(--avatar-radius);
		background: var(--list-row-hover-bg);
		font-size: 12px;
		font-weight: 500;
		transition: color 100ms, background-color 100ms;
	}

	.more:hover .more-mark {
		background: var(--list-row-active-bg);
		color: var(--color-text-primary);
	}

	.more:focus-visible {
		outline: none;
	}

	.more:focus-visible .more-mark {
		box-shadow: 0 0 0 2px color-mix(in oklab, var(--color-brand) 45%, transparent);
	}
</style>
