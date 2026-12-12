import { generationOutputSource } from "@neta-art/cohub/generation-task";
import { sdk } from "#lib/sdk.ts";

const resolvingResults = new Map<string, Promise<unknown>>();

/** Only in-flight requests are shared; data URLs are too large to keep. */
export async function resolveGenerationOutputSource(
	taskRunId: string,
	outputIndex: number,
) {
	// One detail request serves every output of the task (the viewer resolves
	// neighbours together); only the chosen payload outlives it.
	let result = resolvingResults.get(taskRunId);
	if (!result) {
		result = sdk.tasks
			.get(taskRunId)
			.then((detail) => detail.run.result)
			.finally(() => resolvingResults.delete(taskRunId));
		resolvingResults.set(taskRunId, result);
	}
	return generationOutputSource(await result, outputIndex);
}
