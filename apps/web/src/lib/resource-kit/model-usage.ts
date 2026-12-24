import type {
	ModelCategory,
	ModelUsageOperation,
	UsageAttributionKind,
	UsageAttributionSubject,
} from "@neta-art/cohub";
import { m } from "../paraglide/messages.js";
import type { Locale } from "./core.ts";

export function attributionKindLabel(
	kind: UsageAttributionKind | null,
	locale: Locale,
): string {
	switch (kind) {
		case "app":
			return m.usage_attribution_app({}, { locale });
		case "app_action":
			return m.usage_attribution_app_action({}, { locale });
		case "schedule":
			return m.usage_attribution_schedule({}, { locale });
		case "hook":
			return m.usage_attribution_hook({}, { locale });
		case "channel":
			return m.usage_attribution_channel({}, { locale });
		default:
			return m.usage_attribution_direct({}, { locale });
	}
}

export const attributionName = (
	subject: UsageAttributionSubject | null,
	locale: Locale,
) => subject?.name || attributionKindLabel(subject?.kind ?? null, locale);

export function modelUsageOperationLabel(
	operation: ModelUsageOperation,
	locale: Locale,
): string {
	switch (operation) {
		case "agent_turn":
			return m.model_usage_op_agent_turn({}, { locale });
		case "compaction":
			return m.model_usage_op_compaction({}, { locale });
		case "image_to_text":
			return m.model_usage_op_image_to_text({}, { locale });
		case "session_title":
			return m.model_usage_op_session_title({}, { locale });
		case "completion":
			return m.model_usage_op_completion({}, { locale });
		case "decision":
			return m.model_usage_op_decision({}, { locale });
		case "generation":
			return m.model_usage_op_generation({}, { locale });
		case "speech":
			return m.model_usage_op_speech({}, { locale });
		case "voice_call":
			return m.model_usage_op_voice_call({}, { locale });
		default:
			return m.model_usage_other({}, { locale });
	}
}

export function modelCategoryLabel(
	category: ModelCategory,
	locale: Locale,
): string {
	switch (category) {
		case "llm":
			return m.model_usage_category_llm({}, { locale });
		case "image":
			return m.billing_usage_image({}, { locale });
		case "video":
			return m.billing_usage_video({}, { locale });
		case "audio":
			return m.billing_usage_audio({}, { locale });
		case "3d":
			return m.billing_usage_3d({}, { locale });
		default:
			return m.model_usage_other({}, { locale });
	}
}
