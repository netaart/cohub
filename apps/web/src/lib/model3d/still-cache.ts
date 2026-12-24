const CACHE = "cohub-model-stills-v2";
const RETIRED = ["cohub-model-stills-v1"];
const LIMIT = 64;

const request = (key: string) =>
	`https://cohub.invalid/model-still/${encodeURIComponent(key)}`;

let purged = false;

function storage() {
	if (typeof caches === "undefined") return null;
	if (!purged) {
		purged = true;
		for (const name of RETIRED) void caches.delete(name).catch(() => {});
	}
	return caches.open(CACHE);
}

export async function readModelStillBlob(key: string): Promise<Blob | null> {
	try {
		const response = await (await storage())?.match(request(key));
		return response ? await response.blob() : null;
	} catch {
		return null;
	}
}

export async function readModelStill(key: string): Promise<ImageBitmap | null> {
	try {
		const blob = await readModelStillBlob(key);
		return blob ? await createImageBitmap(blob) : null;
	} catch {
		return null;
	}
}

export async function writeModelStill(
	key: string,
	still: ImageBitmap,
): Promise<Blob | null> {
	if (typeof OffscreenCanvas === "undefined") return null;
	const canvas = new OffscreenCanvas(still.width, still.height);
	canvas.getContext("2d")?.drawImage(still, 0, 0);
	const blob = await canvas.convertToBlob({
		type: "image/webp",
		quality: 0.85,
	});
	if (typeof caches !== "undefined")
		void (async () => {
			const cache = await caches.open(CACHE);
			await cache.put(
				request(key),
				new Response(blob, { headers: { "Content-Type": blob.type } }),
			);
			const keys = await cache.keys();
			for (const stale of keys.slice(0, Math.max(0, keys.length - LIMIT)))
				await cache.delete(stale);
		})().catch(() => {});
	return blob;
}

export function saveModelStill(key: string, still: ImageBitmap): void {
	void writeModelStill(key, still).catch(() => {});
}

export async function clearModelStills(): Promise<void> {
	if (typeof caches !== "undefined")
		await Promise.all([CACHE, ...RETIRED].map((name) => caches.delete(name)));
}
