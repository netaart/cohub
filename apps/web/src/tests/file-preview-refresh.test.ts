import assert from "node:assert/strict";
import { test } from "node:test";
import {
	canKeepStreamPreview,
	classifyInlineFileFsChange,
} from "../lib/features/space/modules/file-workspace-utils.ts";
import { type FileView, fileContentKey } from "../lib/space-file-text.ts";

const video: FileView = {
	path: "movie.mp4",
	name: "movie.mp4",
	mimeType: "video/mp4",
	text: null,
	size: 37_053_720,
	mtimeMs: 1797324311388,
	readVersion: "v1",
	url: "stream-1",
	urlExpiresAt: Date.now() + 60_000,
};
const fresh = { ...video, url: "stream-2", urlExpiresAt: Date.now() + 120_000 };

test("preview identity follows the file version, not its access URL", () => {
	const key = fileContentKey(video, "space-a");
	assert.equal(key, fileContentKey(fresh, "space-a"));
	assert.notEqual(key, fileContentKey(fresh, "space-b"));
	assert.notEqual(
		key,
		fileContentKey({ ...fresh, readVersion: "v2" }, "space-a"),
	);
	assert.notEqual(
		fileContentKey({ ...video, readVersion: undefined }),
		fileContentKey({ ...fresh, readVersion: undefined }),
	);
});

test("resync keeps a valid stream but renews expired or changed previews", () => {
	assert.ok(canKeepStreamPreview(video, fresh));
	assert.ok(!canKeepStreamPreview({ ...video, urlExpiresAt: 0 }, fresh));
	assert.ok(!canKeepStreamPreview(video, { ...fresh, readVersion: "v2" }));
	assert.ok(!canKeepStreamPreview(video, { ...fresh, path: "other.mp4" }));
	assert.ok(
		!canKeepStreamPreview(video, { ...fresh, urlExpiresAt: undefined }),
	);
});

test("older streams without a read version still track size and modification time", () => {
	const old = { ...video, readVersion: undefined };
	const next = { ...fresh, readVersion: undefined };
	assert.ok(canKeepStreamPreview(old, next));
	assert.ok(!canKeepStreamPreview(old, { ...next, size: next.size + 1 }));
	assert.ok(!canKeepStreamPreview(old, { ...next, mtimeMs: next.mtimeMs + 1 }));
});

test("watcher hints cannot confirm an exact stream version", () => {
	assert.equal(
		classifyInlineFileFsChange({
			change: { kind: "modify", size: video.size, mtimeMs: video.mtimeMs },
			current: video,
			dirty: false,
			ownMutation: false,
		}),
		"refresh",
	);
});
