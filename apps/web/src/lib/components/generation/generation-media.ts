import type { PublicGenerationDeclaration } from "@cohub/protocol/generation";
import type { SessionTurnRecord } from "@cohub/protocol/model";
import type { GenerationTaskOutput, GenerationTaskView } from "@neta-art/cohub";
import { ImagePlus, Info, PencilLine } from "lucide-svelte";
import type { MediaAction, MediaItem } from "#lib/components/media-lightbox.ts";
import { formatDurationMs } from "#lib/format-duration.ts";
import { resolveGenerationOutputSource } from "#lib/generation/generation-output-source.ts";
import {
	type ChatGenerationActions,
	type GenerationTurnView,
	generationTurnView,
} from "#lib/generation/generation-turn.ts";
import { getGenerationCostPresentation } from "#lib/generation-cost.ts";
import type { Locale } from "#lib/i18n/locale.ts";
import {
	clipMediaTitle,
	durableMediaUrl,
} from "#lib/media/media-ask.svelte.ts";
import { modelFilename } from "#lib/media-download.ts";
import { m } from "#lib/paraglide/messages.js";

export type GenerationMediaOptions = {
	resolveSource?: () => Promise<string | null>;
	subtitle?: string;
	actions?: MediaAction[];
	onDetails?: () => void;
};

export function generationMediaItem(
	task: GenerationTaskView,
	output: GenerationTaskOutput,
	options: GenerationMediaOptions = {},
): MediaItem {
	const url = output.type === "image" ? durableMediaUrl(output.url) : undefined;
	const title =
		output.title ?? (task.prompt ? clipMediaTitle(task.prompt) : undefined);
	return {
		type: output.type,
		...(output.type === "3d"
			? {
					filename: modelFilename(
						output.url ?? "",
						output.mimeType,
						output.modelExtension,
					),
				}
			: {}),
		src: output.url ?? undefined,
		resolve: output.url ? undefined : options.resolveSource,
		alt: output.title ?? task.prompt ?? undefined,
		poster: output.previewUrl ?? undefined,
		title: task.prompt ?? undefined,
		subtitle: options.subtitle ?? task.model ?? undefined,
		mimeType: output.mimeType ?? undefined,
		width: output.width ?? undefined,
		height: output.height ?? undefined,
		...(options.onDetails ? { onDetails: options.onDetails } : {}),
		...(options.actions?.length ? { actions: options.actions } : {}),
		...(url ? { ref: { url, ...(title ? { title } : {}) } } : {}),
	};
}

export function isInlineAudio(output: GenerationTaskOutput) {
	return output.type === "audio" && Boolean(output.url);
}

export function generationTileOutputs(task: GenerationTaskView) {
	return task.status === "completed"
		? task.outputs.filter((output) => !isInlineAudio(output))
		: [];
}

export function generationTurnTileOutputs(view: GenerationTurnView) {
	return view.tasks.flatMap((entry) => generationTileOutputs(entry.task));
}

export function generationTurnUsage(turn: SessionTurnRecord, locale: Locale) {
	return {
		duration: turn.durationMs ? formatDurationMs(turn.durationMs, locale) : "",
		cost:
			getGenerationCostPresentation(
				{ usage: turn.finalUsage, generation: turn.meta?.generation },
				locale,
			)?.label ?? "",
	};
}

export function generationTurnFacts(turn: SessionTurnRecord, locale: Locale) {
	const { duration, cost } = generationTurnUsage(turn, locale);
	return [duration, cost].filter(Boolean).join(" · ");
}

function outputActions(
	view: GenerationTurnView,
	taskId: string | null,
	output: GenerationTaskOutput,
	actions: ChatGenerationActions,
	locale: Locale,
): MediaAction[] {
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
	if (taskId)
		list.push({
			label: m.generation_task_details({}, { locale }),
			icon: Info,
			run: () => actions.openTask(taskId),
		});
	return list;
}

export function generationTurnMediaItems(
	turn: SessionTurnRecord,
	model: PublicGenerationDeclaration | null,
	actions: ChatGenerationActions | undefined,
	locale: Locale,
): MediaItem[] {
	const view = generationTurnView(turn);
	const subtitle = [
		model?.title?.trim() || view.task.model,
		generationTurnFacts(turn, locale),
	]
		.filter(Boolean)
		.join(" · ");
	return view.tasks.flatMap(({ task, taskId }) =>
		generationTileOutputs(task).map((output) =>
			generationMediaItem(task, output, {
				resolveSource: taskId
					? () => resolveGenerationOutputSource(taskId, output.index)
					: undefined,
				subtitle,
				actions: actions
					? outputActions(view, taskId, output, actions, locale)
					: [],
			}),
		),
	);
}
