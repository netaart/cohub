import type { PublicGenerationDeclaration } from "@cohub/protocol/generation";
import type { GenerationCategoryFilter } from "#lib/generation-model-catalog.ts";
import type { Locale } from "#lib/i18n/locale.ts";
import { m } from "#lib/paraglide/messages.js";

export function generationCategoryLabel(
	category: GenerationCategoryFilter,
	locale: Locale,
): string {
	const options = { locale };
	switch (category) {
		case "all":
			return m.generation_category_all({}, options);
		case "image":
			return m.generation_category_image({}, options);
		case "video":
			return m.generation_category_video({}, options);
		case "audio":
			return m.generation_category_audio({}, options);
		case "3d":
			return m.generation_category_3d({}, options);
		case "other":
			return m.generation_category_other({}, options);
	}
}

export function generationInputSummary(
	model: Pick<PublicGenerationDeclaration, "content">,
	locale: Locale,
): string {
	return model.content.input
		.map((spec) => {
			const label =
				spec.type === "text"
					? m.generation_input_text({}, { locale })
					: generationCategoryLabel(spec.type, locale);
			return typeof spec.max === "number" && spec.max > 1
				? `${label} ≤${spec.max}`
				: label;
		})
		.join(" · ");
}

export function generationParameterLabel(name: string, locale: Locale): string {
	const options = { locale };
	switch (name) {
		case "operation":
			return m.generation_param_operation({}, options);
		case "aspect_ratio":
		case "ratio":
			return m.generation_param_aspect_ratio({}, options);
		case "size":
		case "image_size":
			return m.generation_param_size({}, options);
		case "resolution":
			return m.generation_param_resolution({}, options);
		case "quality":
			return m.generation_param_quality({}, options);
		case "duration":
			return m.generation_param_duration({}, options);
		case "n":
		case "num_images":
		case "num_outputs":
			return m.generation_param_count({}, options);
		case "voice":
			return m.generation_param_voice({}, options);
		case "seed":
			return m.generation_param_seed({}, options);
		case "negative_prompt":
			return m.generation_param_negative_prompt({}, options);
		default: {
			const words = name.replaceAll("_", " ").trim();
			return words.charAt(0).toUpperCase() + words.slice(1);
		}
	}
}

const RATIO_PATTERN = /^(\d+(?:\.\d+)?)\s*[:x×]\s*(\d+(?:\.\d+)?)$/i;

export function generationRatioValue(
	name: string,
	value: string,
): number | null {
	if (name !== "aspect_ratio" && name !== "ratio") return null;
	const match = RATIO_PATTERN.exec(value);
	if (!match) return null;
	const ratio = Number(match[1]) / Number(match[2]);
	return Number.isFinite(ratio) && ratio > 0 ? ratio : null;
}
