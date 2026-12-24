<script lang="ts">
import type { GenerationTaskOutput, GenerationTaskView } from "@neta-art/cohub";
import {
	cachedMediaInfo,
	loadMediaInfo,
	type MediaInfo,
	type MediaVariantSize,
	mediaPreviewCandidates,
} from "@neta-art/cohub/media";
import { AlertCircle, Box, Check, Info, Play, RotateCcw } from "lucide-svelte";
import { clock } from "#lib/clock.svelte.ts";
import EntityIcon from "#lib/components/EntityIcon.svelte";
import ModelStillImage from "#lib/components/ModelStillImage.svelte";
import { formatElapsed } from "#lib/format-duration.ts";
import { getLocale } from "#lib/i18n/locale.svelte.ts";
import { remoteModelSource } from "#lib/model3d/remote-source.ts";
import { m } from "#lib/paraglide/messages.js";
import MediaImage from "#lib/resource-kit/MediaImage.svelte";

type Props = {
	task: GenerationTaskView;
	output: GenerationTaskOutput | null;
	/** Preview variant for this tile's rendered size. */
	previewSize: MediaVariantSize;
	aspect?: number;
	draggable?: boolean;
	detail?: string;
	quiet?: boolean;
	onActivate: () => void;
	onOpenTask?: () => void;
	onRetry?: () => void;
	onDragStart?: (event: DragEvent) => void;
};

const {
	task,
	output,
	previewSize,
	aspect,
	draggable = false,
	detail,
	quiet = false,
	onActivate,
	onOpenTask,
	onRetry,
	onDragStart,
}: Props = $props();

const locale = $derived(getLocale());

const tileKind = $derived(
	output
		? "output"
		: task.status === "failed"
			? "failed"
			: task.status === "completed"
				? "done"
				: "active",
);
const statusLabel = $derived(
	task.status === "pending"
		? m.generation_status_queued({}, { locale })
		: m.generation_status_running({}, { locale }),
);
const elapsed = $derived.by(() => {
	if (tileKind !== "active") return "";
	const startedAt = Date.parse(task.startedAt ?? task.createdAt);
	return Number.isFinite(startedAt) ? formatElapsed(clock.now - startedAt) : "";
});
const label = $derived([task.prompt, task.model].filter(Boolean).join(" · "));
const modelSource = $derived(
	output?.type === "3d" && output.url
		? remoteModelSource({ url: output.url, mimeType: output.mimeType })
		: null,
);
const audioName = $derived(output?.title || label);
const surfaceLabel = $derived(
	output?.type === "audio"
		? audioName
			? m.generation_play_audio_named({ title: audioName }, { locale })
			: m.generation_play_audio({}, { locale })
		: output?.type === "3d"
			? [m.model3d_view({}, { locale }), modelSource?.name ?? label]
					.filter(Boolean)
					.join(" · ")
			: label || statusLabel,
);

// Tiles mount only near the viewport, so probing here stays bounded.
const videoUrl = $derived(output?.type === "video" ? output.url : null);
let probed = $state<MediaInfo | undefined>();
$effect(() => {
	const url = videoUrl;
	const cached = url ? cachedMediaInfo(url) : undefined;
	probed = cached;
	if (!url || cached) return;
	let live = true;
	void loadMediaInfo(url, "video").then((info) => {
		if (live) probed = info;
	});
	return () => {
		live = false;
	};
});
const candidates = $derived(
	output
		? mediaPreviewCandidates(
				{
					type: output.type,
					url: output.url,
					previewUrl: output.previewUrl,
					width: output.width,
					height: output.height,
				},
				{ size: previewSize, fit: "cover" },
				probed,
			)
		: [],
);
const durationMs = $derived(output?.durationMs ?? probed?.durationMs);
</script>

<div class="tile group" class:tile--failed={tileKind === "failed"} style:aspect-ratio={aspect}>
	<svelte:element
		this={tileKind === "output" ? "button" : "div"}
		type={tileKind === "output" ? "button" : undefined}
		class="tile-surface"
		class:tile-surface--static={tileKind !== "output"}
		title={tileKind === "failed" && task.errorMessage
			? `${task.errorMessage}\n${label}`
			: output?.type === "3d" ? surfaceLabel : label}
		aria-label={tileKind === "output" ? surfaceLabel : undefined}
		draggable={draggable && tileKind === "output"}
		ondragstart={onDragStart}
		onclick={tileKind === "output" ? onActivate : undefined}
		role={tileKind === "output" ? undefined : "img"}
	>
		{#if tileKind === "active"}
			<span class="tile-placeholder">
				<span class="line-clamp-2 text-[11px] leading-4 text-text-tertiary">{detail ?? task.prompt ?? task.model ?? ""}</span>
				{#if !quiet}
					<span class="mt-auto flex items-center gap-1.5 text-[10px] leading-4 text-text-secondary">
						<span class="status-dot" class:status-dot--running={task.status === "running"}></span>
						<span class="truncate">{statusLabel}</span>
					</span>
					<span class="font-mono text-[10px] leading-4 tabular-nums text-text-placeholder">{elapsed}</span>
				{/if}
				{#if task.status === "running"}
					<span class="progress-track" aria-hidden="true"><span class="progress-bar"></span></span>
				{/if}
			</span>
		{:else if tileKind === "failed"}
			<span class="tile-placeholder">
				<span class="flex items-center gap-1 text-[10px] font-medium text-error-soft">
					<AlertCircle class="h-3 w-3 shrink-0" />
					{m.generation_status_failed({}, { locale })}
				</span>
				<span class="mt-1 line-clamp-3 text-[11px] leading-4 text-text-tertiary">{task.errorMessage ?? task.prompt ?? ""}</span>
			</span>
		{:else if tileKind === "done"}
			<span class="tile-placeholder">
				<span class="flex items-center gap-1 text-[10px] font-medium text-text-secondary">
					<Check class="h-3 w-3 shrink-0" />
					{m.task_status_completed({}, { locale })}
				</span>
				<span class="mt-1 line-clamp-4 text-[11px] leading-4 text-text-tertiary">{detail ?? task.prompt ?? ""}</span>
			</span>
		{:else}
			<MediaImage {candidates} alt={task.prompt ?? ""} class="tile-media">
				{#snippet fallback()}
					{#if output?.type === "3d"}
						<ModelStillImage source={modelSource} alt={task.prompt ?? ""} class="tile-media tile-media--model" placeholderClass="flex h-full w-full items-center justify-center text-text-placeholder">
							{#snippet fallback()}
								<span class="flex min-w-0 flex-col items-center gap-1.5 px-2 text-text-secondary">
									<Box class="h-5 w-5" strokeWidth={1.5} />
									<span class="max-w-full truncate text-[11px]">{modelSource?.name ?? output.title ?? m.model3d_view({}, { locale })}</span>
								</span>
							{/snippet}
						</ModelStillImage>
					{:else}
						<span class="tile-placeholder items-center justify-center text-text-placeholder">
							{#if output?.type === "audio"}
								<EntityIcon name="audio" class="h-5 w-5" />
							{:else if output?.type === "video"}
								<EntityIcon name="video" class="h-5 w-5" />
							{:else}
								<EntityIcon name="image" class="h-5 w-5" />
							{/if}
						</span>
					{/if}
				{/snippet}
			</MediaImage>
		{/if}

		{#if output?.type === "3d"}
			<span class="tile-badge tile-badge--surface"><Box class="h-3 w-3" /></span>
		{:else if output?.type === "video" || output?.type === "audio"}
			<span class="tile-badge"><Play class="h-3 w-3" /></span>
			{#if durationMs}
				<span class="tile-duration">{formatElapsed(durationMs)}</span>
			{/if}
		{/if}
	</svelte:element>

	{#if tileKind !== "output" && (onOpenTask || (tileKind === "failed" && onRetry))}
		<div class="tile-actions">
			{#if tileKind === "failed" && onRetry}
				<button type="button" class="tile-action" title={m.common_retry({}, { locale })} aria-label={m.common_retry({}, { locale })} onclick={onRetry}>
					<RotateCcw class="h-3 w-3" />
				</button>
			{/if}
			{#if onOpenTask}
				<button type="button" class="tile-action" title={m.generation_task_details({}, { locale })} aria-label={m.generation_task_details({}, { locale })} onclick={onOpenTask}>
					<Info class="h-3 w-3" />
				</button>
			{/if}
		</div>
	{/if}
</div>

<style>
	.tile {
		position: relative;
		aspect-ratio: 1;
		min-width: 0;
		border-radius: 6px;
		background: var(--bg-elevated);
		overflow: hidden;
	}

	.tile--failed {
		background: color-mix(in srgb, var(--color-error-bg) 60%, var(--bg-elevated));
	}

	.tile-surface {
		display: block;
		width: 100%;
		height: 100%;
		cursor: pointer;
		text-align: left;
	}

	.tile-surface--static {
		cursor: default;
	}

	.tile-surface:focus-visible {
		outline: 2px solid color-mix(in srgb, var(--brand) 50%, transparent);
		outline-offset: -2px;
		border-radius: 6px;
	}

	.tile-surface :global(.tile-media) {
		width: 100%;
		height: 100%;
		object-fit: cover;
		transition: opacity 160ms ease;
	}

	.tile-surface :global(.tile-media--model) {
		object-fit: contain;
	}

	.tile-surface:hover :global(.tile-media) {
		opacity: 0.92;
	}

	.tile-placeholder {
		position: relative;
		display: flex;
		height: 100%;
		flex-direction: column;
		padding: 8px;
	}

	.tile-badge {
		position: absolute;
		left: 6px;
		bottom: 6px;
		display: inline-flex;
		height: 20px;
		width: 20px;
		align-items: center;
		justify-content: center;
		border-radius: 999px;
		background: var(--overlay-control-bg);
		color: var(--overlay-control-text);
		pointer-events: none;
	}

	.tile-badge--surface {
		background: color-mix(in srgb, var(--bg-primary) 82%, transparent);
		color: var(--text-secondary);
	}

	.tile-duration {
		position: absolute;
		right: 6px;
		bottom: 6px;
		border-radius: 4px;
		background: var(--overlay-control-bg);
		padding: 0 4px;
		font-family: var(--font-mono);
		font-size: 10px;
		line-height: 16px;
		font-variant-numeric: tabular-nums;
		color: var(--overlay-control-text);
		pointer-events: none;
	}

	.tile-actions {
		position: absolute;
		top: 4px;
		right: 4px;
		display: flex;
		gap: 2px;
		opacity: 0;
		transition: opacity 120ms ease;
	}

	.tile:hover .tile-actions,
	.tile:focus-within .tile-actions {
		opacity: 1;
	}

	@media (hover: none) {
		.tile-actions {
			opacity: 1;
		}
	}

	.tile-action {
		display: inline-flex;
		height: 22px;
		width: 22px;
		align-items: center;
		justify-content: center;
		border-radius: 5px;
		background: color-mix(in srgb, var(--bg-primary) 82%, transparent);
		color: var(--text-secondary);
		transition: color 100ms ease, background-color 100ms ease;
	}

	.tile-action:hover {
		background: var(--bg-primary);
		color: var(--text-primary);
	}

	.status-dot {
		height: 6px;
		width: 6px;
		flex-shrink: 0;
		border-radius: 999px;
		background: var(--text-placeholder);
	}

	.status-dot--running {
		background: var(--brand);
	}

	.progress-track {
		position: absolute;
		left: 0;
		right: 0;
		bottom: 0;
		height: 2px;
		overflow: hidden;
		background: color-mix(in srgb, var(--brand) 12%, transparent);
	}

	.progress-bar {
		display: block;
		height: 100%;
		width: 40%;
		background: var(--brand);
		animation: tile-progress 1.6s cubic-bezier(0.4, 0, 0.2, 1) infinite;
	}

	@keyframes tile-progress {
		from {
			transform: translateX(-100%);
		}
		to {
			transform: translateX(250%);
		}
	}

	@media (prefers-reduced-motion: reduce) {
		.progress-bar {
			width: 100%;
			animation: none;
			opacity: 0.5;
		}
	}
</style>
