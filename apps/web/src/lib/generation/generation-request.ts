import type {
	GenerationContentBlock,
	PublicGenerationDeclaration,
} from "@cohub/protocol/generation";
import {
	buildGenerationContent,
	type GenerationReference,
	normalizeGenerationReferenceRoles,
	resolveGenerationOperation,
	selectCompatibleGenerationOperation,
	validateGenerationInput,
	validateGenerationParameters,
} from "./generation-input.ts";
import { declaredGenerationParameters } from "./generation-parameters.ts";

export type GenerationRequest = {
	model: PublicGenerationDeclaration;
	content: GenerationContentBlock[];
	parameters: Record<string, unknown>;
	references: GenerationReference[];
};

export function prepareGenerationRequest(input: {
	model: PublicGenerationDeclaration;
	prompt: string;
	references: readonly GenerationReference[];
	parameters: Readonly<Record<string, unknown>>;
}): GenerationRequest | { error: string } {
	const operation = selectCompatibleGenerationOperation(
		input.model,
		input.references,
		input.parameters,
	);
	const parameters = declaredGenerationParameters(
		input.model,
		operation ? { ...input.parameters, operation } : input.parameters,
	);
	const references = normalizeGenerationReferenceRoles(
		resolveGenerationOperation(input.model, parameters),
		input.references,
	);
	const error =
		validateGenerationInput({
			model: input.model,
			prompt: input.prompt,
			references,
			parameters,
		}) ?? validateGenerationParameters(input.model, parameters);
	if (error) return { error };
	return {
		model: input.model,
		content: buildGenerationContent(input.prompt, references),
		parameters,
		references,
	};
}
