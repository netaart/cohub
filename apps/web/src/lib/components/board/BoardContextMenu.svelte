<script lang="ts" module>
import type { MenuIcon, MenuItem } from "#lib/context-menu/menu.ts";

export type BoardMenuAction = MenuItem & {
	icon: MenuIcon;
	expanded?: boolean;
};
</script>

<script lang="ts">
import { BOARD_REACTIONS, type BoardReaction } from "@cohub/protocol/realtime";
import { boardItemOrigin, parseBoardMediaSource } from "@neta-art/cohub/board";
import {
	ArrowDownToLine,
	ArrowUpToLine,
	BoxSelect,
	Clapperboard,
	ClipboardCopy,
	Copy,
	Crosshair,
	Heart,
	ExternalLink,
	History,
	Download,
	LayoutDashboard,
	LayoutGrid,
	Link,
	Link2,
	LocateFixed,
	Lock,
	LockOpen,
	Maximize,
	MonitorPlay,
	Palette,
	PartyPopper,
	Pencil,
	Presentation,
	RefreshCw,
	Sparkles,
	Star,
	Trash2,
} from "lucide-svelte";
import type { BoardEditor } from "#lib/board/editor.svelte.ts";
import ContextMenu from "#lib/components/context-menu/ContextMenu.svelte";
import { MENU_SEPARATOR, type MenuEntries } from "#lib/context-menu/menu.ts";
import { getLocale } from "#lib/i18n/locale.svelte.ts";
import { m } from "#lib/paraglide/messages.js";

const {
	editor,
	editable = true,
	position,
	onClose,
	onOpenFile,
	onAddLink,
	onAddTaskResults,
	onShowSource,
	onOpenTask,
	onRegenerateTask,
	onAddToGeneration,
	regeneratingItemId = null,
	onExport,
	onReplay,
	onAnimate,
	onAppearance,
	onCopy,
	onCopyLink,
	onPresent,
	onReact,
	itemActions = [],
	sheet = false,
}: {
	editor: BoardEditor;
	editable?: boolean;
	position: { x: number; y: number };
	onClose: () => void;
	onOpenFile?: (path: string) => void | Promise<void>;
	onAddLink?: () => void;
	onAddTaskResults?: (itemId: string) => void;
	onShowSource?: (itemId: string) => void;
	onOpenTask?: (taskRunId: string) => void;
	onRegenerateTask?: (itemId: string) => void;
	onAddToGeneration?: () => void;
	regeneratingItemId?: string | null;
	onExport?: () => void;
	onReplay?: () => void;
	onAnimate?: () => void;
	onAppearance?: () => void;
	onCopy?: () => void;
	onCopyLink?: () => void;
	onPresent?: (frameId: string) => void;
	onReact?: (reaction: BoardReaction) => void;
	itemActions?: BoardMenuAction[];
	sheet?: boolean;
} = $props();

const locale = $derived(getLocale());

const REACTION_ICONS = { heart: Heart, star: Star, spark: Sparkles, confetti: PartyPopper } satisfies Record<BoardReaction, typeof Heart>;
const REACTION_LABELS = {
	heart: m.board_reaction_heart,
	star: m.board_reaction_star,
	spark: m.board_reaction_spark,
	confetti: m.board_reaction_confetti,
} satisfies Record<BoardReaction, unknown>;

const hasSelection = $derived(editor.selection.length > 0);
const canGenerate = $derived(
	editor.selectedItems.some(
		(item) =>
			item.type === "image" || item.type === "video" || item.type === "audio",
	),
);
const singleFrame = $derived.by(() => {
	const [only] = editor.selection;
	return editor.selection.length === 1 && only && editor.frames.some((frame) => frame.id === only)
		? only
		: null;
});
const singleText = $derived(
	editor.selectedItems.length === 1 && editor.selectedItems[0]?.type === "text",
);
const singleFile = $derived.by(() => {
	if (editor.selectedItems.length !== 1) return null;
	const item = editor.selectedItems[0];
	return item && ["file", "image", "video", "audio"].includes(item.type)
		? (item.props as { src: string })
		: null;
});

const singleTask = $derived.by(() => {
	if (editor.selectedItems.length !== 1) return null;
	const item = editor.selectedItems[0];
	if (item?.type !== "task") return null;
	const props = item.props;
	return {
		hasResults: props.snapshot.artifactCount > 0,
		id: item.id,
		taskRunId: props.taskRunId,
		taskType: props.snapshot.taskType,
	};
});
const singleOrigin = $derived.by(() => {
	if (editor.selectedItems.length !== 1) return null;
	const item = editor.selectedItems[0];
	const origin = item ? boardItemOrigin(item) : null;
	return item && origin ? { id: item.id, taskRunId: origin.taskRunId } : null;
});

const locked = $derived(editor.selectionLocked);
const mutable = $derived(editable && !locked);
const lockedIds = $derived(
	editable && !hasSelection
		? Object.entries(editor.document.items)
				.filter(([, item]) => item.locked)
				.map(([id]) => id)
		: [],
);

function unlockAll() {
	editor.setSelection(lockedIds);
	editor.toggleSelectionLock();
}

const itemEntries = $derived.by<MenuEntries>(() => {
	const file = singleFile;
	const task = singleTask;
	const frame = singleFrame;
	const origin = singleOrigin;
	const taskRunId = origin?.taskRunId ?? task?.taskRunId ?? null;
	const autoplay = mutable ? editor.selectionAutoplay : null;
	return [
		...itemActions,
		frame && onPresent
			? {
					id: "present",
					label: m.board_present_from_here({}, { locale }),
					icon: Presentation,
					run: () => onPresent(frame),
				}
			: null,
		canGenerate && onAddToGeneration
			? {
					id: "add-to-generation",
					label: m.board_add_to_generation({}, { locale }),
					icon: Sparkles,
					run: onAddToGeneration,
				}
			: null,
		task?.hasResults && onAddTaskResults
			? {
					id: "add-results",
					label: m.board_add_results({}, { locale }),
					icon: LayoutGrid,
					run: () => onAddTaskResults(task.id),
				}
			: null,
		origin && onShowSource
			? {
					id: "show-source",
					label: m.board_show_source({}, { locale }),
					icon: Crosshair,
					run: () => onShowSource(origin.id),
				}
			: null,
		taskRunId && onOpenTask
			? {
					id: "open-task",
					label: m.board_open_task({}, { locale }),
					icon: LayoutDashboard,
					run: () => onOpenTask(taskRunId),
				}
			: null,
		task?.taskType === "generation" && onRegenerateTask
			? {
					id: "regenerate",
					label:
						regeneratingItemId === task.id
							? m.board_regenerating_ellipsis({}, { locale })
							: m.board_regenerate({}, { locale }),
					icon: RefreshCw,
					disabled: regeneratingItemId !== null,
					run: () => onRegenerateTask(task.id),
				}
			: null,
		file && onOpenFile
			? {
					id: "open-file",
					label:
						parseBoardMediaSource(file.src)?.kind === "url"
							? m.board_open_source({}, { locale })
							: m.board_open_file({}, { locale }),
					icon: ExternalLink,
					run: () => {
						void onOpenFile(file.src);
					},
				}
			: null,
		singleText && mutable
			? {
					id: "edit-text",
					label: m.board_edit_text({}, { locale }),
					icon: Pencil,
					run: () => {
						editor.editingId = editor.selectedItems[0]?.id ?? null;
					},
				}
			: null,
		autoplay !== null
			? {
					id: "autoplay",
					label: m.board_autoplay({}, { locale }),
					icon: MonitorPlay,
					checked: autoplay,
					run: () => editor.setSelectionAutoplay(!autoplay),
				}
			: null,
		MENU_SEPARATOR,
		onCopy
			? {
					id: "copy",
					label: m.board_copy({}, { locale }),
					icon: ClipboardCopy,
					run: onCopy,
				}
			: null,
		mutable
			? {
					id: "duplicate",
					label: m.board_duplicate({}, { locale }),
					icon: Copy,
					run: () => editor.duplicateSelection(),
				}
			: null,
		mutable && editor.canFillFrame
			? {
					id: "fill-frame",
					label: m.board_fill_frame({}, { locale }),
					icon: Maximize,
					run: () => editor.fillFrame(),
				}
			: null,
		onExport
			? {
					id: "export",
					label: m.board_export_ellipsis({}, { locale }),
					icon: Download,
					run: onExport,
				}
			: null,
		MENU_SEPARATOR,
		mutable
			? {
					id: "bring-front",
					label: m.board_bring_front({}, { locale }),
					icon: ArrowUpToLine,
					run: () => editor.bringToFront(),
				}
			: null,
		mutable
			? {
					id: "send-back",
					label: m.board_send_back({}, { locale }),
					icon: ArrowDownToLine,
					run: () => editor.sendToBack(),
				}
			: null,
		MENU_SEPARATOR,
		editable
			? {
					id: "lock",
					label: locked
						? m.board_unlock({}, { locale })
						: m.board_lock({}, { locale }),
					icon: locked ? LockOpen : Lock,
					run: () => editor.toggleSelectionLock(),
				}
			: null,
		MENU_SEPARATOR,
		mutable
			? {
					id: "delete",
					label: m.board_delete({}, { locale }),
					icon: Trash2,
					danger: true,
					run: () => editor.deleteSelection(),
				}
			: null,
	];
});

const canvasEntries = $derived<MenuEntries>([
	onAddLink
		? {
				id: "add-link",
				label: m.board_add_link({}, { locale }),
				icon: Link,
				run: onAddLink,
			}
		: null,
	MENU_SEPARATOR,
	{
		id: "select-all",
		label: m.board_select_all({}, { locale }),
		icon: BoxSelect,
		run: () => editor.selectAll(),
	},
	{
		id: "zoom-fit",
		label: m.board_zoom_fit({}, { locale }),
		icon: LocateFixed,
		run: () => editor.fitView(),
	},
	lockedIds.length > 0
		? {
				id: "unlock-all",
				label: m.board_unlock_all({}, { locale }),
				icon: LockOpen,
				run: unlockAll,
			}
		: null,
	MENU_SEPARATOR,
	onAppearance
		? {
				id: "appearance",
				label: m.board_appearance({}, { locale }),
				icon: Palette,
				run: onAppearance,
			}
		: null,
	onAnimate
		? {
				id: "animate",
				label: m.board_animate({}, { locale }),
				icon: Clapperboard,
				run: onAnimate,
			}
		: null,
	onReplay
		? {
				id: "replay",
				label: m.board_replay({}, { locale }),
				icon: History,
				run: onReplay,
			}
		: null,
	MENU_SEPARATOR,
	onExport
		? {
				id: "export",
				label: m.board_export_ellipsis({}, { locale }),
				icon: Download,
				run: onExport,
			}
		: null,
	onCopyLink
		? {
				id: "copy-view-link",
				label: m.board_copy_view_link({}, { locale }),
				icon: Link2,
				run: onCopyLink,
			}
		: null,
]);
</script>

{#snippet reactions()}
	{#if onReact}
		<div class="ctx-reactions" role="group" aria-label={m.board_react({}, { locale })}>
			{#each BOARD_REACTIONS as reaction (reaction)}
				{@const Icon = REACTION_ICONS[reaction]}
				{@const label = REACTION_LABELS[reaction]({}, { locale })}
				<button
					type="button"
					class="ctx-reaction"
					title={label}
					aria-label={label}
					onclick={() => { onReact(reaction); onClose(); }}
				>
					<Icon class="h-4 w-4" />
				</button>
			{/each}
		</div>
	{/if}
{/snippet}

<ContextMenu open point={position} {sheet} items={hasSelection ? itemEntries : canvasEntries} header={reactions} {onClose} />

<style>
	.ctx-reactions {
		display: flex;
		justify-content: space-between;
		gap: 2px;
		margin-bottom: 4px;
		border-bottom: 1px solid var(--border-subtle);
		padding: 0 2px 4px;
	}

	.ctx-reaction {
		display: grid;
		width: 32px;
		height: 32px;
		place-items: center;
		border-radius: 8px;
		color: var(--text-secondary);
		transition:
			background-color 100ms ease,
			color 100ms ease,
			scale 120ms var(--ease-out);
	}

	.ctx-reaction:active {
		scale: 0.9;
	}

	@media (hover: hover) {
		.ctx-reaction:hover {
			background: var(--bg-hover);
			color: var(--text-primary);
		}
	}

	:global([data-sheet]) .ctx-reaction {
		width: 44px;
		height: 44px;
	}
</style>
