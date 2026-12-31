import { modelFormatForPath } from "@cohub/protocol/fs";
import {
	fetchModelBytes,
	type ModelSource,
	spaceModelReferences,
} from "@neta-art/cohub/board/render";
import {
	currentFileUrl,
	type FileView,
	fileContentKey,
} from "#lib/space-file-text.ts";
import type { ResolveWorkspaceAsset } from "#lib/workspace-assets.ts";

/** A Space file as a model source; its sidecar files resolve beside it. */
export function fileModelSource(
	file: FileView,
	resolve: ResolveWorkspaceAsset | undefined,
	spaceId: string | null = null,
): ModelSource | null {
	const format = modelFormatForPath(file.path, file.mimeType);
	if (!format) return null;
	return {
		key: fileContentKey(file, spaceId),
		name: file.name,
		format,
		size: file.size,
		async read(options) {
			const url = await currentFileUrl(file, resolve, options.signal);
			return fetchModelBytes(url, { ...options, expectedSize: file.size });
		},
		references: spaceModelReferences(file.path, async (path, signal) =>
			resolve ? (await resolve(path, { signal })).src : null,
		),
	};
}
