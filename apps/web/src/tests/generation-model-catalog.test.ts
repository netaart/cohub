import assert from "node:assert/strict";
import { test } from "node:test";
import { getGenerationModelPickerItems } from "../lib/generation-model-catalog.ts";

const models = [
	{ model: "image-fast", title: "Fast Image" },
	{ model: "image-pro", title: "Pro Image", hidden: true },
	{ model: "video-pro", title: "Pro Video", hidden: true },
];

function ids(query?: string, selectedModelIds?: Iterable<string>) {
	return getGenerationModelPickerItems(models, { query, selectedModelIds }).map(
		(model) => model.model,
	);
}

test("generation picker reveals hidden models only by exact id or selection", () => {
	const snapshot = structuredClone(models);
	assert.deepEqual(ids(), ["image-fast"]);
	assert.deepEqual(ids("image"), ["image-fast"]);
	assert.deepEqual(ids("Pro Image"), []);
	assert.deepEqual(ids("image-proo"), []);
	assert.deepEqual(ids("IMAGE-PRO"), []);
	assert.deepEqual(ids("image-pro"), ["image-pro"]);
	assert.deepEqual(ids(undefined, ["video-pro"]), ["image-fast", "video-pro"]);
	assert.deepEqual(ids("video", ["video-pro"]), ["video-pro"]);
	assert.deepEqual(models, snapshot);
});
