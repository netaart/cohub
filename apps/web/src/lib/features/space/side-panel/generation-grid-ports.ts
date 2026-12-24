import {
	type GenerationTaskOutput,
	type GenerationTaskView,
	generationOutputSource,
} from "@neta-art/cohub";
import { taskRunToBoardTaskSnapshot } from "@neta-art/cohub/board";
import { setCohubResourceDragData } from "#lib/drag/cohub-resource-drag.ts";
import { resolveGenerationOutputSource } from "#lib/generation/generation-output-source.ts";
import type { GenerationFeed } from "./generation-feed.svelte.ts";

export function generationGridPorts(feed: GenerationFeed | null) {
	return {
		/** Inline payloads live on the run; deferred ones need the run detail. */
		resolveSource(task: GenerationTaskView, output: GenerationTaskOutput) {
			const inline = generationOutputSource(
				feed?.run(task.id)?.result,
				output.index,
			);
			if (inline || !output.deferred) return Promise.resolve(inline);
			return resolveGenerationOutputSource(task.id, output.index);
		},
		onDragStart(event: DragEvent, task: GenerationTaskView) {
			const run = feed?.run(task.id);
			if (!run) {
				event.preventDefault();
				return;
			}
			const uri = `cohub://tasks/${run.id}`;
			setCohubResourceDragData(
				event.dataTransfer,
				{
					version: 1,
					resources: [
						{
							type: "task",
							ref: run.id,
							taskRunId: run.id,
							snapshot: taskRunToBoardTaskSnapshot(run),
						},
					],
					origin: { kind: "side-panel" },
					createdAt: Date.now(),
				},
				{ cohubPath: uri, plainText: uri, effectAllowed: "copy" },
			);
		},
	};
}
