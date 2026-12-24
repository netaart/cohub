import type {
	GenerationParameterSpec,
	PublicGenerationDeclaration,
} from "@cohub/protocol/generation";
import { resolveGenerationOperation } from "./generation-input.ts";

const FEATURED_NAMES = [
	"operation",
	"aspect_ratio",
	"ratio",
	"size",
	"image_size",
	"resolution",
	"quality",
	"duration",
	"n",
	"num_images",
	"num_outputs",
	"voice",
] as const;
const MAX_CHOICES = 16;

export type GenerationParameterChoice = { value: string; label: string };

export type FeaturedGenerationParameter = {
	name: string;
	spec: GenerationParameterSpec;
	choices: GenerationParameterChoice[];
	value: string;
};

export function formatGenerationParameterValue(name: string, value: unknown) {
	if (typeof value === "number") {
		if (name === "duration") return `${value}s`;
		if (name === "n" || name.startsWith("num_")) return `×${value}`;
	}
	return String(value);
}

function steppedChoices(spec: GenerationParameterSpec) {
	if (spec.type !== "integer" && spec.type !== "number") return null;
	const { min, max } = spec;
	const step = spec.multipleOf ?? (spec.type === "integer" ? 1 : null);
	if (step === null || min === undefined || max === undefined) return null;
	const first = Math.ceil(min / step - 1e-9) * step;
	const count = Math.floor((max - first) / step) + 1;
	if (count < 2 || count > MAX_CHOICES) return null;
	return Array.from({ length: count }, (_, index) =>
		Number((first + index * step).toFixed(6)),
	);
}

function choicesFor(
	model: PublicGenerationDeclaration,
	name: string,
	spec: GenerationParameterSpec,
): GenerationParameterChoice[] | null {
	if (spec.type === "string") {
		const values = spec.enum ?? spec.examples;
		if (!values || values.length < 2 || values.length > MAX_CHOICES)
			return null;
		return values.map((value) => ({
			value,
			label:
				name === "operation"
					? (model.operations?.[value]?.title ?? value.replaceAll("_", " "))
					: value,
		}));
	}
	return (
		steppedChoices(spec)?.map((value) => ({
			value: String(value),
			label: formatGenerationParameterValue(name, value),
		})) ?? null
	);
}

function activeParameters(
	model: PublicGenerationDeclaration,
	parameters: Readonly<Record<string, unknown>>,
) {
	return resolveGenerationOperation(model, parameters).parameters ?? {};
}

export function featuredGenerationParameters(
	model: PublicGenerationDeclaration,
	parameters: Readonly<Record<string, unknown>>,
): FeaturedGenerationParameter[] {
	const active = activeParameters(model, parameters);
	return FEATURED_NAMES.flatMap((name) => {
		const spec = active[name];
		const choices = spec ? choicesFor(model, name, spec) : null;
		if (!spec || !choices) return [];
		const current = parameters[name] ?? spec.default;
		const value = current === undefined ? "" : String(current);
		const listed = !value || choices.some((choice) => choice.value === value);
		return [
			{
				name,
				spec,
				choices: listed
					? choices
					: [
							...choices,
							{ value, label: formatGenerationParameterValue(name, current) },
						],
				value,
			},
		];
	});
}

export function requestedGenerationParameterLabels(
	parameters: Readonly<Record<string, unknown>>,
	model: PublicGenerationDeclaration | null,
): string[] {
	const featured = model ? featuredGenerationParameters(model, parameters) : [];
	return FEATURED_NAMES.flatMap((name) => {
		const value = parameters[name];
		if (name === "operation" || value === undefined || value === null)
			return [];
		const choice = featured
			.find((parameter) => parameter.name === name)
			?.choices.find((item) => item.value === String(value));
		return [choice?.label ?? formatGenerationParameterValue(name, value)];
	});
}

export function advancedGenerationParameters(
	model: PublicGenerationDeclaration,
	parameters: Readonly<Record<string, unknown>>,
): [string, GenerationParameterSpec][] {
	const featured = new Set(
		featuredGenerationParameters(model, parameters)
			.filter(({ spec }) => spec.type !== "string" || spec.enum)
			.map(({ name }) => name),
	);
	return Object.entries(activeParameters(model, parameters)).filter(
		([name]) => !featured.has(name),
	);
}

export function parseGenerationParameterChoice(
	spec: GenerationParameterSpec,
	value: string,
): unknown {
	if (!value) return undefined;
	return spec.type === "integer" || spec.type === "number"
		? Number(value)
		: value;
}

export function declaredGenerationParameters(
	model: PublicGenerationDeclaration,
	parameters: Readonly<Record<string, unknown>>,
): Record<string, unknown> {
	if (model.allowUnknownParameters) return { ...parameters };
	const declared = activeParameters(model, parameters);
	return Object.fromEntries(
		Object.entries(parameters).filter(
			([name, value]) => value !== undefined && Object.hasOwn(declared, name),
		),
	);
}
