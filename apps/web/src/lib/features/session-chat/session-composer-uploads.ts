import {
	TRANSFER_MULTIPART_THRESHOLD,
	TRANSFER_TTL_SECONDS,
} from "@cohub/protocol";
import type { UploadCheckpoint } from "@neta-art/cohub";
import type {
	ComposerAttachment,
	ComposerFileAttachment,
	ComposerImageAttachment,
} from "#lib/composer-attachments.ts";
import type { ComposerMode } from "#lib/composer-mode.ts";
import { sdk } from "#lib/sdk.ts";

type Binary = ComposerFileAttachment | ComposerImageAttachment;

const activeCheckpoints = new Set<string>();

function checkpointStore(scope: string | null, file: File) {
	if (
		!scope ||
		file.size <= TRANSFER_MULTIPART_THRESHOLD ||
		!globalThis.crypto?.subtle
	)
		return;
	const key = `cohub:upload:${JSON.stringify([scope, file.name, file.size, file.lastModified])}`;
	if (activeCheckpoints.has(key)) return;
	activeCheckpoints.add(key);
	let checkpoint: UploadCheckpoint | undefined;
	let expiresAt = Date.now() + TRANSFER_TTL_SECONDS * 1000;
	try {
		const saved = JSON.parse(sessionStorage.getItem(key) ?? "null");
		if (
			saved?.expiresAt > Date.now() &&
			Array.isArray(saved.checkpoint?.parts)
		) {
			checkpoint = saved.checkpoint;
			expiresAt = saved.expiresAt;
		} else sessionStorage.removeItem(key);
	} catch {}
	let released = false;
	return {
		checkpoint,
		onCheckpoint(value: UploadCheckpoint) {
			if (released) return;
			sessionStorage.setItem(
				key,
				JSON.stringify({ checkpoint: value, expiresAt }),
			);
		},
		forget(id: string) {
			if (released) return;
			released = true;
			activeCheckpoints.delete(key);
			try {
				if (
					JSON.parse(sessionStorage.getItem(key) ?? "null")?.checkpoint?.id ===
					id
				)
					sessionStorage.removeItem(key);
			} catch {}
		},
	};
}

function prepare(attachment: Binary, scope: string | null) {
	if (attachment.upload) return attachment.upload;
	const file = attachment.file;
	const cache = checkpointStore(scope, file);
	const task = sdk.uploads.prepareChatAttachment({
		file,
		filename: attachment.name,
		checkpoint: cache?.checkpoint,
		onCheckpoint: cache?.onCheckpoint,
		onProgress(snapshot) {
			if (
				snapshot.phase === "completed" ||
				snapshot.phase === "cancelled" ||
				snapshot.error?.code === "upload_source_changed" ||
				snapshot.error?.status === 410
			) {
				cache?.forget(snapshot.id);
			}
		},
	});
	attachment.upload = task;
	return task;
}

export function stageAttachments(
	attachments: ComposerAttachment[],
	mode: ComposerMode,
	scope: string | null,
) {
	for (const item of attachments) {
		if (item.kind === "text" || item.status !== "ready") continue;
		if (item.kind === "image" && item.uploadedUrl) continue;
		if (item.kind === "file" && mode !== "agent" && mode !== "note") continue;
		prepare(item, scope);
	}
}

export async function commitAttachments(
	attachments: Binary[],
	scope: string | null,
	signal: AbortSignal,
) {
	const local = attachments.filter(
		(item) => item.kind !== "image" || !item.uploadedUrl,
	);
	signal.throwIfAborted();
	const tasks = local.map((item) => prepare(item, scope));
	for (const task of tasks) {
		if (task.getSnapshot().phase === "paused") task.resume();
	}
	const receipts = tasks.length
		? await sdk.uploads.commitAll(tasks, { signal })
		: [];
	signal.throwIfAborted();
	const assets = new Map(
		local.map((item, index) => [item.id, receipts[index]]),
	);
	const urlFor = (item: Binary) => {
		const url =
			assets.get(item.id)?.publicUrl ??
			(item.kind === "image" && item.uploadedUrl);
		if (!url) throw new Error("Missing attachment URL");
		return url;
	};
	return {
		urlFor,
		transferIdFor: (item: Binary) => assets.get(item.id)?.transferId,
	};
}
