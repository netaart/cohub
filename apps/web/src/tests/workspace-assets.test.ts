import assert from "node:assert/strict";
import test from "node:test";
import { createWorkspaceAssetLoader } from "#lib/workspace-assets.ts";

test("workspace assets share one load per path", async () => {
	let loads = 0;
	const load = createWorkspaceAssetLoader(async (path) => {
		loads += 1;
		return { src: `https://cdn.test/${path}`, mimeType: null };
	}, new AbortController().signal);

	const first = load("images/cat.png");
	assert.equal(first, load("images/cat.png"));
	assert.equal((await first).src, "https://cdn.test/images/cat.png");
	assert.equal(loads, 1);
});
