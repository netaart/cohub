import type {
	SpaceFsUploadDestination,
	SpaceUploadImport,
	SpaceUploadProgress,
} from "@neta-art/cohub";
import { sdk } from "#lib/sdk.ts";
import {
	type LocalUploadEntry,
	sanitizeRelativePath,
} from "#lib/upload-entries.ts";

export type { SpaceUploadProgress };

type Target = {
	spaceId: string;
	destination?: SpaceFsUploadDestination;
	targetDir?: string;
	signal?: AbortSignal;
};

function destination(input: Target): SpaceFsUploadDestination {
	if (input.destination?.kind === "sandbox_tmp") return input.destination;
	const dir = input.destination?.targetDir ?? input.targetDir;
	return { kind: "workspace", targetDir: dir ? sanitizeRelativePath(dir) : "" };
}

export type MaterializeSpaceEntry = {
	name: string;
	relativePath: string;
	size: number;
	mimeType?: string | null;
	downloadUrl: string;
	transferId?: string;
};

export async function materializeSpaceEntries(
	input: Target & { entries: MaterializeSpaceEntry[] },
) {
	const result = await sdk.space(input.spaceId).files.uploadEntries({
		destination: destination(input),
		entries: input.entries.map((entry) => ({
			...entry,
			relativePath: sanitizeRelativePath(entry.relativePath),
		})),
		signal: input.signal,
	});
	return result.uploaded;
}

export async function uploadSpaceEntries(
	input: Target & {
		entries: LocalUploadEntry[];
		resumeImport?: SpaceUploadImport;
		onProgress?: (progress: SpaceUploadProgress) => void;
	},
) {
	const result = await sdk.space(input.spaceId).files.uploadEntries({
		destination: destination(input),
		entries: input.entries.map(({ file, relativePath }) => ({
			file,
			relativePath: sanitizeRelativePath(relativePath),
			name: file.name,
			size: file.size,
			mimeType: file.type || null,
			lastModified: file.lastModified,
		})),
		resumeImport: input.resumeImport,
		onProgress: input.onProgress,
		signal: input.signal,
	});
	return result.uploaded;
}
