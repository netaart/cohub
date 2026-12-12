<script lang="ts">
import type { PublicGenerationDeclaration } from "@cohub/protocol/generation";
import type { SessionTurnRecord } from "@cohub/protocol/model";
import type { GenerationTaskOutput } from "@neta-art/cohub";
import {
	AlertCircle,
	ImagePlus,
	Info,
	PencilLine,
	Repeat2,
	RotateCcw,
} from "lucide-svelte";
import { clock } from "#lib/clock.svelte.ts";
import AudioPlayer from "#lib/components/AudioPlayer.svelte";
import {
	type MediaAction,
	mediaLightbox,
} from "#lib/components/media-lightbox.ts";
import { saveFile } from "#lib/downloads.svelte.ts";
import { formatDurationMs, formatElapsed } from "#lib/format-duration.ts";
import { generationAspectRatio } from "#lib/generation/generation-input.ts";
import { resolveGenerationOutputSource } from "#lib/generation/generation-output-source.ts";
import {
	type ChatGenerationActions,
	generationTurnView,
} from "#lib/generation/generation-turn.ts";
import { getGenerationCostPresentation } from "#lib/generation-cost.ts";
import { generationCategoryKey } from "#lib/generation-model-catalog.ts";
import { getLocale } from "#lib/i18n/locale.svelte.ts";
import { screenVariantSize } from "#lib/media/media-info.ts";
import { mediaFilename } from "#lib/media-download.ts";
import { m } from "#lib/paraglide/messages.js";
import GenerationTile from "./GenerationTile.svelte";
import { generationMediaItem } from "./generation-media.ts";

const {
	turn,
	model = null,
	actions,
}: {
	turn: SessionTurnRecord;
	model?: PublicGenerationDeclaration | null;
	actions?: ChatGenerationActions;
} = $props();

const GAP_PX = 4;
const AUDIO_WIDTH = "min(100%, 26rem)";
const COUNT_NAMES = ["n", "num_images", "num_outputs"];

const locale = $derived(getLocale());
const view = $derived(generationTurnView(turn));
const task = $derived(view.task);
const terminal = $derived(
	task.status === "completed" || task.status === "failed",
);
const audioModel = $derived(
	model !== null && generationCategoryKey(model) === "audio",
);
const requestedAspect = $derived(
	generationAspectRatio(model ?? {}, view.request.parameters) ?? 1,
);

function requestedCount() {
	for (const name of COUNT_NAMES) {
		const value =
			view.request.parameters[name] ?? model?.parameters?.[name]?.default;
		if (typeof value === "number" && value >= 1)
			return Math.min(Math.round(value), 9);
	}
	return 1;
}

function outputAspect(output: GenerationTaskOutput) {
	return output.width && output.height
		? output.width / output.height
		: requestedAspect;
}

type Slot = {
	key: string;
	output: GenerationTaskOutput | null;
	aspect: number;
};

const audioOutputs = $derived(
	task.status === "completed"
		? task.outputs.filter((output) => output.type === "audio" && output.url)
		: [],
);
const pendingAudio = $derived(terminal || !audioModel ? 0 : requestedCount());
const elapsed = $derived.by(() => {
	if (pendingAudio === 0) return "";
	const startedAt = Date.parse(task.startedAt ?? task.createdAt);
	return Number.isFinite(startedAt) ? formatElapsed(clock.now - startedAt) : "";
});

const slots = $derived.by((): Slot[] => {
	if (task.status === "failed" || pendingAudio > 0) return [];
	if (task.status === "completed")
		return task.outputs
			.filter((output) => !audioOutputs.includes(output))
			.map((output) => ({
				key: String(output.index),
				output,
				aspect: outputAspect(output),
			}));
	return Array.from({ length: requestedCount() }, (_, index) => ({
		key: `pending:${index}`,
		output: null,
		aspect: requestedAspect,
	}));
});
const columns = $derived(slots.length > 1 ? 2 : 1);
const width = $derived.by(() => {
	const aspect = slots[0]?.aspect ?? 1;
	return columns === 1
		? `min(100%, 26rem, ${(28 * aspect).toFixed(2)}rem)`
		: `min(100%, 32rem, ${(40 * aspect).toFixed(2)}rem)`;
});
let measuredWidth = $state(0);
const previewSize = $derived(
	screenVariantSize(
		measuredWidth > 0
			? (measuredWidth - GAP_PX * (columns - 1)) / columns
			: 240,
	),
);

const imageUrls = $derived(
	task.outputs.flatMap((output) =>
		output.type === "image" && output.url ? [output.url] : [],
	),
);
const facts = $derived(
	[
		turn.durationMs ? formatDurationMs(turn.durationMs, locale) : null,
		getGenerationCostPresentation(
			{ usage: turn.finalUsage, generation: turn.meta?.generation },
			locale,
		)?.label,
	]
		.filter(Boolean)
		.join(" · "),
);
const openTask = $derived(
	actions && view.taskId
		? () => actions.openTask(view.taskId as string)
		: undefined,
);

function outputActions(output: GenerationTaskOutput): MediaAction[] {
	if (!actions) return [];
	const list: MediaAction[] = [
		{
			label: m.generation_edit_rerun({}, { locale }),
			icon: PencilLine,
			run: () => actions.reuse(view),
		},
	];
	const url = output.url;
	if (output.type === "image" && url)
		list.push({
			label: m.generation_use_reference({}, { locale }),
			icon: ImagePlus,
			run: () => actions.useAsReference([url]),
		});
	return list;
}

function downloadAudio(output: GenerationTaskOutput) {
	const url = output.url;
	if (!url) return;
	const mimeType = output.mimeType ?? undefined;
	void saveFile({
		key: url,
		name: mediaFilename({ type: "audio", src: url, mimeType }),
		mimeType,
		source: () => ({ kind: "url", url }),
	});
}

function activate(output: GenerationTaskOutput) {
	const subtitle = [model?.title ?? task.model, facts]
		.filter(Boolean)
		.join(" · ");
	const taskId = view.taskId;
	mediaLightbox.show(
		task.outputs.map((item) =>
			generationMediaItem(task, item, {
				resolveSource: taskId
					? () => resolveGenerationOutputSource(taskId, item.index)
					: undefined,
				subtitle,
				actions: outputActions(item),
				onDetails: openTask,
			}),
		),
		task.outputs.indexOf(output),
	);
}
</script>

<div class="flex flex-col items-start gap-1.5 px-[var(--chat-msg-inset)]">
	{#if task.status === "failed"}
		<div class="failure" role="status">
			<AlertCircle class="mt-0.5 h-3.5 w-3.5 shrink-0 text-error-soft" />
			<span class="min-w-0 break-words">{task.errorMessage ?? m.generation_failed({}, { locale })}</span>
		</div>
	{:else}
	{#if audioOutputs.length > 0 || pendingAudio > 0}
		<div class="flex flex-col gap-1.5" style:width={AUDIO_WIDTH}>
			{#each audioOutputs as output (output.index)}
				<AudioPlayer src={output.url ?? ""} title={output.title ?? view.request.prompt} onDownload={() => downloadAudio(output)} />
			{/each}
			{#each { length: pendingAudio }, index (index)}
				<div class="audio-pending" role="status">
					{#if index === 0}
						<span class="status-dot" class:status-dot--running={task.status === "running"}></span>
						<span>{task.status === "pending" ? m.generation_status_queued({}, { locale }) : m.generation_status_running({}, { locale })}</span>
						<span class="ml-auto font-mono tabular-nums text-text-placeholder">{elapsed}</span>
					{/if}
				</div>
			{/each}
		</div>
	{/if}
	{#if slots.length > 0}
		<div
			class="outputs"
			style:width
			style:grid-template-columns={`repeat(${columns}, minmax(0, 1fr))`}
			bind:clientWidth={measuredWidth}
		>
			{#each slots as slot, index (slot.key)}
				<GenerationTile
					{task}
					output={slot.output}
					aspect={slot.aspect}
					{previewSize}
					detail=""
					quiet={index > 0}
					onActivate={() => slot.output && activate(slot.output)}
					onOpenTask={slot.output || index > 0 ? undefined : openTask}
				/>
			{/each}
		</div>
	{:else if view.resultText && audioOutputs.length === 0}
		<p class="max-w-[var(--chat-user-message-max-width)] whitespace-pre-wrap break-words text-[14px] leading-[1.7] text-text-primary">{view.resultText}</p>
	{/if}
	{/if}

	{#if terminal && (actions || facts)}
		<div class="flex max-w-full items-center gap-0.5 text-[11px] text-text-tertiary" style:min-width={slots.length > 0 ? width : audioOutputs.length > 0 ? AUDIO_WIDTH : undefined}>
			{#if actions}
				{#if task.status === "failed"}
					<button type="button" class="action" onclick={() => actions.retry(view)}>
						<RotateCcw class="h-3.5 w-3.5" />{m.common_retry({}, { locale })}
					</button>
				{:else}
					<button type="button" class="action" onclick={() => actions.retry(view)}>
						<Repeat2 class="h-3.5 w-3.5" />{m.generation_run_again({}, { locale })}
					</button>
				{/if}
				<button type="button" class="action" onclick={() => actions.reuse(view)}>
					<PencilLine class="h-3.5 w-3.5" />{m.generation_edit_rerun({}, { locale })}
				</button>
				{#if imageUrls.length > 0}
					<button
						type="button"
						class="action"
						title={m.generation_use_reference({}, { locale })}
						aria-label={m.generation_use_reference({}, { locale })}
						onclick={() => actions.useAsReference(imageUrls)}
					>
						<ImagePlus class="h-3.5 w-3.5" />
					</button>
				{/if}
				{#if openTask}
					<button
						type="button"
						class="action"
						title={m.generation_task_details({}, { locale })}
						aria-label={m.generation_task_details({}, { locale })}
						onclick={openTask}
					>
						<Info class="h-3.5 w-3.5" />
					</button>
				{/if}
			{/if}
			{#if facts}
				<span class="ml-auto shrink-0 pl-2 tabular-nums text-text-placeholder">{facts}</span>
			{/if}
		</div>
	{/if}
</div>

<style>
	.outputs {
		display: grid;
		gap: 4px;
		align-items: start;
		border-radius: 12px;
		overflow: hidden;
	}

	.audio-pending {
		display: flex;
		height: 105px;
		align-items: center;
		gap: 6px;
		border: 1px solid var(--border-subtle);
		border-radius: 0.75rem;
		background: var(--bg-surface);
		padding: 0 0.875rem;
		font-size: 11px;
		color: var(--text-secondary);
	}

	.status-dot {
		height: 6px;
		width: 6px;
		border-radius: 999px;
		background: var(--text-placeholder);
	}

	.status-dot--running {
		background: var(--brand);
		animation: pulse 1.4s ease-in-out infinite;
	}

	@keyframes pulse {
		50% {
			opacity: 0.35;
		}
	}

	.failure {
		display: flex;
		max-width: var(--chat-user-message-max-width);
		gap: 6px;
		border-radius: 12px;
		background: color-mix(in srgb, var(--color-error-bg) 60%, var(--bg-elevated));
		padding: 8px 12px;
		font-size: 13px;
		line-height: 1.55;
		color: var(--text-secondary);
	}

	.action {
		display: inline-flex;
		height: 26px;
		flex-shrink: 0;
		align-items: center;
		gap: 4px;
		border-radius: 7px;
		padding: 0 7px;
		transition: color 100ms ease, background-color 100ms ease;
	}

	.action:hover {
		background: var(--bg-hover);
		color: var(--text-primary);
	}

	.action:focus-visible {
		outline: none;
		box-shadow: 0 0 0 1px color-mix(in srgb, var(--brand) 40%, transparent);
	}
</style>
