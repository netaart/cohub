import type { Ask, AskAnswer, AskQuestion, TurnSpend } from "@neta-art/cohub";
import { formatCost } from "#lib/activity.ts";
import type { Locale } from "#lib/i18n/locale.ts";
import { m } from "#lib/paraglide/messages.js";

export const askAnswerLabel = (
	question: AskQuestion,
	answer: AskAnswer,
	locale: Locale,
) => {
	if (answer.type === "noul")
		return answer.noul ? m.ask_yes({}, { locale }) : m.ask_no({}, { locale });
	if (answer.type === "choice")
		return question.type === "choice"
			? (question.criteria[answer.choice] ?? answer.choice)
			: answer.choice;
	if (answer.type === "choices")
		return new Intl.ListFormat(locale, { type: "conjunction" }).format(
			answer.choices.map((choice) =>
				question.type === "choice"
					? (question.criteria[choice] ?? choice)
					: choice,
			),
		);
	if (answer.type === "score")
		return question.type === "score"
			? (question.criteria[answer.score] ?? String(answer.score))
			: String(answer.score);
	return answer.text;
};

const turnSpend = (turn: TurnSpend, locale: Locale) => {
	const used = formatCost(turn.modelUsd + turn.generationUsd, locale);
	if (turn.pendingUsd === null)
		return m.ask_generation_spend_unknown({ used }, { locale });
	return turn.pendingUsd
		? m.ask_generation_spend_pending(
				{ used, pending: formatCost(turn.pendingUsd, locale) },
				{ locale },
			)
		: m.ask_generation_spend({ used }, { locale });
};

/** A standard confirmation carries its facts, so the card words it in the reader's language. */
export const localizedAsk = (ask: Ask, locale: Locale): Ask => {
	const confirm = ask.subject?.confirm;
	if (!confirm) return ask;
	const { model, quoteUsd, turn } = confirm;
	const instructions =
		quoteUsd === null
			? m.ask_generation_unpriced({ model }, { locale })
			: m.ask_generation(
					{ model, cost: formatCost(quoteUsd, locale) },
					{ locale },
				);
	return {
		...ask,
		...(turn ? { state: turnSpend(turn, locale) } : {}),
		questions: Object.fromEntries(
			Object.entries(ask.questions).map(([key, question]) => [
				key,
				{ ...question, instructions },
			]),
		),
	};
};

export const askTitle = (
	ask: { title: string | null; questions: Record<string, AskQuestion> },
	fallback: string,
) => {
	const questions = Object.values(ask.questions);
	return (
		ask.title ||
		(questions.length === 1 ? questions[0]?.instructions : "") ||
		fallback
	);
};
