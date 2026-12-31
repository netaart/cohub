import assert from "node:assert/strict";
import test from "node:test";
import { setImmediate } from "node:timers/promises";
import {
	createWorkspaceAssetLoader,
	workspaceStream,
} from "#lib/workspace-assets.ts";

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

test("expired playback resumes at the same position only for the same version", async () => {
	for (const readVersion of ["v1", "v2"]) {
		let loads = 0;
		const load = createWorkspaceAssetLoader(
			async () => ({
				src: `stream-${++loads}`,
				mimeType: "video/mp4",
				readVersion: loads === 1 ? "v1" : readVersion,
				urlExpiresAt: loads === 1 ? 0 : Date.now() + 120_000,
			}),
			new AbortController().signal,
		);
		const first = await load("clip.mp4");
		const element = Object.assign(new EventTarget(), {
			src: first.src,
			isConnected: true,
			currentTime: 31,
			playbackRate: 1.5,
			paused: false,
			play: async () => {
				element.paused = false;
			},
		});
		const attach = workspaceStream(first, () => load("clip.mp4"));
		assert.ok(attach);
		const dispose = attach(element as unknown as HTMLMediaElement);
		element.dispatchEvent(new Event("error"));
		await setImmediate();
		assert.equal(loads, 2);
		assert.equal(element.src, "stream-2");
		Object.assign(element, { currentTime: 0, playbackRate: 1, paused: true });
		element.dispatchEvent(new Event("loadedmetadata"));
		if (readVersion === "v1") {
			assert.equal(element.currentTime, 31);
			assert.equal(element.playbackRate, 1.5);
			assert.equal(element.paused, false);
		} else {
			assert.equal(element.currentTime, 0);
			assert.equal(element.paused, true);
		}
		dispose();
	}
});
