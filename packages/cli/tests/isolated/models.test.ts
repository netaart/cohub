import assert from "node:assert/strict";
import { test } from "node:test";
import { Command } from "commander";
import type { PublicGenerationDeclaration } from "@neta-art/cohub";
import { filterHiddenLlmModels, formatGenerationPrice, formatLlmModelCost, formatModelOffer, registerModels, toMultimodalModelSummary } from "../../src/commands/models.js";

test("formatModelOffer renders the personal discount and when it ends", () => {
	assert.equal(formatModelOffer({ multiplier: 0.5, ruleKey: "launch", endsAt: "2026-11-22T16:00:00.000Z", announce: false }), "-50% until 2026-11-22 16:00 UTC");
	assert.equal(formatModelOffer({ multiplier: 0, ruleKey: null, endsAt: null, announce: false }), "free");
	assert.equal(formatModelOffer(null), "");
});

test("formatGenerationPrice renders flat, ranged and annotated prices with meaningful precision", () => {
	const cases: Array<[Parameters<typeof formatGenerationPrice>[0], string]> = [
		[{ unit: "image", amount: 0.04 }, "$0.04 / image"],
		[{ unit: "1m_tokens", amount: 0.0003 }, "$0.0003 / 1M tokens"],
		[{ unit: "image", amount: 5 }, "$5 / image"],
		[{ unit: "image", amount: 0 }, "$0 / image"],
		[{ unit: "second", min: 0.1, max: 0.5 }, "$0.10–$0.50 / second"],
		[{ unit: "request", min: 0.02, max: 0.02 }, "$0.02 / request"],
		[{ unit: "image", amount: 0.04, note: "std-pro" }, "$0.04 / image · std-pro"],
	];
	for (const [price, expected] of cases) assert.equal(formatGenerationPrice(price), expected);
});

test("toMultimodalModelSummary keeps pricing structured for JSON output and omits absent fields", () => {
	const declaration: PublicGenerationDeclaration = {
		schema: "neta.generation.model.v1",
		model: "gpt-image-2",
		title: "GPT Image 2",
		description: "Image generation model.",
		pricing: { unit: "image", amount: 0.04 },
		content: { input: [] },
	};

	assert.deepEqual(toMultimodalModelSummary(declaration), {
		model: "gpt-image-2",
		title: "GPT Image 2",
		description: "Image generation model.",
		pricing: { unit: "image", amount: 0.04 },
	});
	assert.deepEqual(toMultimodalModelSummary({ schema: "neta.generation.model.v1", model: "unnamed-model", content: { input: [] } }), { model: "unnamed-model" });
});

test("formatLlmModelCost renders declared per-million-token rates and nothing for a missing or malformed cost", () => {
	const cases: Array<[Parameters<typeof formatLlmModelCost>[0], string]> = [
		[{ cost: { input: 3, output: 15 } }, "$3 /M input · $15 /M output"],
		[{ cost: { input: 3, output: 15, cacheRead: 0.3, cacheWrite: 3.75 } }, "$3 /M input · $15 /M output · $0.30 /M cache read · $3.75 /M cache write"],
		[{ cost: { input: 3, output: 15, cacheRead: 0 } }, "$3 /M input · $15 /M output"],
		[{ cost: { input: 0.0003, output: 0.0015 } }, "$0.0003 /M input · $0.0015 /M output"],
		[{}, ""],
		[{ cost: { input: "free", output: 15 } }, ""],
	];
	for (const [model, expected] of cases) assert.equal(formatLlmModelCost(model), expected);
});

test("filterHiddenLlmModels drops hidden models and providers left empty", () => {
	assert.deepEqual(
		filterHiddenLlmModels({
			anthropic: [{ model: { hidden: true } }, { model: {} }, { model: { hidden: false } }],
			google: [{ model: { hidden: true } }],
			openai: [{ model: {} }],
		}),
		{ anthropic: [{ model: {} }, { model: { hidden: false } }], openai: [{ model: {} }] },
	);
	assert.deepEqual(filterHiddenLlmModels({ anthropic: [{ model: { hidden: true } }] }), {});
});

test("models ls --space reaches the API through the global space option", async () => {
	const spaceId = "7c9e6679-7425-40de-944b-e07fc1f90ae7";
	const urls: string[] = [];
	const saved = { fetch: globalThis.fetch, log: console.log, base: process.env.COHUB_BASE_URL, token: process.env.COHUB_EXECUTION_TOKEN };
	process.env.COHUB_BASE_URL = "https://api.test";
	process.env.COHUB_EXECUTION_TOKEN = "test-token";
	globalThis.fetch = async (input) => {
		urls.push(String(input));
		return Response.json({});
	};
	console.log = () => {};
	try {
		const program = new Command("cohub").option("-s, --space <space>");
		registerModels(program);
		await program.parseAsync(["node", "cohub", "models", "ls", "--space", spaceId]);
	} finally {
		globalThis.fetch = saved.fetch;
		console.log = saved.log;
		if (saved.base === undefined) delete process.env.COHUB_BASE_URL;
		else process.env.COHUB_BASE_URL = saved.base;
		if (saved.token === undefined) delete process.env.COHUB_EXECUTION_TOKEN;
		else process.env.COHUB_EXECUTION_TOKEN = saved.token;
	}
	assert.deepEqual(urls, [`https://api.test/api/models?spaceId=${spaceId}`]);
});
