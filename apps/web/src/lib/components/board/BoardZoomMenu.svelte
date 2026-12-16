<script lang="ts">
import {
	ChevronDown,
	Clapperboard,
	LocateFixed,
	Minus,
	Palette,
	Plus,
	Presentation,
	Scan,
} from "lucide-svelte";
import type { Snippet } from "svelte";
import type { BoardEditor } from "#lib/board/editor.svelte.ts";
import BoardMenu, {
	type BoardMenuItem,
} from "#lib/components/board/BoardMenu.svelte";
import { getLocale } from "#lib/i18n/locale.svelte.ts";
import { m } from "#lib/paraglide/messages.js";

const {
	editor,
	timelineOpen = false,
	onToggleTimeline,
	appearanceOpen = false,
	onToggleAppearance,
	onPresent,
	lead,
}: {
	editor: BoardEditor;
	timelineOpen?: boolean;
	onToggleTimeline?: () => void;
	appearanceOpen?: boolean;
	onToggleAppearance?: () => void;
	onPresent?: () => void;
	lead?: Snippet;
} = $props();

const locale = $derived(getLocale());

let zoomButton = $state<HTMLButtonElement | null>(null);
let zoomOpen = $state(false);

const zoomPercent = $derived(Math.round(editor.camera.zoom * 100));
const zoomItems = $derived.by<BoardMenuItem[]>(() => {
	const focusSelection = editor.hasFocusableSelection;
	return [
		{
			id: "zoom-in",
			label: m.board_zoom_in({}, { locale }),
			icon: Plus,
			run: () => editor.zoomIn(),
		},
		{
			id: "zoom-out",
			label: m.board_zoom_out({}, { locale }),
			icon: Minus,
			run: () => editor.zoomOut(),
		},
		{ id: "zoom-separator", separator: true },
		{
			id: "zoom-reset",
			label: m.board_zoom_reset({}, { locale }),
			icon: Scan,
			run: () => editor.resetZoom(),
		},
		{
			id: "zoom-focus",
			label: focusSelection
				? m.board_zoom_selection({}, { locale })
				: m.board_zoom_fit({}, { locale }),
			icon: LocateFixed,
			run: () => {
				if (focusSelection) editor.focusSelection({ padding: 48 });
				else editor.fitView();
			},
		},
	];
});
</script>

<div class="board-zoom-menu toolbar-surface">
	{#if lead}
		{@render lead()}
		<div class="toolbar-divider"></div>
	{/if}
	{#if onToggleTimeline}
		<button type="button" class="tool-key" title={m.board_play_animation({}, { locale })} aria-label={m.board_play_animation({}, { locale })} aria-expanded={timelineOpen} onclick={onToggleTimeline}>
			<Clapperboard class="h-3.5 w-3.5" />
		</button>
		<div class="toolbar-divider"></div>
	{/if}
	{#if onToggleAppearance}
		<button type="button" class="tool-key" data-board-popover-trigger title={m.board_appearance({}, { locale })} aria-label={m.board_appearance({}, { locale })} aria-expanded={appearanceOpen} onclick={onToggleAppearance}>
			<Palette class="h-3.5 w-3.5" />
		</button>
		<div class="toolbar-divider"></div>
	{/if}
	<button
		bind:this={zoomButton}
		type="button"
		class="tool-key zoom-value"
		title={m.board_zoom({}, { locale })}
		aria-label="{m.board_zoom({}, { locale })} {zoomPercent}%"
		aria-haspopup="menu"
		aria-expanded={zoomOpen}
		onclick={() => { zoomOpen = !zoomOpen; }}
	>
		{zoomPercent}%
		<ChevronDown class="h-3 w-3" />
	</button>
	{#if onPresent}
		<div class="toolbar-divider"></div>
		<button type="button" class="tool-key" title={m.board_present({}, { locale })} aria-label={m.board_present({}, { locale })} onclick={onPresent}>
			<Presentation class="h-3.5 w-3.5" />
		</button>
	{/if}
</div>

{#if zoomOpen && zoomButton}
	<BoardMenu
		anchor={zoomButton}
		items={zoomItems}
		label={m.board_zoom({}, { locale })}
		placement="top-start"
		onClose={() => { zoomOpen = false; }}
	/>
{/if}

<style>
	.board-zoom-menu {
		pointer-events: auto;
	}

	.zoom-value {
		gap: 2px;
		min-width: 56px;
		padding-inline: 6px;
		color: var(--text-secondary);
		font-size: 11px;
		font-variant-numeric: tabular-nums;
	}

	@media (pointer: coarse) {
		.board-zoom-menu {
			--tool-key-size: 34px;
			padding: 5px;
		}
		.zoom-value { min-width: 60px; font-size: 12px; }
	}
</style>
