import { modelFormatForPath, normalizeMime } from "@cohub/protocol/fs";
import { type FileView, isCsvPath } from "#lib/space-file-text.ts";

export type FilePreviewKind =
	| "markdown"
	| "html"
	| "csv"
	| "text"
	| "image"
	| "video"
	| "audio"
	| "pdf"
	| "model3d"
	| "fallback";

export type FilePreviewModel = {
	kind: FilePreviewKind;
	isText: boolean;
	hasRenderedPreview: boolean;
	language: string;
	mediaUrl: string | null;
};

export function isMarkdownPath(path: string) {
	return /\.md$/i.test(path);
}

export function isHtmlPath(path: string) {
	return /\.html?$/i.test(path);
}

export function isPdfPath(path: string) {
	return /\.pdf$/i.test(path);
}

export { isCsvPath };

export function isCsvMime(mimeType: string | null | undefined) {
	const mime = normalizeMime(mimeType);
	return (
		mime === "text/csv" ||
		mime === "application/csv" ||
		mime === "text/comma-separated-values"
	);
}

export function filePreviewModel(
	file: FileView | null | undefined,
): FilePreviewModel {
	if (!file) {
		return {
			kind: "fallback",
			isText: false,
			hasRenderedPreview: false,
			language: "plaintext",
			mediaUrl: null,
		};
	}
	if (modelFormatForPath(file.path, file.mimeType)) {
		return {
			kind: "model3d",
			isText: false,
			hasRenderedPreview: false,
			language: "plaintext",
			mediaUrl: file.url,
		};
	}
	const mimeType = normalizeMime(file.mimeType);
	const isText = file.text !== null;
	const language = isText
		? (file.name.split(".").pop()?.toLowerCase() ?? "plaintext")
		: "plaintext";
	const mediaUrl = isText ? null : file.url;
	const kind: FilePreviewKind =
		isText && isMarkdownPath(file.path)
			? "markdown"
			: isText && isHtmlPath(file.path)
				? "html"
				: isText && (isCsvPath(file.path) || isCsvMime(file.mimeType))
					? "csv"
					: isText
						? "text"
						: mimeType?.startsWith("image/")
							? "image"
							: mimeType?.startsWith("video/")
								? "video"
								: mimeType?.startsWith("audio/")
									? "audio"
									: mimeType === "application/pdf" || isPdfPath(file.path)
										? "pdf"
										: "fallback";
	return {
		kind,
		isText,
		hasRenderedPreview:
			kind === "markdown" || kind === "html" || kind === "csv",
		language,
		mediaUrl,
	};
}
