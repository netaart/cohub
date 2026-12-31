import type { SpaceFile, SpaceFsEntry } from "@neta-art/cohub";
import { saveFile } from "#lib/downloads.svelte.ts";
import { sdk } from "#lib/sdk.ts";
import { spaceFileSource } from "#lib/space-file-save.ts";
import { type FileView, viewFile } from "#lib/space-file-text.ts";
import {
	type DirectoryListing,
	readDirectoryPages,
} from "#lib/space-fs-list.ts";
import type { ResolveWorkspaceAsset } from "#lib/workspace-assets.ts";

export type ActiveFsSource =
	| { kind: "live" }
	| { kind: "checkpoint"; checkpointId: string };

export type ActiveFsClient = {
	readonly source: ActiveFsSource;
	readonly sourceKey: string;
	readonly readonly: boolean;
	list: (
		path: string,
		onFirstPage?: (entries: SpaceFsEntry[]) => void,
	) => Promise<DirectoryListing>;
	get: (path: string) => Promise<SpaceFile | null>;
	view: (path: string) => Promise<FileView | null>;
	save: (path: string, mimeType?: string | null) => Promise<void>;
	resolveAsset: ResolveWorkspaceAsset;
};

function filenameFromPath(path: string) {
	return path.split("/").pop() ?? "download";
}

function sourceKey(source: ActiveFsSource) {
	return source.kind === "checkpoint"
		? `checkpoint:${source.checkpointId}`
		: "live";
}

export function createActiveFsClient(input: {
	spaceId: string;
	source: ActiveFsSource;
}): ActiveFsClient {
	const { spaceId, source } = input;
	const isCheckpoint = source.kind === "checkpoint";
	const files = () =>
		source.kind === "checkpoint"
			? sdk.space(spaceId).checkpoints(source.checkpointId).files
			: sdk.space(spaceId).files;
	const list: ActiveFsClient["list"] = (path, onFirstPage) =>
		readDirectoryPages(
			(cursor) => files().list(path, { pagination: true, cursor }),
			onFirstPage,
		);
	const get: ActiveFsClient["get"] = (path) => files().get(path);
	const resolveUrl = async (path: string) =>
		(await files().resolve(path))?.url ?? null;
	const view: ActiveFsClient["view"] = async (path) => {
		const file = await get(path);
		return file && viewFile(file, resolveUrl);
	};
	const save: ActiveFsClient["save"] = (path, mimeType) => {
		const target = files();
		return saveFile({
			key: `${spaceId}:${sourceKey(source)}:${path}`,
			name: filenameFromPath(path),
			mimeType,
			source: () => spaceFileSource(target, path),
		});
	};
	const resolveAsset: ResolveWorkspaceAsset = async (path, { signal }) => {
		const file =
			source.kind === "checkpoint"
				? await files().resolve(path)
				: await sdk.space(spaceId).files.resolve(path, { signal });
		if (!file) throw new Error("Asset is not available");
		return {
			src: file.url,
			mimeType: null,
			readVersion: file.readVersion,
			urlExpiresAt: file.urlExpiresAt,
		};
	};
	return {
		source,
		sourceKey: sourceKey(source),
		readonly: isCheckpoint,
		list,
		get,
		view,
		save,
		resolveAsset,
	};
}
