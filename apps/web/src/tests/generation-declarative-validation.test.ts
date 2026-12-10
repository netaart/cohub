import assert from "node:assert/strict";
import { test } from "node:test";
import {
	type BoardGenerationReference,
	validateBoardGenerationInput,
	validateBoardGenerationParameters,
} from "../lib/board/board-generation.ts";
import { isValidCachedGenerationModel } from "../lib/stores/generation-models-validation.ts";

const meshy = {
	schema: "neta.generation.model.v1",
	model: "meshy",
	content: { input: [{ type: "text" }] },
};
const formats = {
	type: "array",
	items: { type: "string", enum: ["glb", "obj", "fbx"] },
	min: 1,
	max: 2,
	unique: true,
};
const duration = {
	type: "integer",
	ranges: [
		{ min: -1, max: -1 },
		{ min: 4, max: 30 },
	],
};

function cached(declaration: unknown) {
	assert.ok(isValidCachedGenerationModel(declaration));
	return declaration;
}

function reference(
	type: BoardGenerationReference["type"],
	role?: string,
): BoardGenerationReference {
	return {
		id: type,
		label: type,
		type,
		url: `https://example.com/${type}`,
		role,
	};
}

test("both cache schemas retain arrays, numeric constraints and role declarations", () => {
	for (const schema of [
		"neta.generation.model.v1",
		"neta.generation.model.v2",
	]) {
		cached({
			...meshy,
			schema,
			content: {
				input: [
					{ type: "image", roleSpecs: { first_frame: { required: true } } },
				],
			},
			parameters: {
				target_formats: formats,
				duration,
				fps: { type: "number", values: [24, 30] },
			},
		});
	}
	assert.equal(
		isValidCachedGenerationModel({
			...meshy,
			schema: "neta.generation.model.v3",
		}),
		false,
	);
});

test("invalid cached constraints are rejected at the declaration boundary", () => {
	for (const spec of [
		{ ...formats, items: { type: "boolean" } },
		{ ...formats, items: null },
		{ ...formats, min: -1 },
		{ ...formats, max: 0 },
		{ ...formats, unique: 1 },
		{ ...formats, default: "glb" },
		{ ...formats, examples: {} },
		{ ...duration, ranges: [{ min: 4 }] },
		{ ...duration, ranges: [{ min: 4, max: 1 }] },
		{ type: "number", values: ["30"] },
		{ type: "number", multipleOf: 0 },
		{ type: "integer", disallow: false },
		{ type: "integer", dimensions: {} },
		{ type: "string", min: 1 },
		{ type: "string", minLength: -1 },
		{ type: "string", maxBytes: 0 },
		{ type: "string", pattern: "[" },
		{ type: "string", dimensions: { allow: [1] } },
		{ type: "string", dimensions: { pixels: { max: "1K" } } },
		{ type: "boolean", const: 0 },
		{ type: "boolean", enum: [] },
		{ type: "object", properties: { seed: { type: "integer", enum: [] } } },
		{ type: "object", sdkOnly: "yes" },
	]) {
		assert.equal(
			isValidCachedGenerationModel({ ...meshy, parameters: { field: spec } }),
			false,
			JSON.stringify(spec),
		);
	}
	for (const spec of [
		{ roleSpecs: [] },
		{ roleSpecs: { first_frame: null } },
		{ roleSpecs: { first_frame: { required: 1 } } },
		{ roleCounts: { frame: { min: -1 } } },
		{ maxCodePoints: 1.5 },
		{ requires: ["picture"] },
		{ media: [] },
	]) {
		assert.equal(
			isValidCachedGenerationModel({
				...meshy,
				content: { input: [{ type: "image", ...spec }] },
			}),
			false,
			JSON.stringify(spec),
		);
	}
});

test("dimensions accept declared literals and check numeric sizes", () => {
	const sizeSpec = {
		type: "string",
		default: "auto",
		examples: ["original", "1x2"],
		dimensions: { allow: ["1K"], min: 64, max: 2048, multipleOf: 8 },
	};
	const model = cached({ ...meshy, parameters: { size: sizeSpec } });
	for (const size of ["auto", "original", "1K", "512x1024"]) {
		assert.equal(validateBoardGenerationParameters(model, { size }), null);
	}
	for (const size of ["wide", "1x2", "512x65", "3000x1024"]) {
		assert.notEqual(validateBoardGenerationParameters(model, { size }), null);
	}
});

test("Board validates prompt lengths in UTF-16 units and Unicode code points", () => {
	const input = { prompt: "你好", references: [] };
	const model = cached({
		...meshy,
		model: "qwen-audio-3.1-tts-flash",
		content: { input: [{ type: "text", required: true }] },
	});
	assert.equal(validateBoardGenerationInput({ ...input, model }), null);
	const limited = cached({
		...meshy,
		content: {
			input: [
				{ type: "text", nonEmpty: true, minCodePoints: 2, maxChars: 3 },
				{ type: "audio" },
			],
		},
	});
	for (const [prompt, expected] of [
		["🌍", "Enter at least 2 characters."],
		["🌍🌍", "Enter at most 3 characters."],
		[" 🌍好 ", null],
	] as const) {
		assert.equal(
			validateBoardGenerationInput({ ...input, model: limited, prompt }),
			expected,
		);
	}
	assert.equal(
		validateBoardGenerationInput({
			model: limited,
			prompt: "  ",
			references: [reference("audio")],
		}),
		null,
	);
});

test("Board checks array length, uniqueness and the declared item type", () => {
	const model = cached({ ...meshy, parameters: { target_formats: formats } });
	for (const [target_formats, valid] of [
		[["glb", "obj"], true],
		[[], false],
		["glb", false],
		[["obj", "obj"], false],
		[["fbx", "glb", "obj"], false],
		[["png"], false],
	] as const) {
		assert.equal(
			validateBoardGenerationParameters(model, { target_formats }) === null,
			valid,
		);
	}
	for (const [items, good, bad] of [
		[{ type: "integer", min: 1, max: 5 }, [1, 5], [2.5]],
		[{ type: "number", min: 1, max: 5 }, [1.5], [6]],
		[{ type: "object" }, [{ format: "glb" }], ["glb"]],
	] as const) {
		const model = cached({
			...meshy,
			parameters: { list: { type: "array", items } },
		});
		assert.equal(
			validateBoardGenerationParameters(model, { list: good }),
			null,
		);
		assert.notEqual(
			validateBoardGenerationParameters(model, { list: bad }),
			null,
		);
	}
});

test("Board honors numeric ranges, discrete values, steps and string constraints", () => {
	for (const [spec, good, bad] of [
		[duration, [-1, 4, 30], [0, 3, 31]],
		[
			{ type: "integer", values: [24, 30, 60], disallow: [60] },
			[24, 30],
			[25, 60],
		],
		[{ type: "number", multipleOf: 0.1 }, [0.3], [0.35]],
		[
			{
				type: "string",
				nonEmpty: true,
				minLength: 2,
				maxLength: 3,
				pattern: "^[a-z]+$",
			},
			["ab"],
			["  ", "a", "ab1", "abcd"],
		],
	] as const) {
		const model = cached({ ...meshy, parameters: { field: spec } });
		for (const field of good)
			assert.equal(validateBoardGenerationParameters(model, { field }), null);
		for (const field of bad)
			assert.notEqual(
				validateBoardGenerationParameters(model, { field }),
				null,
			);
	}
});

test("role limits count each media type separately and maxMedia counts all references", () => {
	const model = cached({
		...meshy,
		content: {
			maxMedia: 3,
			input: [
				{ type: "image", roleSpecs: { frame: { required: true, max: 1 } } },
				{ type: "video", roleCounts: { frame: { min: 1, max: 2 } } },
				{ type: "audio" },
			],
		},
	});
	const image = reference("image", "frame");
	const video = reference("video", "frame");
	const validate = (...references: BoardGenerationReference[]) =>
		validateBoardGenerationInput({ model, prompt: "", references });
	assert.equal(validate(image, video, video), null);
	assert.equal(validate(video), "Add frame image input.");
	assert.equal(
		validate(image, image, video),
		"Use at most 1 frame image input.",
	);
	assert.equal(validate(image), "Add at least 1 frame video input.");
	assert.equal(
		validate(image, video, video, reference("audio")),
		"Use at most 3 media references.",
	);
});

test("only the selected or default operation extends the common declaration", () => {
	const operation = {
		type: "string",
		enum: ["generate", "edit"],
		default: "generate",
	};
	const declaration = {
		...meshy,
		parameters: {
			operation,
			seed: { type: "integer", min: 0, optional: true },
		},
		operations: {
			generate: { parameters: { duration } },
			edit: {
				content: { input: [{ type: "image", required: true }] },
				parameters: { target_formats: formats },
			},
		},
	};
	const model = cached(declaration);
	const input = { model, references: [], prompt: "a tree" };
	assert.equal(validateBoardGenerationInput(input), null);
	const editInput = { ...input, parameters: { operation: "edit" } };
	assert.equal(validateBoardGenerationInput(editInput), "Add image input.");
	assert.equal(
		validateBoardGenerationInput({
			...editInput,
			references: [reference("image")],
		}),
		null,
	);
	assert.equal(
		validateBoardGenerationInput({
			...input,
			parameters: { operation: "unknown" },
		}),
		null,
	);
	assert.equal(validateBoardGenerationParameters(model, {}), "Set duration.");
	assert.equal(validateBoardGenerationParameters(model, { duration: 4 }), null);
	assert.equal(
		validateBoardGenerationParameters(model, { operation: "edit" }),
		"Set target formats.",
	);
	assert.equal(
		validateBoardGenerationParameters(model, {
			operation: "edit",
			target_formats: ["glb"],
		}),
		null,
	);
	assert.equal(
		validateBoardGenerationParameters(model, { operation: "edit", seed: -1 }),
		"seed must be at least 0.",
	);
	assert.equal(
		validateBoardGenerationParameters(model, { operation: "unknown" }),
		"Choose a valid operation.",
	);
	const required = cached({
		...declaration,
		parameters: { operation: { ...operation, default: undefined } },
	});
	assert.equal(
		validateBoardGenerationParameters(required, {}),
		"Set operation.",
	);
});
