import {
	buildImageReferencesText,
	parseViewportContextsFromMeta,
} from "@cohub/protocol";
import type { ContentBlock } from "@cohub/protocol/core";
import type { SessionTurnRecord } from "@cohub/protocol/model";
import type {
	ComposerAttachment,
	ComposerImageAttachment,
	ComposerTextAttachment,
} from "#lib/composer-attachments.ts";

export type QueuedTurnDraft = {
	text: string;
	attachments: ComposerAttachment[];
};

type ContentMeta = Record<string, unknown> | null | undefined;

const readString = (meta: ContentMeta, key: string) =>
	typeof meta?.[key] === "string" ? (meta[key] as string) : undefined;

const readNumber = (meta: ContentMeta, key: string) =>
	typeof meta?.[key] === "number" && Number.isFinite(meta[key])
		? (meta[key] as number)
		: undefined;

const readRecord = (meta: ContentMeta, key: string) => {
	const value = meta?.[key];
	return value && typeof value === "object" && !Array.isArray(value)
		? (value as Record<string, unknown>)
		: undefined;
};

function textAttachment(
	id: string,
	block: Extract<ContentBlock, { type: "text" }>,
): ComposerTextAttachment {
	const name = readString(block._meta, "filename") ?? "text";
	const prefix = `[File: ${name}]\n`;
	const text = block.text.startsWith(prefix)
		? block.text.slice(prefix.length)
		: block.text;
	return {
		kind: "text",
		id,
		name,
		mediaType: readString(block._meta, "mediaType") ?? "text/plain",
		text,
		size:
			readNumber(block._meta, "size") ?? new TextEncoder().encode(text).length,
	};
}

function imageAttachment(
	id: string,
	url: string,
	meta: ContentMeta,
): ComposerImageAttachment | null {
	const mediaType = readString(meta, "mediaType");
	if (mediaType !== "image/webp" && mediaType !== "image/jpeg") return null;
	const name = readString(meta, "filename") ?? "image";
	return {
		kind: "image",
		id,
		name,
		mediaType,
		file: new File([], name, { type: mediaType }),
		previewUrl: url,
		uploadedUrl: url,
		size: readNumber(meta, "size") ?? 0,
		width: readNumber(meta, "width"),
		height: readNumber(meta, "height"),
		status: "ready",
	};
}

const hasMedia = (meta: ContentMeta) =>
	parseViewportContextsFromMeta(meta ?? null).some(
		(context) => context.kind === "media",
	);

/** Rebuilds a queued message for the composer; null when part of it cannot go back. */
export function queuedTurnDraft(
	turn: Pick<SessionTurnRecord, "id" | "userContent" | "meta">,
): QueuedTurnDraft | null {
	// Templates and skills store their expansion; the composer wants what was typed.
	const typed =
		readString(readRecord(turn.meta, "promptTemplate"), "rawInput") ??
		readString(readRecord(turn.meta, "skillUsage"), "rawInput");
	const texts: string[] = [];
	const attachments: ComposerAttachment[] = [];
	for (const [index, block] of (turn.userContent ?? []).entries()) {
		const id = `${turn.id}:${index}`;
		const kind = block._meta?.attachmentKind;
		// The composer attaches the open preview again on send; media from the viewer cannot return.
		if (kind === "viewport") {
			if (block.type !== "text" || hasMedia(block._meta)) return null;
			continue;
		}
		if (block.type === "shell_command") {
			texts.push(block.rawText.trim());
			continue;
		}
		if (block.type === "text") {
			if (kind === "text") attachments.push(textAttachment(id, block));
			else if (kind !== undefined) return null;
			else if (index === 0 && typed?.trim()) texts.push(typed.trim());
			else if (block.text.trim()) texts.push(block.text.trim());
			continue;
		}
		if (block.type !== "image" || block.source.type !== "url" || kind)
			return null;
		const image = imageAttachment(id, block.source.url, block._meta);
		if (!image) return null;
		attachments.push(image);
	}
	if (texts.length === 0 && attachments.length === 0) return null;
	return { text: texts.join("\n\n"), attachments };
}

/** Text-only form for a stored draft, which cannot hold attachments. */
export function queuedTurnDraftText(draft: QueuedTurnDraft) {
	const images = draft.attachments.flatMap((attachment) =>
		attachment.kind === "image" && attachment.uploadedUrl
			? [attachment.uploadedUrl]
			: [],
	);
	const files = draft.attachments.flatMap((attachment) =>
		attachment.kind === "text"
			? [`[File: ${attachment.name}]\n${attachment.text}`]
			: [],
	);
	return [draft.text, ...files, buildImageReferencesText(images)]
		.filter(Boolean)
		.join("\n\n");
}

/** Returned messages keep their order; the current draft goes last, unchanged. */
export function joinReturnedDraft(returned: string[], draft: string) {
	const parts = [...returned, draft].filter((part) => part.trim());
	// A leading `!` turns the whole prompt into one shell command, so fence it once others follow.
	if (parts.length > 1 && parts[0].trimStart().startsWith("!"))
		parts[0] = `\`\`\`\n${parts[0].trim()}\n\`\`\``;
	return parts.join("\n\n");
}
