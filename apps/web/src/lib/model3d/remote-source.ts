import { type ModelFormat, modelFormatForPath } from "@cohub/protocol/fs";
import type { ModelSource } from "@neta-art/cohub/board/render";
import { pending } from "#lib/lazy-module.ts";
import { urlBasename } from "#lib/media-download.ts";

export type RemoteModel = {
	url: string;
	name?: string;
	format?: ModelFormat | null;
	mimeType?: string | null;
	size?: number | null;
};

export const MODEL_AUTO_LOAD_BYTES = 24 * 1024 ** 2;

export const modelRenderer = () =>
	import.meta.env.SSR ? pending() : import("@neta-art/cohub/board/render");

export function remoteModelSource(model: RemoteModel): ModelSource | null {
	const { url } = model;
	const basename = urlBasename(url);
	const format =
		model.format ?? modelFormatForPath(basename ?? "", model.mimeType);
	if (!format) return null;
	const remote = /^https?:/i.test(url);
	const name = model.name ?? basename ?? `model.${format}`;
	return {
		key: url,
		name,
		format,
		size: model.size ?? null,
		async read(options) {
			const { fetchModelBytes } = await modelRenderer();
			return fetchModelBytes(url, { ...options, expectedSize: this.size });
		},
		async references(reference, signal) {
			if (!remote) return null;
			return (await modelRenderer()).urlModelReferences(url)(reference, signal);
		},
	};
}

const sizes = new Map<string, Promise<number | null>>();

export function remoteModelSize(url: string): Promise<number | null> {
	if (url.startsWith("data:")) {
		const bytes = Math.floor((url.length - url.indexOf(",") - 1) * 0.75);
		return Promise.resolve(bytes);
	}
	if (!/^https?:/i.test(url)) return Promise.resolve(null);
	let size = sizes.get(url);
	if (!size) {
		size = fetch(url, { method: "HEAD", signal: AbortSignal.timeout(4000) })
			.then((response) => {
				const length = Number(response.headers.get("content-length"));
				return response.ok && length > 0 ? length : null;
			})
			.catch(() => null);
		sizes.set(url, size);
		void size.then((length) => {
			if (length === null && sizes.get(url) === size) sizes.delete(url);
		});
		if (sizes.size > 64) sizes.delete(sizes.keys().next().value as string);
	}
	return size;
}
