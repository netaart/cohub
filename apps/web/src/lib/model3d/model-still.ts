import type { ModelSource } from "@neta-art/cohub/board/render";
import { modelRenderer, remoteModelSize } from "#lib/model3d/remote-source.ts";
import {
	readModelStillBlob,
	writeModelStill,
} from "#lib/model3d/still-cache.ts";

// A still downloads and decodes the whole model. Serialize the work, not just the draw.
const STILL_LIMIT = 8 * 1024 ** 2;
let queue = Promise.resolve();
type StillJob = {
	controller: AbortController;
	users: number;
	result: Promise<Blob | null>;
};
const pending = new Map<string, StillJob>();

function enqueue(source: ModelSource, key: string): StillJob {
	const controller = new AbortController();
	const result = queue
		.then(() => render(source, key, controller.signal))
		.catch(() => null);
	const job = { controller, result, users: 0 };
	pending.set(key, job);
	queue = result.then(() => {
		if (pending.get(key) === job) pending.delete(key);
	});
	return job;
}

async function render(source: ModelSource, key: string, signal: AbortSignal) {
	signal.throwIfAborted();
	const size = await remoteModelSize(source.key);
	if (!size || size > STILL_LIMIT || signal.aborted) return null;
	if (import.meta.env.SSR) return null;
	const [{ loadModelEngine }] = await Promise.all([
		modelRenderer(),
		import("#lib/model3d/decoders.ts"),
	]);
	const { renderModelStill } = await loadModelEngine();
	const { image } = await renderModelStill(source, {
		signal: AbortSignal.any([signal, AbortSignal.timeout(60_000)]),
		maxBytes: STILL_LIMIT,
	});
	try {
		return await writeModelStill(key, image);
	} finally {
		image.close();
	}
}

export async function modelStill(
	source: ModelSource,
	cachedOnly: boolean,
	signal: AbortSignal,
) {
	if (!/^https?:/i.test(source.key)) return null;
	const key = `generation:${source.key}`;
	const cached = await readModelStillBlob(key);
	if (cached || signal.aborted) return cached;
	let job = pending.get(key);
	if (!job) {
		const connection = (
			navigator as Navigator & { connection?: { saveData?: boolean } }
		).connection;
		if (
			cachedOnly ||
			connection?.saveData ||
			matchMedia("(pointer: coarse)").matches ||
			typeof OffscreenCanvas === "undefined"
		)
			return null;
		job = enqueue(source, key);
	}
	job.users++;
	const release = () => {
		if (--job.users === 0 && pending.get(key) === job) {
			pending.delete(key);
			job.controller.abort();
		}
	};
	signal.addEventListener("abort", release, { once: true });
	try {
		return await job.result;
	} finally {
		signal.removeEventListener("abort", release);
	}
}
