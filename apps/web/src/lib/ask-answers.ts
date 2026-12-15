import type { AskAnswer, DecisionQuestion } from "@neta-art/cohub";
import type { Locale } from "#lib/i18n/locale.ts";
import { m } from "#lib/paraglide/messages.js";

export const askAnswerLabel = (
	question: DecisionQuestion,
	answer: AskAnswer,
	locale: Locale,
) => {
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

export const askTitle = (
	ask: { title: string | null; questions: Record<string, DecisionQuestion> },
	fallback: string,
) => {
	const questions = Object.values(ask.questions);
	return (
		ask.title ||
		(questions.length === 1 ? questions[0]?.instructions : "") ||
		fallback
	);
};
