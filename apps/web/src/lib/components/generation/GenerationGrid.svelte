<script lang="ts">
import type {
	GenerationOutputType,
	GenerationTaskOutput,
	GenerationTaskView,
} from "@neta-art/cohub";
import { SvelteSet } from "svelte/reactivity";
import { inScrollView } from "#lib/actions/in-scroll-view.ts";
import { mediaLightbox } from "#lib/components/media-lightbox.ts";
import { screenVariantSize } from "#lib/media/media-info.ts";
import GenerationTile from "./GenerationTile.svelte";
import { generationMediaItem } from "./generation-media.ts";

type Props = {
	tasks: GenerationTaskView[];
	/** Queued, running, and failed tasks show only without a type filter. */
	typeFilter?: GenerationOutputType | "all";
	draggable?: boolean;
	resolveSource?: (
		task: GenerationTaskView,
		output: GenerationTaskOutput,
	) => Promise<string | null>;
	onDragStart?: (event: DragEvent, task: GenerationTaskView) => void;
	onOpenTask: (taskRunId: string) => void;
};

const {
	tasks,
	typeFilter = "all",
	draggable = true,
	resolveSource,
	onDragStart,
	onOpenTask,
}: Props = $props();

const MIN_TILE_PX = 88;
const GAP_PX = 4;
/** Rows per virtualized chunk; offscreen chunks keep only their height. */
const CHUNK_ROWS = 6;

type GridItem = {
	key: string;
	task: GenerationTaskView;
	output: GenerationTaskOutput | null;
};

const items = $derived.by(() =>
	tasks.flatMap((task): GridItem[] => {
		if (task.status !== "completed") {
			return typeFilter === "all" ? [{ key: task.id, task, output: null }] : [];
		}
		return task.outputs
			.filter((output) => typeFilter === "all" || output.type === typeFilter)
			.map((output) => ({ key: `${task.id}:${output.index}`, task, output }));
	}),
);

type MediaGridItem = GridItem & { output: GenerationTaskOutput };

function isMedia(item: GridItem): item is MediaGridItem {
	return item.output !== null;
}

/** Media opens in one gallery that follows the grid order and filter. */
function activate(item: MediaGridItem) {
	const gallery = items.filter(isMedia);
	mediaLightbox.show(
		gallery.map(({ task, output }) =>
			generationMediaItem(task, output, {
				resolveSource: resolveSource
					? () => resolveSource(task, output)
					: undefined,
				onDetails: () => onOpenTask(task.id),
			}),
		),
		gallery.indexOf(item),
	);
}

// Geometry mirrors `repeat(auto-fill, minmax(MIN_TILE_PX, 1fr))`, so a
// placeholder chunk is exactly as tall as the tiles it stands in for.
let width = $state(0);
const columns = $derived(
	Math.max(1, Math.floor((width + GAP_PX) / (MIN_TILE_PX + GAP_PX))),
);
const tilePx = $derived(
	width > 0 ? (width - GAP_PX * (columns - 1)) / columns : MIN_TILE_PX,
);
const previewSize = $derived(screenVariantSize(tilePx));
const chunks = $derived.by(() => {
	const size = columns * CHUNK_ROWS;
	return Array.from({ length: Math.ceil(items.length / size) }, (_, index) =>
		items.slice(index * size, (index + 1) * size),
	);
});
const visibleChunks = new SvelteSet<number>();

function chunkHeight(count: number) {
	const rows = Math.ceil(count / columns);
	return rows * tilePx + (rows - 1) * GAP_PX;
}

function trackChunk(index: number) {
	return (visible: boolean) => {
		if (visible) visibleChunks.add(index);
		else visibleChunks.delete(index);
	};
}
</script>

{#if items.length > 0}
	<div class="flex flex-col gap-1" bind:clientWidth={width}>
		{#each chunks as chunk, index (index)}
			<!-- The first two chunks always paint, so first paint never flashes empty. -->
			{@const painted = index < 2 || visibleChunks.has(index)}
			<div
				class="generation-grid"
				style:grid-template-columns={`repeat(auto-fill, minmax(${MIN_TILE_PX}px, 1fr))`}
				style:height={painted ? undefined : `${chunkHeight(chunk.length)}px`}
				use:inScrollView={trackChunk(index)}
			>
				{#if painted}
					{#each chunk as item (item.key)}
						<GenerationTile
							task={item.task}
							output={item.output}
							{previewSize}
							draggable={draggable && Boolean(onDragStart)}
							onActivate={() => isMedia(item) && activate(item)}
							onOpenTask={() => onOpenTask(item.task.id)}
							onDragStart={(event) => onDragStart?.(event, item.task)}
						/>
					{/each}
				{/if}
			</div>
		{/each}
	</div>
{/if}

<style>
	.generation-grid {
		display: grid;
		gap: 4px;
	}
</style>
