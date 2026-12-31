import { streamAccess } from "#lib/media/stream-access.ts";
import {
	normalizeWorkspaceFileLink,
	parsePublicFileHref,
} from "#lib/workspace-file-links.ts";

export type WorkspaceAsset = {
	src: string;
	mimeType: string | null;
	readVersion?: string;
	urlExpiresAt?: number;
};

export type ResolveWorkspaceAsset = ((
	path: string,
	options: { signal: AbortSignal },
) => Promise<WorkspaceAsset>) & {
	onChange?: (listener: (path: string) => void) => () => void;
};

/**
 * Raised when the viewer cannot read workspace files at all, e.g. a shared
 * session viewed with minimal access. Surfaces render a lightweight placeholder
 * instead of a broken asset, and no request is issued.
 */
export class WorkspaceAssetAccessError extends Error {
	override name = "WorkspaceAssetAccessError";

	constructor(message = "No access to workspace files") {
		super(message);
	}
}

/** Resolver for surfaces where the viewer has no workspace file access. */
export const denyWorkspaceAsset: ResolveWorkspaceAsset = () =>
	Promise.reject(new WorkspaceAssetAccessError());

export function workspaceStream(
	asset: WorkspaceAsset,
	load: () => Promise<WorkspaceAsset>,
) {
	const access = ({ src, readVersion, urlExpiresAt }: WorkspaceAsset) => ({
		url: src,
		readVersion,
		urlExpiresAt,
	});
	return streamAccess(access(asset), async () => access(await load()));
}

export function createWorkspaceAssetLoader(
	resolve: ResolveWorkspaceAsset,
	signal: AbortSignal,
	concurrency = 4,
) {
	const pending = new Map<string, Promise<WorkspaceAsset>>();
	const lanes = Array.from({ length: Math.max(1, concurrency) }, () =>
		Promise.resolve(),
	);
	let nextLane = 0;

	const load = (path: string) => {
		const cached = pending.get(path);
		if (cached) return cached;
		const lane = nextLane++ % lanes.length;
		const request = lanes[lane].then(() => resolve(path, { signal }));
		const forget = () => {
			if (pending.get(path) === request) pending.delete(path);
		};
		lanes[lane] = request.then((asset) => {
			if (asset.urlExpiresAt !== undefined) forget();
		}, forget);
		pending.set(path, request);
		return request;
	};
	load.invalidate = (path: string) => pending.delete(path);
	return load;
}

function resolveWorkspaceAssetPath(reference: string, basePath: string | null) {
	return normalizeWorkspaceFileLink(reference, { basePath });
}

const WORKSPACE_ASSET_SELECTORS = [
	["img[src]", "src"],
	["audio[src]", "src"],
	["video[src]", "src"],
	["source[src]", "src"],
	["video[poster]", "poster"],
] as const;

const ASSET_TAG = /<(?:img|audio|video|source)\b/i;

export function prepareMarkdownAssetHtml(
	html: string,
	options: {
		basePath?: string | null;
		/** Only extract workspace assets when a resolver will load them. */
		extractWorkspaceAssets?: boolean;
		/** Builds an absolute URL for `/p/{spaceId}/{path}` public files. */
		publicFileUrl?: (spaceId: string, path: string) => string | null;
	} = {},
) {
	if (typeof document === "undefined") return html;
	const {
		basePath = null,
		extractWorkspaceAssets = false,
		publicFileUrl,
	} = options;
	if (
		!html.includes("/p/") &&
		(!extractWorkspaceAssets || !ASSET_TAG.test(html))
	)
		return html;

	const template = document.createElement("template");
	template.innerHTML = html;

	// Explicit `/p/{spaceId}/{path}` references point straight at the public CDN;
	// they are never read from the workspace and keep the referenced Space. This
	// runs regardless of whether a workspace resolver is available.
	if (publicFileUrl) {
		for (const anchor of template.content.querySelectorAll<HTMLAnchorElement>(
			"a[href]",
		)) {
			const reference = anchor.getAttribute("href")?.trim();
			if (!reference) continue;
			const publicFile = parsePublicFileHref(reference);
			if (!publicFile) continue;
			const url = publicFileUrl(publicFile.spaceId, publicFile.path);
			if (!url) continue;
			anchor.setAttribute("href", url);
			if (!anchor.hasAttribute("target")) {
				anchor.dataset.cohubAutoTarget = "blank";
				anchor.setAttribute("target", "_blank");
			}
			anchor.setAttribute("rel", "noopener noreferrer");
		}
	}

	for (const [selector, attribute] of WORKSPACE_ASSET_SELECTORS) {
		for (const element of template.content.querySelectorAll<HTMLElement>(
			selector,
		)) {
			const reference = element.getAttribute(attribute)?.trim();
			if (!reference) continue;
			const publicFile = publicFileUrl ? parsePublicFileHref(reference) : null;
			if (publicFile) {
				const url = publicFileUrl?.(publicFile.spaceId, publicFile.path);
				if (url) element.setAttribute(attribute, url);
				continue;
			}
			if (!extractWorkspaceAssets) continue;
			const path = resolveWorkspaceAssetPath(reference, basePath);
			if (!path) continue;
			if (attribute === "src") element.dataset.workspaceAssetSrc = path;
			else element.dataset.workspaceAssetPoster = path;
			const parent = element.parentElement;
			const stateElement =
				element.tagName === "SOURCE" &&
				(parent?.tagName === "AUDIO" || parent?.tagName === "VIDEO")
					? parent
					: element;
			stateElement.dataset.workspaceAssetState = "loading";
			stateElement.setAttribute("aria-busy", "true");
			element.removeAttribute(attribute);
		}
	}

	return template.innerHTML;
}
