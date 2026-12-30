import { isBoardPath, isTextMime } from "@cohub/protocol";
import { bytesToBase64, modelFormatForPath } from "@cohub/protocol/fs";
import type { MediaFacts, SpaceFile } from "@neta-art/cohub";
import type { ResolveWorkspaceAsset } from "#lib/workspace-assets.ts";

export type FileView = {
	path: string;
	name: string;
	size: number;
	mimeType: string | null;
	mtimeMs: number;
	media?: MediaFacts;
	text: string | null;
	url: string | null;
	readVersion?: string;
	urlExpiresAt?: number;
};

export const MAX_INLINE_VIEW_BYTES = 10 * 1024 * 1024;

function basenameOf(path: string) {
	return path.slice(path.lastIndexOf("/") + 1);
}

/** Dotfiles (.npmrc, .gitignore, …) are text config by convention. */
export function isDotfilePath(path: string) {
	const name = basenameOf(path);
	return name.startsWith(".") && name !== "." && name !== "..";
}

/** `.csv` filenames are text by convention, matching the server MIME map. */
export function isCsvPath(path: string) {
	return /\.csv$/i.test(path);
}

function looksLikeUtf8Text(bytes: Uint8Array) {
	if (bytes.length === 0) return true;
	let control = 0;
	for (const byte of bytes) {
		if (byte === 0) return false;
		if (byte < 0x09 || (byte > 0x0d && byte < 0x20)) control += 1;
	}
	return control / bytes.length < 0.1;
}

export async function fileText(file: SpaceFile): Promise<string | null> {
	if (file.size > MAX_INLINE_VIEW_BYTES) return null;
	if (isTextMime(file.mimeType)) return file.text();
	if (
		!isDotfilePath(file.path) &&
		!isBoardPath(file.path) &&
		!isCsvPath(file.path)
	)
		return null;
	const bytes = await file.bytes();
	return looksLikeUtf8Text(bytes) ? new TextDecoder().decode(bytes) : null;
}

export function fileContentKey(file: FileView, spaceId: string | null = null) {
	const resource = JSON.stringify([
		spaceId,
		file.path,
		file.mimeType,
		file.size,
		file.mtimeMs,
		Boolean(file.url),
	]);
	return file.readVersion
		? `${resource}:v:${file.readVersion}`
		: `${resource}:url:${file.url ?? ""}`;
}

export function isFileUrlExpired(view: FileView | null) {
	return view?.urlExpiresAt !== undefined && view.urlExpiresAt <= Date.now();
}

export async function currentFileUrl(
	file: FileView,
	resolve: ResolveWorkspaceAsset | undefined,
	signal: AbortSignal,
) {
	if (file.url && !isFileUrlExpired(file)) return file.url;
	if (!resolve) throw new Error("File URL is unavailable");
	const asset = await resolve(file.path, { signal });
	if (file.readVersion && asset.readVersion !== file.readVersion)
		throw new Error("File version changed");
	return asset.src;
}

export const isTooLargeToView = (view: FileView) =>
	view.text === null &&
	view.size > MAX_INLINE_VIEW_BYTES &&
	isTextMime(view.mimeType);

async function previewUrl(
	file: SpaceFile,
	resolveUrl: (path: string) => Promise<string | null>,
) {
	if (file.url) return file.url;
	if (file.size > MAX_INLINE_VIEW_BYTES) return resolveUrl(file.path);
	const type = file.mimeType ?? "application/octet-stream";
	return `data:${type};base64,${bytesToBase64(await file.bytes())}`;
}

export async function viewFile(
	file: SpaceFile,
	resolveUrl: (path: string) => Promise<string | null>,
): Promise<FileView> {
	const text = modelFormatForPath(file.path, file.mimeType)
		? null
		: await fileText(file);
	return {
		path: file.path,
		name: file.name,
		size: file.size,
		mimeType: file.mimeType,
		mtimeMs: file.mtimeMs,
		...(file.media ? { media: file.media } : {}),
		text,
		url: text === null ? await previewUrl(file, resolveUrl) : null,
		readVersion: file.readVersion,
		urlExpiresAt: file.urlExpiresAt,
	};
}
