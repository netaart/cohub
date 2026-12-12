<script lang="ts">
import type {
	GenerationOutputType,
	GenerationTaskOutput,
	GenerationTaskView,
} from "@neta-art/cohub";
import { SvelteSet } from "svelte/reactivity";
import { inScrollView } from "#lib/actions/in-scroll-view.ts";
import {
	type MediaAction,
	type MediaItem,
	mediaLightbox,
} from "#lib/components/media-lightbox.ts";
import {
	clipMediaTitle,
	durableMediaUrl,
} from "#lib/media/media-ask.svelte.ts";
import { screenVariantSize } from "#lib/media/media-info.ts";
import GenerationTile from "./GenerationTile.svelte";

type Props = {
	tasks: GenerationTaskView[];
	/** Queued, running, and failed tasks show only without a type filter. */
	typeFilter?: GenerationOutputType | "all";
	showEmpty?: boolean;
	tileDetail?: (task: GenerationTaskView) => string | undefined;
	keyOf?: (task: GenerationTaskView) => string;
	minTilePx?: number;
	anchor?: "start" | "end";
	draggable?: boolean;
	resolveSource?: (
		task: GenerationTaskView,
		output: GenerationTaskOutput,
	) => Promise<string | null>;
	onDragStart?: (event: DragEvent, task: GenerationTaskView) => void;
	mediaActions?: (
		task: GenerationTaskView,
		output: GenerationTaskOutput,
	) => MediaAction[];
	mediaSubtitle?: (task: GenerationTaskView) => string | undefined;
	tileAttributes?: (
		task: GenerationTaskView,
		output: GenerationTaskOutput | null,
	) => Record<string, string | undefined>;
	canOpenTask?: (task: GenerationTaskView) => boolean;
	onOpenTask: (taskRunId: string) => void;
	onRetry?: (task: GenerationTaskView) => void;
};

const {
	tasks,
	typeFilter = "all",
	showEmpty = false,
	tileDetail,
	keyOf = (task) => task.id,
	minTilePx = 88,
	anchor = "start",
	draggable = true,
	resolveSource,
	onDragStart,
	mediaActions,
	mediaSubtitle = (task) => task.model ?? undefined,
	tileAttributes,
	canOpenTask = () => true,
	onOpenTask,
	onRetry,
}: Props = $props();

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
		const key = keyOf(task);
		if (
			task.status !== "completed" ||
			(showEmpty && task.outputs.length === 0)
		) {
			return typeFilter === "all" ? [{ key, task, output: null }] : [];
		}
		return task.outputs
			.filter((output) => typeFilter === "all" || output.type === typeFilter)
			.map((output) => ({ key: `${key}:${output.index}`, task, output }));
	}),
);

type MediaGridItem = GridItem & { output: GenerationTaskOutput };

function isMedia(item: GridItem): item is MediaGridItem {
	return item.output !== null;
}

function mediaItem(item: MediaGridItem): MediaItem {
	const { task, output } = item;
	const url = output.type === "image" ? durableMediaUrl(output.url) : undefined;
	const title =
		output.title ?? (task.prompt ? clipMediaTitle(task.prompt) : undefined);
	const actions = mediaActions?.(task, output);
	return {
		type: output.type,
		src: output.url ?? undefined,
		resolve:
			output.url || !resolveSource
				? undefined
				: () => resolveSource(task, output),
		alt: output.title ?? task.prompt ?? undefined,
		poster: output.previewUrl ?? undefined,
		title: task.prompt ?? undefined,
		subtitle: mediaSubtitle(task),
		mimeType: output.mimeType ?? undefined,
		width: output.width ?? undefined,
		height: output.height ?? undefined,
		...(canOpenTask(task) ? { onDetails: () => onOpenTask(task.id) } : {}),
		...(actions?.length ? { actions } : {}),
		...(url ? { ref: { url, ...(title ? { title } : {}) } } : {}),
	};
}

/** Media opens in one gallery that follows the grid order and filter. */
function activate(item: GridItem) {
	if (!isMedia(item)) {
		if (canOpenTask(item.task)) onOpenTask(item.task.id);
		return;
	}
	const gallery = items.filter(isMedia);
	mediaLightbox.show(gallery.map(mediaItem), gallery.indexOf(item));
}

// Geometry mirrors `repeat(auto-fill, minmax(minTilePx, 1fr))`, so a
// placeholder chunk is exactly as tall as the tiles it stands in for.
let width = $state(0);
const columns = $derived(
	Math.max(1, Math.floor((width + GAP_PX) / (minTilePx + GAP_PX))),
);
const tilePx = $derived(
	width > 0 ? (width - GAP_PX * (columns - 1)) / columns : minTilePx,
);
const previewSize = $derived(screenVariantSize(tilePx));
const chunks = $derived.by(() => {
	const size = columns * CHUNK_ROWS;
	return Array.from({ length: Math.ceil(items.length / size) }, (_, index) =>
		items.slice(index * size, (index + 1) * size),
	);
});
const visibleChunks = new SvelteSet<number>();
// The anchored edge and its neighbor always paint, so first paint and appends
// never flash empty before the observer reports.
const pinnedChunks = $derived(
	anchor === "end" ? [chunks.length - 1, chunks.length - 2] : [0, 1],
);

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
			{@const painted = pinnedChunks.includes(index) || visibleChunks.has(index)}
			<div
				class="generation-grid"
				style:grid-template-columns={`repeat(auto-fill, minmax(${minTilePx}px, 1fr))`}
				style:height={painted ? undefined : `${chunkHeight(chunk.length)}px`}
				use:inScrollView={trackChunk(index)}
			>
				{#if !painted && tileAttributes}
					{#each chunk as item, itemIndex (item.key)}
						{@const attributes = tileAttributes(item.task, item.output)}
						{#if Object.keys(attributes).length > 0}
							<span
								class="tile-anchor"
								style:top={`${Math.floor(itemIndex / columns) * (tilePx + GAP_PX)}px`}
								style:height={`${tilePx}px`}
								{...attributes}
							></span>
						{/if}
					{/each}
				{:else if painted}
					{#each chunk as item (item.key)}
						<GenerationTile
							task={item.task}
							output={item.output}
							{previewSize}
							draggable={draggable && Boolean(onDragStart)}
							attributes={tileAttributes?.(item.task, item.output)}
							detail={item.output ? undefined : tileDetail?.(item.task)}
							onActivate={() => activate(item)}
							onOpenTask={canOpenTask(item.task) ? () => onOpenTask(item.task.id) : undefined}
							onRetry={onRetry ? () => onRetry(item.task) : undefined}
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
		position: relative;
		display: grid;
		gap: 4px;
	}

	.tile-anchor {
		position: absolute;
		left: 0;
		width: 0;
		pointer-events: none;
	}
</style>
