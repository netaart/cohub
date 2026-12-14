export type DownloadableMedia = {
	src: string;
	type: "image" | "video" | "audio" | "3d";
	filename?: string;
	mimeType?: string;
};

const EXTENSION_BY_MIME: Record<string, string> = {
	"image/png": "png",
	"image/jpeg": "jpg",
	"image/webp": "webp",
	"image/gif": "gif",
	"image/avif": "avif",
	"image/svg+xml": "svg",
	"video/mp4": "mp4",
	"video/webm": "webm",
	"video/quicktime": "mov",
	"audio/mpeg": "mp3",
	"audio/mp4": "m4a",
	"audio/aac": "aac",
	"audio/wav": "wav",
	"audio/x-wav": "wav",
	"audio/ogg": "ogg",
	"audio/flac": "flac",
	"model/gltf-binary": "glb",
	"model/gltf+json": "gltf",
	"model/stl": "stl",
	"model/obj": "obj",
	"model/vnd.usdz+zip": "usdz",
	"model/3mf": "3mf",
	"model/fbx": "fbx",
};
const DEFAULT_EXTENSION = {
	image: "png",
	video: "mp4",
	audio: "mp3",
	"3d": "glb",
} as const;
const EXTENSION_PATTERN = /\.[a-z0-9]{2,5}$/i;
const UNSAFE_CHARS = /[\\/:*?"<>|]+/g;

export function urlBasename(src: string) {
	if (!/^https?:/i.test(src)) return null;
	try {
		const segment = new URL(src).pathname.split("/").filter(Boolean).pop();
		return segment ? decodeURIComponent(segment) : null;
	} catch {
		return null;
	}
}

function dataUrlMime(src: string) {
	return /^data:([^;,]+)/i.exec(src)?.[1] ?? null;
}

/** A safe filename that always carries an extension. */
export function mediaFilename(media: DownloadableMedia): string {
	const base =
		(media.filename ?? urlBasename(media.src) ?? "")
			.replace(UNSAFE_CHARS, "-")
			.trim() || media.type;
	if (EXTENSION_PATTERN.test(base)) return base;
	const mime = (media.mimeType ?? dataUrlMime(media.src))?.toLowerCase();
	const extension =
		(mime && EXTENSION_BY_MIME[mime]) ?? DEFAULT_EXTENSION[media.type];
	return `${base}.${extension}`;
}

export function modelFilename(
	src: string,
	mimeType?: string | null,
	declared?: string,
) {
	const mime = mimeType?.split(";", 1)[0]?.toLowerCase();
	const extension = (mime && EXTENSION_BY_MIME[mime]) || declared;
	const base = urlBasename(src) ?? "model";
	const filename =
		extension && !base.toLowerCase().endsWith(`.${extension}`)
			? `${base.replace(EXTENSION_PATTERN, "")}.${extension}`
			: base;
	return mediaFilename({ type: "3d", src, filename, mimeType: mime });
}

export async function fetchMediaFile(media: DownloadableMedia): Promise<File> {
	// An <img> may have cached it without CORS; reuse would fail the read.
	const response = await fetch(media.src, { cache: "no-store" });
	if (!response.ok)
		throw new Error(`Media request failed with status ${response.status}.`);
	const blob = await response.blob();
	const type = blob.type || media.mimeType || "";
	return new File([blob], mediaFilename({ ...media, mimeType: type }), {
		type,
	});
}
