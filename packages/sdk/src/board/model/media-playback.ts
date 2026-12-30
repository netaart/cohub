import { parseBoardMediaSource } from "@cohub/protocol/board-model";
import { getMediaResourceTitle } from "./media.js";
import type { BoardSceneItem } from "./scene.js";
import { rankedTaskArtifacts } from "@cohub/protocol";
import type { ResolvedFile, ResolveFileOptions } from "../../media.js";

export type BoardAssetSource = {
	resolveFile: (path: string, options?: ResolveFileOptions) => Promise<ResolvedFile | null>;
	subscribe?: (listener: (path: string) => void) => () => void;
};

export async function resolveBoardMediaUrl(
	src: string,
	source: BoardAssetSource,
	purpose: "preview" | "playback" = "preview",
): Promise<string | null> {
	const parsed = parseBoardMediaSource(src);
	if (!parsed) return null;
	if (parsed.kind === "url") return parsed.value;
	return (await source.resolveFile(parsed.value, { purpose }))?.url ?? null;
}

export type BoardPlayableMedia = {
	id: string;
	kind: "video" | "audio";
	title: string;
	durationMs?: number;
	resolveUrl: () => Promise<string | null>;
	invalidateUrl: () => void;
};

type Playback = BoardPlayableMedia & {
	path?: string;
	sourceKey: string;
	resolveSource: () => Promise<ResolvedFile | null>;
};

const pendingUrls = new Map<string, Promise<ResolvedFile | null>>();
const sourceIds = new WeakMap<BoardAssetSource, number>();
let nextSourceId = 1;

function sourceId(source: BoardAssetSource) {
	let id = sourceIds.get(source);
	if (id === undefined) {
		id = nextSourceId;
		nextSourceId += 1;
		sourceIds.set(source, id);
	}
	return id;
}

// Only the file resolver knows whether a previously issued URL is still usable.
function pendingSource(key: string, resolve: () => Promise<ResolvedFile | null>) {
	const current = pendingUrls.get(key);
	if (current) return current;
	const pending = resolve().catch(() => null).finally(() => {
		if (pendingUrls.get(key) === pending) pendingUrls.delete(key);
	});
	pendingUrls.set(key, pending);
	return pending;
}

export function playableBoardMediaList(
	item: BoardSceneItem | null,
	assetSource: BoardAssetSource,
): Playback[] {
	if (item?.type === "video" || item?.type === "audio") {
		const path = item.props.src;
		const source = parseBoardMediaSource(path);
		if (!source) return [];
		const version = item.props.snapshot?.mtimeMs ?? "unknown";
		const sourceKey = `${sourceId(assetSource)}:${item.type}:${source.kind}:${path}:${version}`;
		const resolveSource = () => pendingSource(sourceKey, async () =>
			source.kind === "url" ? { url: source.value } : assetSource.resolveFile(source.value, { purpose: "playback" }),
		);
		const durationMs = item.type === "audio" ? item.props.snapshot?.durationMs : undefined;
		return [
			{
				id: item.id,
				kind: item.type,
				title: item.props.snapshot?.title ?? getMediaResourceTitle(path),
				...(durationMs ? { durationMs } : {}),
				...(source.kind === "file" && { path: source.value }),
				sourceKey,
				resolveSource,
				resolveUrl: async () => (await resolveSource())?.url ?? null,
				invalidateUrl: () => pendingUrls.delete(sourceKey),
			},
		];
	}
	if (item?.type !== "task") return [];
	return rankedTaskArtifacts(item.props.snapshot.artifacts)
		.filter(
			(artifact) => artifact.type === "video" || artifact.type === "audio",
		)
		.map((artifact) => ({
			id: artifact.id,
			kind: artifact.type,
			title: artifact.title ?? item.props.snapshot.title,
			...(artifact.durationMs ? { durationMs: artifact.durationMs } : {}),
			sourceKey: `${artifact.type}:${artifact.url}`,
			resolveSource: () => Promise.resolve({ url: artifact.url }),
			resolveUrl: () => Promise.resolve(artifact.url),
			invalidateUrl: () => {},
		}));
}

export function playableBoardMedia(
	item: BoardSceneItem | null,
	assetSource: BoardAssetSource,
	artifactId?: string | null,
): Playback | null {
	const media = playableBoardMediaList(item, assetSource);
	return media.find((entry) => entry.id === artifactId) ?? media[0] ?? null;
}

export function resetBoardPlaybackUrlCache() {
	pendingUrls.clear();
}
