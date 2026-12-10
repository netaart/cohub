import assert from "node:assert/strict";
import { test } from "node:test";
import {
	type BoardGenerationReference,
	defaultGenerationReferenceRole,
	generationInputRoles,
	generationInputSpec,
	modelAcceptsGenerationReferences,
	normalizeBoardGenerationReferenceRoles,
	parseBoardGenerationDraftParameters,
	parseBoardGenerationJsonParameter,
	resolveBoardGenerationOperation,
	selectCompatibleBoardOperation,
	supportsBoardGenerationComposer,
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

test("an invalid parameter pattern is rejected by the cache and reported by Board", () => {
	const field = { type: "string", pattern: "[" } as const;
	const model = { ...cached(meshy), parameters: { field } };
	assert.equal(isValidCachedGenerationModel(model), false);
	assert.equal(
		validateBoardGenerationParameters(model, { field: "value" }),
		"field has an invalid pattern.",
	);
});

test("dimensions accept declared literals and check numeric sizes", () => {
	const sizeSpec = {
		type: "string",
		default: "default-size",
		examples: ["original"],
		dimensions: { min: 512, max: 4096, multipleOf: 16, allow: ["auto"] },
	};
	const model = cached({ ...meshy, parameters: { size: sizeSpec } });
	for (const size of ["auto", "512x1024", "4096x4096"]) {
		assert.equal(validateBoardGenerationParameters(model, { size }), null);
	}
	for (const size of [
		"default-size",
		"original",
		"1x2",
		"512x513",
		"4112x1024",
	]) {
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

test("preselected media preserve explicit operations and replace incompatible defaults", () => {
	const operation = { type: "string", default: "text-to-3d" };
	const model = cached({
		...meshy,
		content: { input: [] },
		parameters: { operation },
		operations: {
			"text-to-3d": { content: { input: [{ type: "text" }] } },
			"text-to-motion": { content: { input: [{ type: "text" }] } },
			"text-to-3d-refine": {
				content: { input: [{ type: "3d", required: true }, { type: "image" }] },
			},
			"image-to-3d": { content: { input: [{ type: "image", max: 2 }] } },
			"multi-image-to-3d": { content: { input: [{ type: "image", max: 8 }] } },
		},
	});
	const images = [reference("image")];
	assert.equal(supportsBoardGenerationComposer(model, images), true);
	assert.equal(modelAcceptsGenerationReferences(model, images), true);
	const deriveParameters = (
		references: readonly BoardGenerationReference[],
		saved: Readonly<Record<string, unknown>> = {},
	) => {
		const autoOp = selectCompatibleBoardOperation(model, references, saved);
		return autoOp === undefined ? saved : { ...saved, operation: autoOp };
	};
	assert.deepEqual(deriveParameters(images), { operation: "image-to-3d" });
	assert.deepEqual(deriveParameters([...images, ...images, ...images]), {
		operation: "multi-image-to-3d",
	});
	assert.deepEqual(deriveParameters(images, { operation: "image-to-3d" }), {
		operation: "image-to-3d",
	});
	assert.equal(
		validateBoardGenerationInput({
			model,
			prompt: "walk",
			references: images,
			parameters: { operation: "text-to-motion" },
		}),
		"The selected model does not support these references.",
	);
	const imageDefault = cached({
		...model,
		parameters: { operation: { ...operation, default: "multi-image-to-3d" } },
	});
	assert.equal(
		selectCompatibleBoardOperation(imageDefault, images),
		"multi-image-to-3d",
	);
	assert.equal(
		selectCompatibleBoardOperation(model, [...images, ...images, ...images]),
		"multi-image-to-3d",
	);
	assert.equal(selectCompatibleBoardOperation(model, []), undefined);
	const audio = [reference("audio")];
	assert.equal(selectCompatibleBoardOperation(model, audio), undefined);
	assert.equal(modelAcceptsGenerationReferences(model, audio), false);
	const text = resolveBoardGenerationOperation(model, {
		operation: "text-to-3d",
	});
	assert.equal(modelAcceptsGenerationReferences(text, images), false);
});

test("roleCounts alone assigns missing frame roles and preserves assigned roles", () => {
	const model = cached({
		...meshy,
		content: {
			input: [
				{
					type: "image",
					roleCounts: { first_frame: { min: 1 }, last_frame: { min: 1 } },
				},
			],
		},
	});
	assert.deepEqual(generationInputRoles(generationInputSpec(model, "image")), [
		"first_frame",
		"last_frame",
	]);
	for (const [secondRole, expected] of [
		[undefined, ["first_frame", "last_frame"]],
		["first_frame", ["last_frame", "first_frame"]],
	] as const) {
		const references = normalizeBoardGenerationReferenceRoles(model, [
			reference("image"),
			reference("image", secondRole),
		]);
		assert.deepEqual(
			references.map((ref) => ref.role),
			expected,
		);
		assert.equal(
			validateBoardGenerationInput({ model, references, prompt: "" }),
			null,
		);
	}
	assert.equal(
		validateBoardGenerationInput({
			model,
			references: [reference("image", "other")],
			prompt: "",
		}),
		"Choose a valid role for each image reference.",
	);
});

test("media role choices, defaults and validation use the same declaration", () => {
	const model = cached({
		...meshy,
		content: {
			input: [
				{
					type: "image",
					roleSpecs: { detail: {}, frame: { required: true } },
					roleCounts: { alternate: { max: 1 } },
				},
				{
					type: "video",
					roles: ["source"],
					roleSpecs: { source: {} },
					roleCounts: { source: { min: 1 }, guide: { max: 1 } },
				},
				{ type: "audio", roleRequired: true, roles: ["voice"] },
			],
		},
	});
	assert.deepEqual(generationInputRoles(generationInputSpec(model, "image")), [
		"detail",
		"frame",
	]);
	assert.deepEqual(generationInputRoles(generationInputSpec(model, "video")), [
		"source",
	]);
	assert.deepEqual(generationInputRoles(null), []);
	const references = (["image", "video", "audio"] as const).map((type) =>
		reference(type, defaultGenerationReferenceRole(model, type)),
	);
	assert.deepEqual(
		references.map((ref) => ref.role),
		["frame", "source", "voice"],
	);
	assert.equal(
		validateBoardGenerationInput({ model, references, prompt: "" }),
		null,
	);
	assert.equal(
		validateBoardGenerationInput({
			model,
			references: [reference("image", "frame"), reference("video", "guide")],
			prompt: "",
		}),
		"Choose a valid role for each video reference.",
	);
});

test("JSON parameters retain unfinished input and submit arrays and objects as values", () => {
	for (const [type, value, invalid, error] of [
		["array", ["obj", "glb"], ["[", "{}", "false"], "field must be an array."],
		[
			"object",
			{ sections: ["verse"] },
			["{", "[]", "null"],
			"field must be a JSON object.",
		],
	] as const) {
		const model = cached({
			...meshy,
			parameters: { field: type === "array" ? formats : { type } },
		});
		const field = parseBoardGenerationJsonParameter(
			type,
			JSON.stringify(value),
		);
		assert.deepEqual(field, value);
		assert.equal(validateBoardGenerationParameters(model, { field }), null);
		assert.equal(parseBoardGenerationJsonParameter(type, "  "), undefined);
		for (const text of invalid) {
			const field = parseBoardGenerationJsonParameter(type, text);
			assert.equal(field, text);
			assert.equal(validateBoardGenerationParameters(model, { field }), error);
		}
	}
});

test("drafts restore structured parameters and unfinished JSON text", () => {
	const saved = {
		meshy: { target_formats: ["glb", "obj"], seed: 0, auto_size: false },
		song2: { harmony: { follow: ["verse"] }, unfinished: "{" },
	};
	assert.deepEqual(
		parseBoardGenerationDraftParameters(JSON.parse(JSON.stringify(saved))),
		saved,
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
