import {
	LIKE_STICKER_MAX_EDGE,
	LIKE_STICKER_MAX_FILE_BYTES,
	type PublicAssetMimeType,
	type PublicAssetUploadProgress,
} from "@neta-art/cohub";
import { prepareImage } from "@neta-art/cohub/media";
import {
	assertAvatarInputFile,
	normalizeAvatarImage,
} from "#lib/avatar-image.ts";
import { sdk } from "#lib/sdk.ts";

export type PreparedChatImageAttachment = {
	file: File;
	mediaType: PublicAssetMimeType;
	name: string;
	previewUrl: string;
	size: number;
	width: number;
	height: number;
};

/** Resizes and re-encodes a chat image in the browser; BMP and other types models reject come out as WebP. */
export async function prepareChatImageAttachment(
	file: File,
): Promise<PreparedChatImageAttachment> {
	const prepared = await prepareImage(file);
	if (prepared.kind !== "image") {
		throw new Error(
			`Could not prepare image "${file.name}": ${prepared.reason}`,
		);
	}
	const compressedFile = new File([prepared.blob], prepared.name, {
		type: prepared.mimeType,
		lastModified: Date.now(),
	});
	return {
		file: compressedFile,
		mediaType: prepared.mimeType,
		name: prepared.name,
		previewUrl: URL.createObjectURL(compressedFile),
		size: compressedFile.size,
		width: prepared.width,
		height: prepared.height,
	};
}

type PublicAssetUploadOptions = {
	onProgress?: (progress: PublicAssetUploadProgress) => void;
	signal?: AbortSignal;
};

export async function uploadUserAvatarImage(
	file: File,
	options: PublicAssetUploadOptions = {},
) {
	const avatar = await normalizeAvatarImage(file);
	return sdk.publicAssets.upload({
		purpose: "user_avatar",
		file: avatar.file,
		mimeType: avatar.mimeType,
		filename: `avatar.${avatar.extension}`,
		onProgress: options.onProgress,
		signal: options.signal,
	});
}

export async function uploadSpaceAvatarImage(input: {
	spaceId: string;
	file: File;
	onProgress?: (progress: PublicAssetUploadProgress) => void;
	signal?: AbortSignal;
}) {
	const avatar = await normalizeAvatarImage(input.file);
	return sdk.publicAssets.upload({
		purpose: "space_avatar",
		spaceId: input.spaceId,
		file: avatar.file,
		mimeType: avatar.mimeType,
		filename: `avatar.${avatar.extension}`,
		onProgress: input.onProgress,
		signal: input.signal,
	});
}

export class LikeStickerImageError extends Error {
	constructor(readonly reason: "format" | "size") {
		super(`Invalid like sticker image: ${reason}`);
	}
}

async function isAnimatedWebp(file: File) {
	const head = new Uint8Array(await file.slice(0, 21).arrayBuffer());
	const chunk = String.fromCharCode(...head.subarray(12, 16));
	return chunk === "VP8X" && (head[20] & 0x02) !== 0;
}

async function prepareLikeStickerImage(file: File) {
	let mimeType: string;
	try {
		mimeType = assertAvatarInputFile(file);
	} catch {
		throw new LikeStickerImageError("format");
	}
	const animated =
		mimeType === "image/gif" ||
		(mimeType === "image/webp" && (await isAnimatedWebp(file)));
	let prepared: { file: Blob; mimeType: string } = { file, mimeType };
	if (!animated) {
		const bitmap = await createImageBitmap(file, {
			imageOrientation: "from-image",
		}).catch(() => {
			throw new LikeStickerImageError("format");
		});
		try {
			const scale = Math.min(
				1,
				LIKE_STICKER_MAX_EDGE / Math.max(bitmap.width, bitmap.height),
			);
			const canvas = document.createElement("canvas");
			canvas.width = Math.max(1, Math.round(bitmap.width * scale));
			canvas.height = Math.max(1, Math.round(bitmap.height * scale));
			const context = canvas.getContext("2d");
			if (!context) throw new LikeStickerImageError("format");
			context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
			const blob = await new Promise<Blob | null>((resolve) =>
				canvas.toBlob(resolve, "image/webp", 0.9),
			);
			if (blob) prepared = { file: blob, mimeType: blob.type };
		} finally {
			bitmap.close();
		}
	}
	if (prepared.mimeType === "image/jpeg")
		throw new LikeStickerImageError("format");
	if (prepared.file.size > LIKE_STICKER_MAX_FILE_BYTES) {
		throw new LikeStickerImageError("size");
	}
	return prepared;
}

export async function uploadSpaceLikeStickerImage(input: {
	spaceId: string;
	file: File;
	onProgress?: (progress: PublicAssetUploadProgress) => void;
}) {
	const sticker = await prepareLikeStickerImage(input.file);
	return sdk.publicAssets.upload({
		purpose: "space_like_sticker",
		spaceId: input.spaceId,
		file: sticker.file,
		mimeType: sticker.mimeType,
		filename: `like-sticker.${sticker.mimeType.slice("image/".length)}`,
		onProgress: input.onProgress,
	});
}

export function uploadChatAttachmentImage(input: {
	spaceId?: string;
	sessionId?: string;
	file: File;
	mediaType: PublicAssetMimeType;
	filename: string;
	onProgress?: (progress: PublicAssetUploadProgress) => void;
	signal?: AbortSignal;
}) {
	return sdk.publicAssets.uploadChatImageAttachment({
		spaceId: input.spaceId,
		sessionId: input.sessionId,
		file: input.file,
		mimeType: input.mediaType,
		filename: input.filename,
		onProgress: input.onProgress,
		signal: input.signal,
	});
}

/**
 * Durable upload for a prepared chat image. When the image upload is refused it
 * is retried as a plain file durable, reported as `demoted`.
 */
export async function uploadChatImageDurable(
	input: Parameters<typeof uploadChatAttachmentImage>[0],
): Promise<{ publicUrl: string; demoted: boolean }> {
	try {
		const asset = await uploadChatAttachmentImage(input);
		return { publicUrl: asset.publicUrl, demoted: false };
	} catch (error) {
		if (input.signal?.aborted) throw error;
		console.warn("[chat-image] image specialization demoted to file durable", {
			name: input.filename,
			size: input.file.size,
			error,
		});
		const asset = await uploadChatAttachmentFile({
			spaceId: input.spaceId,
			sessionId: input.sessionId,
			file: input.file,
			filename: input.filename,
			onProgress: input.onProgress,
			signal: input.signal,
		});
		return { publicUrl: asset.publicUrl, demoted: true };
	}
}

/** Durable public upload for any chat file (no space required). */
export function uploadChatAttachmentFile(input: {
	spaceId?: string;
	sessionId?: string;
	file: File;
	filename?: string;
	onProgress?: (progress: PublicAssetUploadProgress) => void;
	signal?: AbortSignal;
}) {
	return sdk.publicAssets.uploadChatAttachment({
		spaceId: input.spaceId,
		sessionId: input.sessionId,
		file: input.file,
		mimeType: input.file.type || "application/octet-stream",
		filename: input.filename ?? input.file.name,
		onProgress: input.onProgress,
		signal: input.signal,
	});
}
