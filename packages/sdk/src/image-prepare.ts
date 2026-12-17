import {
	CONVERTIBLE_IMAGE_MIME_TYPES,
	imageMimeTypeFromPath,
	MODEL_IMAGE_MIME_TYPES,
	sniffImageMimeType,
	STORED_IMAGE,
} from "@cohub/protocol/core";

export type PreparedImageMimeType = "image/webp" | "image/jpeg";

export type PreparedImage = {
	kind: "image";
	blob: Blob;
	mimeType: PreparedImageMimeType;
	/** The input's name with the extension of `mimeType`. */
	name: string;
	width: number;
	height: number;
	/** The input's detected type, such as `image/bmp`. */
	sourceMimeType: string;
};

export type UnpreparedImage = {
	kind: "unsupported";
	/** Detected from the content, then the declared type, then the name; `null` when none says image. */
	mimeType: string | null;
	/** `not_raster`: not an image, or one kept as a file such as SVG. `undecodable`: this browser cannot decode it. */
	reason: "not_raster" | "undecodable";
};

export type PrepareImageOptions = {
	/** Longest edge in pixels; larger images are scaled down. Defaults to the stored chat image size. */
	maxEdge?: number;
	/** Encoder quality from 0 to 1. */
	quality?: number;
};

/** Raster types worth decoding in a browser; Safari also decodes HEIC. SVG and icons stay files. */
const PREPARABLE_IMAGE_MIME_TYPES: ReadonlySet<string> = new Set([
	...MODEL_IMAGE_MIME_TYPES,
	...CONVERTIBLE_IMAGE_MIME_TYPES,
	"image/heic",
	"image/heif",
]);

const declaredImageType = (file: { type?: string; name?: string }) => {
	const type = file.type?.split(";")[0]?.trim().toLowerCase();
	if (type?.startsWith("image/")) return type === "image/jpg" ? "image/jpeg" : type;
	return file.name ? imageMimeTypeFromPath(file.name) : null;
};

/** Whether `prepareImage` may turn this file into an upload-ready image, judged by its declared type and name. */
export function isPreparableImageFile(file: { type?: string; name?: string }): boolean {
	const type = declaredImageType(file);
	return type !== null && PREPARABLE_IMAGE_MIME_TYPES.has(type);
}

const ENCODINGS: ReadonlyArray<{ mimeType: PreparedImageMimeType; extension: string; qualityOffset: number }> = [
	{ mimeType: "image/webp", extension: "webp", qualityOffset: 0 },
	{ mimeType: "image/jpeg", extension: "jpg", qualityOffset: 0.02 },
];

type Decoded = { source: CanvasImageSource; width: number; height: number; close: () => void };

async function decode(blob: Blob): Promise<Decoded | null> {
	if (typeof createImageBitmap === "function") {
		const bitmap = await createImageBitmap(blob, { imageOrientation: "from-image" }).catch(() => null);
		if (bitmap) return { source: bitmap, width: bitmap.width, height: bitmap.height, close: () => bitmap.close() };
	}
	if (typeof Image !== "function") return null;
	const url = URL.createObjectURL(blob);
	try {
		const image = new Image();
		image.src = url;
		await image.decode();
		return { source: image, width: image.naturalWidth, height: image.naturalHeight, close: () => {} };
	} catch {
		return null;
	} finally {
		URL.revokeObjectURL(url);
	}
}

function createCanvas(width: number, height: number) {
	if (typeof OffscreenCanvas === "function") {
		const canvas = new OffscreenCanvas(width, height);
		return {
			context: canvas.getContext("2d"),
			encode: (type: string, quality: number) => canvas.convertToBlob({ type, quality }).catch(() => null),
		};
	}
	const canvas = document.createElement("canvas");
	canvas.width = width;
	canvas.height = height;
	return {
		context: canvas.getContext("2d"),
		encode: (type: string, quality: number) =>
			new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, type, quality)),
	};
}

const hasCanvas = () =>
	typeof OffscreenCanvas === "function" || (typeof document !== "undefined" && typeof document.createElement === "function");

/**
 * Turns an image a model may not accept, such as a BMP, or one larger than a chat needs, into a WebP
 * (JPEG where the browser cannot encode WebP) at most `maxEdge` pixels on its longest side, upright.
 * Files that are not raster images, and images this browser cannot decode (TIFF outside Safari),
 * come back as `unsupported` so the caller can upload them as plain files.
 * Needs a browser; in Node, upload the original and the server converts it.
 */
export async function prepareImage(
	file: Blob & { name?: string },
	options: PrepareImageOptions = {},
): Promise<PreparedImage | UnpreparedImage> {
	const sniffed = sniffImageMimeType(new Uint8Array(await file.slice(0, 32).arrayBuffer()));
	const mimeType = sniffed ?? declaredImageType(file);
	if (mimeType === null || !PREPARABLE_IMAGE_MIME_TYPES.has(mimeType)) {
		return { kind: "unsupported", mimeType, reason: "not_raster" };
	}
	if (!hasCanvas()) throw new Error("prepareImage needs a browser with canvas support");

	const decoded = await decode(file);
	if (!decoded?.width || !decoded.height) {
		decoded?.close();
		return { kind: "unsupported", mimeType, reason: "undecodable" };
	}
	try {
		const maxEdge = options.maxEdge ?? STORED_IMAGE.maxEdge;
		const scale = Math.min(1, maxEdge / Math.max(decoded.width, decoded.height));
		const width = Math.max(1, Math.round(decoded.width * scale));
		const height = Math.max(1, Math.round(decoded.height * scale));
		const canvas = createCanvas(width, height);
		if (!canvas.context) throw new Error("Canvas 2D is unavailable");
		canvas.context.drawImage(decoded.source, 0, 0, width, height);
		const quality = options.quality ?? STORED_IMAGE.quality / 100;
		for (const encoding of ENCODINGS) {
			const blob = await canvas.encode(encoding.mimeType, Math.min(1, quality + encoding.qualityOffset));
			// Browsers without the encoder fall back to PNG instead of failing.
			if (blob?.type !== encoding.mimeType) continue;
			const stem = (file.name ?? "image").replace(/\.[^.]+$/, "") || "image";
			return { kind: "image", blob, mimeType: encoding.mimeType, name: `${stem}.${encoding.extension}`, width, height, sourceMimeType: mimeType };
		}
		throw new Error("This browser cannot encode WebP or JPEG");
	} finally {
		decoded.close();
	}
}
