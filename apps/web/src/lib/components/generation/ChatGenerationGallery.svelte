<script module lang="ts">
import type { GenerationTurnView } from "#lib/generation/generation-turn.ts";

export type ChatGenerationActions = {
	reuse: (view: GenerationTurnView) => void;
	useAsReference: (url: string) => void;
	retry: (view: GenerationTurnView) => void;
	openTask: (taskRunId: string) => void;
};
</script>

<script lang="ts">
import type { SessionTurnRecord } from "@cohub/protocol/model";
import type { GenerationTaskOutput, GenerationTaskView } from "@neta-art/cohub";
import { ImagePlus, Repeat2 } from "lucide-svelte";
import type { MediaAction } from "#lib/components/media-lightbox.ts";
import { formatDurationMs } from "#lib/format-duration.ts";
import {
	generationTurnOfTask,
	generationTurnView,
} from "#lib/generation/generation-turn.ts";
import { getLocale } from "#lib/i18n/locale.svelte.ts";
import { m } from "#lib/paraglide/messages.js";
import { getGenerationCostPresentation } from "#lib/generation-cost.ts";
import { resolveGenerationOutputSource } from "#lib/generation/generation-output-source.ts";
import { getTurnRenderKey } from "#lib/session-turn-render.ts";
import { getCachedGenerationModels } from "#lib/stores/generation-models-cache.ts";
import GenerationGrid from "./GenerationGrid.svelte";

const {
	turns,
	actions,
}: { turns: SessionTurnRecord[]; actions?: ChatGenerationActions } = $props();

const locale = $derived(getLocale());
const tasks = $derived(turns.map((turn) => generationTurnView(turn).task));

let width = $state(0);
const minTilePx = $derived(width > 0 && width < 520 ? 104 : 148);

function viewOf(task: GenerationTaskView) {
	return generationTurnOfTask(task);
}

function keyOf(task: GenerationTaskView) {
	const view = viewOf(task);
	return view ? getTurnRenderKey(view.turn) : task.id;
}

function mediaActions(
	task: GenerationTaskView,
	output: GenerationTaskOutput,
): MediaAction[] {
	const view = viewOf(task);
	if (!view || !actions) return [];
	const list: MediaAction[] = [
		{
			label: m.generation_reuse({}, { locale }),
			icon: Repeat2,
			run: () => actions.reuse(view),
		},
	];
	const url = output.url;
	if (output.type === "image" && url)
		list.push({
			label: m.generation_use_reference({}, { locale }),
			icon: ImagePlus,
			run: () => actions.useAsReference(url),
		});
	return list;
}

function resolveSource(task: GenerationTaskView, output: GenerationTaskOutput) {
	const taskId = viewOf(task)?.taskId;
	return taskId
		? resolveGenerationOutputSource(taskId, output.index)
		: Promise.resolve(null);
}

function mediaSubtitle(task: GenerationTaskView) {
	const turn = viewOf(task)?.turn;
	if (!turn) return task.model ?? undefined;
	const model = getCachedGenerationModels().find(
		(item) => item.model === task.model,
	);
	return [
		model?.title ?? task.model,
		turn.durationMs ? formatDurationMs(turn.durationMs, locale) : null,
		getGenerationCostPresentation(
			{ usage: turn.finalUsage, generation: turn.meta?.generation },
			locale,
		)?.label,
	]
		.filter(Boolean)
		.join(" · ");
}

function tileAttributes(
	task: GenerationTaskView,
	output: GenerationTaskOutput | null,
) {
	const view = viewOf(task);
	if (!view || (output && output.index !== task.outputs[0]?.index)) return {};
	return {
		"data-turn-anchor": "user",
		"data-turn-id": view.turn.id,
		"data-turn-sequence": String(view.turn.sequence),
	};
}
</script>

<div class="px-[var(--chat-msg-inset)]" bind:clientWidth={width}>
	<GenerationGrid
		{tasks}
		{keyOf}
		{minTilePx}
		anchor="end"
		showEmpty
		tileDetail={(task) => viewOf(task)?.resultText ?? undefined}
		draggable={false}
		{resolveSource}
		{mediaActions}
		{mediaSubtitle}
		{tileAttributes}
		canOpenTask={(task) => Boolean(actions && viewOf(task)?.taskId)}
		onOpenTask={(taskRunId) => actions?.openTask(taskRunId)}
		onRetry={actions ? (task) => {
			const view = viewOf(task);
			if (view) actions.retry(view);
		} : undefined}
	/>
</div>
