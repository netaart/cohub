<script lang="ts">
import type { PublicGenerationDeclaration } from "@cohub/protocol/generation";
import { canForkTurn, type SessionTurnRecord } from "@cohub/protocol/model";
import {
	type GenerationTaskOutput,
	type GenerationTaskView,
	isActiveGenerationTask,
} from "@neta-art/cohub";
import {
	AlertCircle,
	GitFork,
	ImagePlus,
	Loader2,
	PencilLine,
	Repeat2,
	RotateCcw,
} from "lucide-svelte";
import { clock } from "#lib/clock.svelte.ts";
import AudioPlayer from "#lib/components/AudioPlayer.svelte";
import StatsPopover from "#lib/components/StatsPopover.svelte";
import { saveFile } from "#lib/downloads.svelte.ts";
import { formatElapsed } from "#lib/format-duration.ts";
import { generationAspectRatio } from "#lib/generation/generation-input.ts";
import {
	featuredGenerationParameters,
	formatGenerationParameterValue,
} from "#lib/generation/generation-parameters.ts";
import {
	type ChatGenerationActions,
	generationRequestSummary,
	generationTurnView,
} from "#lib/generation/generation-turn.ts";
import { generationCategoryKey } from "#lib/generation-model-catalog.ts";
import { getLocale } from "#lib/i18n/locale.svelte.ts";
import { screenVariantSize } from "#lib/media/media-info.ts";
import { mediaFilename } from "#lib/media-download.ts";
import { m } from "#lib/paraglide/messages.js";
import {
	formatCompactAbsoluteTime,
	formatFullAbsoluteTime,
} from "#lib/time-format.ts";
import GenerationTile from "./GenerationTile.svelte";
import { generationParameterLabel } from "./generation-labels.ts";
import {
	generationTileOutputs,
	generationTurnFacts,
	generationTurnUsage,
	isInlineAudio,
} from "./generation-media.ts";

const {
	turn,
	model = null,
	actions,
	onOpenMedia,
	onFork,
	forkDisabled = false,
	forking = false,
}: {
	turn: SessionTurnRecord;
	model?: PublicGenerationDeclaration | null;
	actions?: ChatGenerationActions;
	onOpenMedia: (output: GenerationTaskOutput) => void;
	onFork?: () => void;
	forkDisabled?: boolean;
	forking?: boolean;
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
	taskId: string | null;
	task: GenerationTaskView;
	output: GenerationTaskOutput | null;
	aspect: number;
};

const audioOutputs = $derived(
	view.tasks.flatMap(({ task: entry }, taskIndex) =>
		entry.status === "completed"
			? entry.outputs
					.filter(isInlineAudio)
					.map((output) => ({ key: `${taskIndex}:${output.index}`, output }))
			: [],
	),
);
const pendingAudio = $derived(
	audioModel
		? view.tasks.filter(({ task: entry }) => isActiveGenerationTask(entry))
				.length * requestedCount()
		: 0,
);
const elapsed = $derived.by(() => {
	if (pendingAudio === 0) return "";
	const startedAt = Date.parse(task.startedAt ?? task.createdAt);
	return Number.isFinite(startedAt) ? formatElapsed(clock.now - startedAt) : "";
});

const slots = $derived.by((): Slot[] => {
	if (task.status === "failed" || pendingAudio > 0) return [];
	return view.tasks.flatMap(({ task: entry, taskId }, taskIndex): Slot[] => {
		if (entry.status === "completed")
			return generationTileOutputs(entry).map((output) => ({
				key: `${taskIndex}:${output.index}`,
				taskId,
				task: entry,
				output,
				aspect: outputAspect(output),
			}));
		if (entry.status === "failed")
			return [
				{
					key: `${taskIndex}:failed`,
					taskId,
					task: entry,
					output: null,
					aspect: requestedAspect,
				},
			];
		return Array.from({ length: requestedCount() }, (_, index) => ({
			key: `${taskIndex}:pending:${index}`,
			taskId,
			task: entry,
			output: null,
			aspect: requestedAspect,
		}));
	});
});
const statusSlot = $derived(
	slots.findIndex((slot) => isActiveGenerationTask(slot.task)),
);
const columns = $derived(
	slots.length <= 1 ? 1 : slots.length <= 4 ? 2 : slots.length <= 6 ? 3 : 4,
);
const width = $derived.by(() => {
	const aspect = slots[0]?.aspect ?? 1;
	if (columns === 1) return `min(100%, 26rem, ${(28 * aspect).toFixed(2)}rem)`;
	if (columns === 2) return `min(100%, 32rem, ${(40 * aspect).toFixed(2)}rem)`;
	return `min(100%, 38rem, ${(19 * columns * aspect).toFixed(2)}rem)`;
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
const summary = $derived(generationRequestSummary(view.request, model));
const facts = $derived(terminal ? generationTurnFacts(turn, locale) : "");
const completedAt = $derived(
	terminal ? (turn.completedAt ?? turn.updatedAt) : null,
);
const canFork = $derived(Boolean(onFork && canForkTurn(turn)));

const details = $derived.by(() => {
	const featured = model
		? featuredGenerationParameters(model, view.request.parameters)
		: [];
	const rows = [
		{
			key: "model",
			label: m.composer_model({}, { locale }),
			value: model?.title?.trim() || view.request.model,
		},
		...Object.entries(view.request.parameters).flatMap(([name, value]) => {
			if (value === undefined || value === null || value === "") return [];
			const choice = featured
				.find((parameter) => parameter.name === name)
				?.choices.find((item) => item.value === String(value));
			return [
				{
					key: `param:${name}`,
					label: generationParameterLabel(name, locale),
					value:
						choice?.label ??
						(typeof value === "object"
							? JSON.stringify(value)
							: formatGenerationParameterValue(name, value)),
				},
			];
		}),
	];
	if (view.request.count > 1)
		rows.push({
			key: "count",
			label: m.generation_settings_count({}, { locale }),
			value: String(view.request.count),
		});
	if (!terminal) return rows;
	const { duration, cost } = generationTurnUsage(turn, locale);
	if (duration)
		rows.push({
			key: "duration",
			label: m.stats_elapsed({}, { locale }),
			value: duration,
		});
	if (cost)
		rows.push({
			key: "cost",
			label: m.stats_cost({}, { locale }),
			value: cost,
		});
	return rows;
});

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
			{#each audioOutputs as { key, output } (key)}
				<AudioPlayer src={output.url ?? ""} cover={output.previewUrl} title={output.title ?? view.request.prompt} onDownload={() => downloadAudio(output)} />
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
					task={slot.task}
					output={slot.output}
					aspect={slot.aspect}
					{previewSize}
					detail=""
					quiet={index !== statusSlot}
					onActivate={() => slot.output && onOpenMedia(slot.output)}
					onRetry={actions && slot.task.status === "failed" ? () => actions.retry(view, 1) : undefined}
					onOpenTask={actions && slot.taskId ? () => slot.taskId && actions.openTask(slot.taskId) : undefined}
				/>
			{/each}
		</div>
	{:else if view.resultText && audioOutputs.length === 0}
		<p class="max-w-[var(--chat-user-message-max-width)] whitespace-pre-wrap break-words text-[14px] leading-[1.7] text-text-primary">{view.resultText}</p>
	{/if}
	{/if}

	<div class="flex w-full min-w-0 items-center gap-1 text-[11px] text-text-placeholder/50 select-none">
		{#if terminal && actions}
			<button
				type="button"
				class="icon-action"
				title={task.status === "failed" ? m.common_retry({}, { locale }) : m.generation_run_again({}, { locale })}
				aria-label={task.status === "failed" ? m.common_retry({}, { locale }) : m.generation_run_again({}, { locale })}
				onclick={() => actions.retry(view)}
			>
				{#if task.status === "failed"}<RotateCcw class="h-3.5 w-3.5" />{:else}<Repeat2 class="h-3.5 w-3.5" />{/if}
			</button>
			<button
				type="button"
				class="icon-action"
				title={m.generation_edit_rerun({}, { locale })}
				aria-label={m.generation_edit_rerun({}, { locale })}
				onclick={() => actions.reuse(view)}
			>
				<PencilLine class="h-3.5 w-3.5" />
			</button>
			{#if imageUrls.length > 0}
				<button
					type="button"
					class="icon-action"
					title={m.generation_use_reference({}, { locale })}
					aria-label={m.generation_use_reference({}, { locale })}
					onclick={() => actions.useAsReference(imageUrls)}
				>
					<ImagePlus class="h-3.5 w-3.5" />
				</button>
			{/if}
		{/if}
		{#if canFork}
			<button
				type="button"
				class="icon-action disabled:cursor-default disabled:opacity-50"
				title={m.chat_fork_here({}, { locale })}
				aria-label={m.chat_fork_here({}, { locale })}
				disabled={forkDisabled}
				onclick={() => onFork?.()}
			>
				{#if forking}<Loader2 class="h-3.5 w-3.5 animate-spin" />{:else}<GitFork class="h-3.5 w-3.5" />{/if}
			</button>
		{/if}
		<StatsPopover title={m.stats_turn({}, { locale })} triggerClass="min-w-0">
			{#snippet trigger()}
				<span class="min-w-0 truncate">{summary}</span>
				{#if facts}<span class="shrink-0 whitespace-nowrap tabular-nums text-text-placeholder/65">{facts}</span>{/if}
			{/snippet}
			<dl class="details">
				{#each details as row (row.key)}
					<dt>{row.label}</dt>
					<dd>{row.value}</dd>
				{/each}
			</dl>
			{#if actions && view.taskId && view.tasks.length === 1}
				{@const taskId = view.taskId}
				<button type="button" class="mt-3 block w-full border-t border-border-subtle pt-2.5 text-right text-[11px] text-text-tertiary transition-colors hover:text-text-primary" onclick={() => actions.openTask(taskId)}>
					{m.generation_task_details({}, { locale })} ›
				</button>
			{/if}
		</StatsPopover>
		{#if completedAt}
			<time datetime={completedAt} class="ml-auto shrink-0 cursor-default pl-2 tabular-nums" title={formatFullAbsoluteTime(completedAt, { seconds: true })}>
				{formatCompactAbsoluteTime(completedAt)}
			</time>
		{/if}
	</div>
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

	.icon-action {
		display: inline-flex;
		flex-shrink: 0;
		align-items: center;
		border-radius: 4px;
		padding: 4px;
		opacity: 0.6;
		transition: opacity 150ms ease;
	}

	.icon-action:hover:not(:disabled) {
		opacity: 1;
	}

	.icon-action:focus-visible {
		outline: none;
		box-shadow: 0 0 0 1px color-mix(in srgb, var(--brand) 40%, transparent);
	}

	.details {
		display: grid;
		grid-template-columns: auto minmax(0, 1fr);
		gap: 6px 16px;
	}

	.details dt {
		color: var(--text-tertiary);
	}

	.details dd {
		min-width: 0;
		overflow-wrap: anywhere;
		text-align: right;
		font-variant-numeric: tabular-nums;
		color: var(--text-primary);
	}
</style>
