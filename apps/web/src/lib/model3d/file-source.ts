import { modelFormatForPath } from "@cohub/protocol/fs";
import {
	fetchModelBytes,
	type ModelSource,
	spaceModelReferences,
} from "@neta-art/cohub/board/render";
import type { FileView } from "#lib/space-file-text.ts";
import type { ResolveWorkspaceAsset } from "#lib/workspace-assets.ts";

/** A Space file as a model source; its sidecar files resolve beside it. */
export function fileModelSource(
	file: FileView,
	resolve: ResolveWorkspaceAsset | undefined,
): ModelSource | null {
	const format = modelFormatForPath(file.path, file.mimeType);
	if (!format) return null;
	return {
		key: `${file.path}:${file.size}:${file.mtimeMs}:${file.url ?? ""}`,
		name: file.name,
		format,
		size: file.size,
		async read(options) {
			if (!file.url) throw new Error("Model URL is missing");
			return fetchModelBytes(file.url, { ...options, expectedSize: file.size });
		},
		references: spaceModelReferences(file.path, async (path, signal) =>
			resolve ? (await resolve(path, { signal })).src : null,
		),
	};
}
