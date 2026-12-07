import assert from "node:assert/strict";
import test from "node:test";
import { mediaFilename } from "#lib/media-download.ts";

test("media filenames come from the name, URL or type and never carry path characters", () => {
	const cases: Array<[Parameters<typeof mediaFilename>[0], string]> = [
		[{ src: "blob:x", type: "image", filename: "cat.webp" }, "cat.webp"],
		[
			{
				src: "https://cdn.example.com/a/b/Sunset%20v2.png?sig=1",
				type: "image",
			},
			"Sunset v2.png",
		],
		[
			{
				src: "https://cdn.example.com/files/7f3a",
				type: "audio",
				mimeType: "audio/wav",
			},
			"7f3a.wav",
		],
		[{ src: "data:image/jpeg;base64,AAAA", type: "image" }, "image.jpg"],
		[{ src: "blob:x", type: "video" }, "video.mp4"],
		[{ src: "blob:x", type: "image", filename: "a/b:c?.png" }, "a-b-c-.png"],
	];
	for (const [input, filename] of cases) {
		assert.equal(mediaFilename(input), filename);
	}
});
