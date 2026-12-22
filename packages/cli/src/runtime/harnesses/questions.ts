import { ASK_MAX_QUESTIONS, formatAskOutcome, type AskAnswer, type AskQuestion, type CreateAskInput } from "@neta-art/cohub";
import type { AskOutcome } from "../native/asks.js";

/** A question a Harness's own ask tool puts to the person; `key` names it in the Harness's answer. */
export type NativeQuestion = { key: string; question: string; options: Array<{ label: string; description?: string }>; multiple?: boolean };

const MAX_KEY = 64;

/** The Harness's questions as one Ask, or `null` when one cannot be shown as a choice. */
export function nativeAsk(questions: NativeQuestion[]): CreateAskInput | null {
  if (questions.length === 0 || questions.length > ASK_MAX_QUESTIONS) return null;
  const entries: Array<[string, AskQuestion]> = [];
  for (const [index, { question, options, multiple }] of questions.entries()) {
    const labels = [...new Set(options.map((option) => option.label.trim()).filter(Boolean))];
    if (!question.trim() || labels.length < 2) return null;
    const criteria = Object.fromEntries(labels.map((label, at) => [String(at + 1), label]));
    const details = Object.fromEntries(labels.flatMap((label, at) => {
      const description = options.find((option) => option.label.trim() === label)?.description?.trim();
      return description ? [[String(at + 1), description]] : [];
    }));
    entries.push([`q${index + 1}`.slice(0, MAX_KEY), {
      type: "choice", instructions: question.trim(), criteria,
      ...(Object.keys(details).length ? { details } : {}),
      ...(multiple ? { multiple: true } : {}),
    }]);
  }
  return { questions: Object.fromEntries(entries) };
}

/** What the person picked or wrote for each question, as labels and words in the Harness's own terms. */
export function nativeAnswers(ask: CreateAskInput, answers: Record<string, AskAnswer>): string[][] {
  return Object.entries(ask.questions).map(([key, question]) => {
    const answer = answers[key];
    if (!answer) return [];
    const label = (choice: string) => question.type === "choice" ? question.criteria[choice] ?? choice : choice;
    const picked = answer.type === "choice" ? [label(answer.choice)] : answer.type === "choices" ? answer.choices.map(label) : [];
    return [...picked, ...answer.text ? [answer.text] : []];
  });
}

/** Why the Harness's question got no answer, in the words a cloud Turn's model reads. */
export const unansweredReason = (outcome: Exclude<AskOutcome, { status: "answered" }>) =>
  formatAskOutcome({ ...outcome, cancelReason: outcome.status === "cancelled" ? outcome.cancelReason : null, questions: {}, answers: null, subject: null, title: null });
