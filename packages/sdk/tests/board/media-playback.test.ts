import assert from "node:assert/strict";
import { test } from "node:test";
import { playableBoardMedia } from "../../src/board/model/media-playback.js";
import { sceneItem } from "./fixtures.js";

test("Board playback shares pending reads but returns to the file resolver for replay", async () => {
	let reads = 0;
	const source = { resolveFile: async () => ({ url: `stream-${++reads}` }) };
	const clip = (x: number, src: string) => {
		const player = playableBoardMedia(
			sceneItem("clip", { type: "video", position: { x, y: 0 }, props: { src } }), source,
		);
		assert.ok(player);
		return player;
	};
	const player = clip(0, "a.mp4");
	assert.deepEqual(await Promise.all([player.resolveUrl(), player.resolveUrl()]), ["stream-1", "stream-1"]);
	assert.equal(await player.resolveUrl(), "stream-2");
	assert.equal(player.sourceKey, clip(20, "a.mp4").sourceKey);
	assert.notEqual(player.sourceKey, clip(0, "b.mp4").sourceKey);
});
