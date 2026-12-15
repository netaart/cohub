<script lang="ts">
import type {
	AskAnswer,
	AskAnswerRecord,
	DecisionQuestion,
} from "@neta-art/cohub";
import { MessageCircleQuestion } from "lucide-svelte";
import { getLocale } from "#lib/i18n/locale.svelte.ts";
import { m } from "#lib/paraglide/messages.js";

const { record }: { record: AskAnswerRecord } = $props();
const locale = $derived(getLocale());

const label = (question: DecisionQuestion, answer: AskAnswer) => {
	if (answer.type === "noul")
		return answer.noul ? m.ask_yes({}, { locale }) : m.ask_no({}, { locale });
	if (answer.type === "choice")
		return question.type === "choice"
			? (question.criteria[answer.choice] ?? answer.choice)
			: answer.choice;
	if (answer.type === "score")
		return question.type === "score"
			? (question.criteria[answer.score] ?? String(answer.score))
			: String(answer.score);
	return answer.text;
};
</script>

<div class="flex min-w-0 flex-col gap-1 text-[13px]">
	<div class="flex min-w-0 items-center gap-1.5 text-[12px] text-text-tertiary">
		<MessageCircleQuestion class="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
		<span class="shrink-0">{m.ask_answered({}, { locale })}</span>
		{#if record.title}<span aria-hidden="true">·</span><span class="min-w-0 truncate">{record.title}</span>{/if}
	</div>
	{#each Object.entries(record.questions) as [key, question] (key)}
		{@const answer = record.answers[key]}
		{#if answer}
			<p class="min-w-0 break-words">
				<span class="text-text-tertiary">{question.instructions}</span>
				<span class="text-text-primary">{label(question, answer)}</span>
				{#if answer.type !== "text" && answer.text}<span class="text-text-secondary"> — {answer.text}</span>{/if}
			</p>
		{/if}
	{/each}
</div>
