<script lang="ts">
import {
	BOARD_COLORS,
	boardColorCssVar,
	boardItemOrigin,
} from "@neta-art/cohub/board";
import { isTouchLikePointer } from "@neta-art/cohub/board/editor";
import {
	AlignCenterHorizontal,
	AlignCenterVertical,
	AlignEndHorizontal,
	AlignEndVertical,
	AlignHorizontalDistributeCenter,
	AlignStartHorizontal,
	AlignStartVertical,
	AlignVerticalDistributeCenter,
	ChevronDown,
	Crosshair,
	LayoutGrid,
	LoaderCircle,
	Lock,
	LockOpen,
	RefreshCw,
	Sparkles,
	SquareDashed,
	Trash2,
} from "lucide-svelte";
import { boardSelectionColor } from "#lib/board/board-selection-color.ts";
import type { BoardEditor } from "#lib/board/editor.svelte.ts";
import type { BoardMenuAction } from "#lib/components/board/BoardContextMenu.svelte";
import BoardMenu, {
	type BoardMenuItem,
} from "#lib/components/board/BoardMenu.svelte";
import { getLocale } from "#lib/i18n/locale.svelte.ts";
import { m } from "#lib/paraglide/messages.js";

const {
	editor,
	hidden = false,
	onAddTaskResults,
	onShowSource,
	onRegenerateTask,
	onAddToGeneration,
	regeneratingItemId = null,
	itemActions = [],
}: {
	editor: BoardEditor;
	hidden?: boolean;
	onAddTaskResults?: (itemId: string) => void;
	onShowSource?: (itemId: string) => void;
	onRegenerateTask?: (itemId: string) => void;
	onAddToGeneration?: () => void;
	regeneratingItemId?: string | null;
	itemActions?: BoardMenuAction[];
} = $props();

const locale = $derived(getLocale());

const settled = $derived.by(() => {
	const interaction = editor.interaction;
	return (
		interaction.type === "idle" ||
		interaction.type === "panning" ||
		(interaction.type === "translating" &&
			!interaction.moved &&
			!interaction.held)
	);
});

const visible = $derived(
	editor.selection.length > 0 &&
		editor.selection.some((id) => editor.itemById(id) !== null) &&
		(editor.tool === "select" ||
			(editor.tool === "hand" && isTouchLikePointer(editor.pointerType))) &&
		settled &&
		!editor.editingId &&
		!hidden,
);

let colorButton = $state<HTMLButtonElement | null>(null);
let alignButton = $state<HTMLButtonElement | null>(null);
let openMenu = $state<"color" | "align" | null>(null);

$effect(() => {
	if (!visible) openMenu = null;
});

function toggleMenu(menu: "color" | "align") {
	openMenu = openMenu === menu ? null : menu;
}

const canAlign = $derived(editor.selection.length >= 2);
const bare = $derived(editor.selectionBare);
const canDistribute = $derived(editor.selection.length >= 3);
const canGenerate = $derived(
	editor.selectedItems.some(
		(item) =>
			item.type === "image" || item.type === "video" || item.type === "audio",
	),
);
const single = $derived(
	editor.selectedItems.length === 1 ? (editor.selectedItems[0] ?? null) : null,
);
const generationTask = $derived(
	single?.type === "task" && single.props.snapshot.taskType === "generation"
		? single
		: null,
);
const taskWithResults = $derived(
	single?.type === "task" && single.props.snapshot.artifactCount > 0
		? single
		: null,
);
const resultWithSource = $derived(
	single && boardItemOrigin(single) ? single : null,
);

const position = $derived.by(() => {
	const bounds = editor.visualBounds;
	if (!bounds) return null;
	const camera = editor.camera;
	const left = (bounds.x + bounds.width / 2) * camera.zoom + camera.x;
	const top = Math.max(36, bounds.y * camera.zoom + camera.y);
	return { left, top };
});

const currentColor = $derived(boardSelectionColor(editor.selectedItems));
const currentChip = $derived.by(() => {
	if (!currentColor) return undefined;
	const swatch = BOARD_COLORS.find((color) => color.id === currentColor);
	return swatch
		? `var(${boardColorCssVar(swatch.id, "stroke")})`
		: currentColor;
});
const locked = $derived(editor.selectionLocked);

const alignItems = $derived.by<BoardMenuItem[]>(() => {
	const items: BoardMenuItem[] = [
		{
			id: "left",
			label: m.board_align_left({}, { locale }),
			icon: AlignStartVertical,
			run: () => editor.alignSelection("left"),
		},
		{
			id: "center-x",
			label: m.board_align_center({}, { locale }),
			icon: AlignCenterVertical,
			run: () => editor.alignSelection("center-x"),
		},
		{
			id: "right",
			label: m.board_align_right({}, { locale }),
			icon: AlignEndVertical,
			run: () => editor.alignSelection("right"),
		},
		{ id: "separator", separator: true },
		{
			id: "top",
			label: m.board_align_top({}, { locale }),
			icon: AlignStartHorizontal,
			run: () => editor.alignSelection("top"),
		},
		{
			id: "center-y",
			label: m.board_align_middle({}, { locale }),
			icon: AlignCenterHorizontal,
			run: () => editor.alignSelection("center-y"),
		},
		{
			id: "bottom",
			label: m.board_align_bottom({}, { locale }),
			icon: AlignEndHorizontal,
			run: () => editor.alignSelection("bottom"),
		},
	];
	if (canDistribute)
		items.push(
			{ id: "distribute-separator", separator: true },
			{
				id: "distribute-h",
				label: m.board_distribute_h({}, { locale }),
				icon: AlignHorizontalDistributeCenter,
				run: () => editor.distributeSelection("horizontal"),
			},
			{
				id: "distribute-v",
				label: m.board_distribute_v({}, { locale }),
				icon: AlignVerticalDistributeCenter,
				run: () => editor.distributeSelection("vertical"),
			},
		);
	return items;
});
</script>

{#if visible && position}
	<div
		class="board-selection-toolbar toolbar-surface"
		style:left="{position.left}px"
		style:top="{position.top}px"
		role="toolbar"
		aria-label={m.board_selection_actions({}, { locale })}
	>
		{#if itemActions.length > 0}
			{#each itemActions as action (action.id)}
				<button type="button" class="tool-key" title={action.label} aria-label={action.label} aria-expanded={action.expanded} onclick={action.run}>
					<action.icon class={action.warning ? "h-3.5 w-3.5 text-error" : "h-3.5 w-3.5"} />
				</button>
			{/each}
			<div class="toolbar-divider"></div>
		{/if}
		{#if locked}
			<button
				type="button"
				class="tool-key"
				aria-pressed="true"
				title={m.board_unlock({}, { locale })}
				aria-label={m.board_unlock_selection({}, { locale })}
				onclick={() => editor.toggleSelectionLock()}
			>
				<Lock class="h-3.5 w-3.5" />
			</button>
		{:else}
			{#if currentColor !== undefined}
				<button
					bind:this={colorButton}
					type="button"
					class="tool-key menu-key"
					title={m.board_color({}, { locale })}
					aria-label={m.board_color({}, { locale })}
					aria-haspopup="menu"
					aria-expanded={openMenu === "color"}
					onclick={() => toggleMenu("color")}
				>
					<span
						class="color-chip current-color"
						style:--chip-color={currentChip}
					></span>
					<ChevronDown class="h-3 w-3" />
				</button>
			{/if}
			{#if bare !== null}
				<button type="button" class="tool-key" aria-pressed={bare} title={m.board_decoration_none_hint({}, { locale })} aria-label={m.board_decoration_none({}, { locale })} onclick={() => editor.setSelectionBare(!bare)}>
					<SquareDashed class="h-3.5 w-3.5" />
				</button>
			{/if}
			{#if currentColor !== undefined || bare !== null}
				<div class="toolbar-divider"></div>
			{/if}

			{#if canGenerate && onAddToGeneration}
				<button
					type="button"
					class="tool-key"
					title={m.board_add_to_generation({}, { locale })}
					aria-label={m.board_add_selected_to_generation({}, { locale })}
					onclick={onAddToGeneration}
				>
					<Sparkles class="h-3.5 w-3.5" />
				</button>
			{/if}
			{#if taskWithResults && onAddTaskResults}
				<button
					type="button"
					class="tool-key"
					title={m.board_add_results({}, { locale })}
					aria-label={m.board_add_results({}, { locale })}
					onclick={() => onAddTaskResults(taskWithResults.id)}
				>
					<LayoutGrid class="h-3.5 w-3.5" />
				</button>
			{/if}
			{#if resultWithSource && onShowSource}
				<button
					type="button"
					class="tool-key"
					title={m.board_show_source({}, { locale })}
					aria-label={m.board_show_source({}, { locale })}
					onclick={() => onShowSource(resultWithSource.id)}
				>
					<Crosshair class="h-3.5 w-3.5" />
				</button>
			{/if}
			{#if generationTask && onRegenerateTask}
				<button
					type="button"
					class="tool-key"
					title={regeneratingItemId === generationTask.id ? m.board_regenerating({}, { locale }) : m.board_regenerate({}, { locale })}
					aria-label={regeneratingItemId === generationTask.id ? m.board_regenerating({}, { locale }) : m.board_regenerate_task({}, { locale })}
					disabled={regeneratingItemId !== null}
					onclick={() => onRegenerateTask(generationTask.id)}
				>
					{#if regeneratingItemId === generationTask.id}
						<LoaderCircle class="h-3.5 w-3.5 animate-spin" />
					{:else}
						<RefreshCw class="h-3.5 w-3.5" />
					{/if}
				</button>
			{/if}
			{#if (canGenerate && onAddToGeneration) || (taskWithResults && onAddTaskResults) || (resultWithSource && onShowSource) || (generationTask && onRegenerateTask)}
				<div class="toolbar-divider"></div>
			{/if}

			{#if canAlign}
				<button
					bind:this={alignButton}
					type="button"
					class="tool-key menu-key"
					title={m.board_align({}, { locale })}
					aria-label={m.board_align({}, { locale })}
					aria-haspopup="menu"
					aria-expanded={openMenu === "align"}
					onclick={() => toggleMenu("align")}
				>
					<AlignStartVertical class="h-3.5 w-3.5" />
					<ChevronDown class="h-3 w-3" />
				</button>
				<div class="toolbar-divider"></div>
			{/if}

			<button
				type="button"
				class="tool-key"
				title={m.board_lock({}, { locale })}
				aria-label={m.board_lock_selection({}, { locale })}
				onclick={() => editor.toggleSelectionLock()}
			>
				<LockOpen class="h-3.5 w-3.5" />
			</button>
			<button type="button" class="tool-key is-danger" title={m.board_delete({}, { locale })} aria-label={m.board_delete({}, { locale })} onclick={() => editor.deleteSelection()}>
				<Trash2 class="h-3.5 w-3.5" />
			</button>
		{/if}
	</div>
	{#if openMenu === "color" && colorButton}
		<BoardMenu anchor={colorButton} label={m.board_color({}, { locale })} placement="top-start" onClose={() => { openMenu = null; }}>
			<div class="color-grid">
				{#each BOARD_COLORS as color (color.id)}
					<button
						type="button"
						class="color-chip"
						role="menuitemradio"
						title={color.label}
						aria-label={color.label}
						aria-checked={currentColor === color.id}
						style:--chip-color="var({boardColorCssVar(color.id, 'stroke')})"
						onclick={() => editor.setSelectionColor(color.id)}
					></button>
				{/each}
			</div>
		</BoardMenu>
	{:else if openMenu === "align" && alignButton}
		<BoardMenu anchor={alignButton} items={alignItems} label={m.board_align({}, { locale })} placement="top-start" onClose={() => { openMenu = null; }} />
	{/if}
{/if}

<style>
	.board-selection-toolbar {
		--tool-key-size: 26px;
		--color-chip-size: 16px;
		position: absolute;
		z-index: 24;
		max-width: calc(100% - 16px);
		overflow-x: auto;
		transform: translate(-50%, calc(-100% - 12px));
		white-space: nowrap;
		scrollbar-width: none;
	}
	.board-selection-toolbar::-webkit-scrollbar { display: none; }

	.menu-key {
		gap: 2px;
		width: auto;
		padding-inline: 5px;
	}

	.current-color {
		--color-chip-size: 14px;
		pointer-events: none;
	}

	.color-grid {
		--color-chip-size: 20px;
		display: grid;
		grid-template-columns: repeat(5, auto);
		gap: 8px;
		padding: 6px;
	}

	.color-grid .color-chip[aria-checked="true"] {
		border-color: var(--text-primary);
		box-shadow: 0 0 0 2px color-mix(in srgb, var(--chip-color) 45%, transparent);
	}

	@media (pointer: coarse) {
		.board-selection-toolbar {
			--tool-key-size: 36px;
			--color-chip-size: 22px;
			max-width: calc(100% - 20px);
		}
	}
</style>
