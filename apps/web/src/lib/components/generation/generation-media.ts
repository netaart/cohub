import type { GenerationTaskOutput, GenerationTaskView } from "@neta-art/cohub";
import type { MediaAction, MediaItem } from "#lib/components/media-lightbox.ts";
import {
	clipMediaTitle,
	durableMediaUrl,
} from "#lib/media/media-ask.svelte.ts";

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
