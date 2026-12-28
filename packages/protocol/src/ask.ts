import * as z from "zod";
import type { ContentBlock } from "./core/content.js";
import type { DecisionQuestion, DecisionState } from "./model/decision.js";
import type { SessionInitiator } from "./session-attribution.js";

/** A decision question; a choice may describe its options and accept several picks. */
export type AskQuestion =
  | Exclude<DecisionQuestion, { type: "choice" }>
  | (Extract<DecisionQuestion, { type: "choice" }> & { details?: Record<string, string>; multiple?: boolean });

export type AskQuestionSet = {
  defaults?: Record<string, AskAnswer>;
  state?: DecisionState;
  questions: Record<string, AskQuestion>;
};

export const ASK_MAX_QUESTIONS = 10;
export const ASK_MAX_STATE_BYTES = 32 * 1024;
export const ASK_MAX_STATE_IMAGES = 8;
export const ASK_MAX_TITLE_CHARS = 200;
export const ASK_MAX_TEXT_CHARS = 4_000;
export const ASK_MAX_PENDING_PER_SESSION = 20;
export const ASK_MAX_PER_SUBMISSION = 5;
export const ASK_MAX_TTL_MS = 30 * 24 * 60 * 60_000;
export const ASK_POLL_MAX_MS = 25_000;
export const ASK_WAIT_DEFAULT_MS = 60_000;
/** A local Harness waits in place, holding its Turn, so its questions close sooner. */
export const ASK_LIVE_TTL_MS = 30 * 60_000;

const MIN_CRITERIA = 2;
const instructions = z.string().trim().min(1);

export const decisionStateImageSchema = z.object({
  type: z.literal("image_url"),
  image_url: z.union([z.string().trim().min(1), z.object({ url: z.string().trim().min(1) }).loose()]),
});

export const decisionStateSchema = z.union([
  z.string().min(1),
  z.record(z.string(), z.unknown()),
  z.array(z.union([z.string().min(1), decisionStateImageSchema])).min(1),
]);

export const decisionQuestionSchema = z.discriminatedUnion("type", [
  z.object({ type: z.literal("noul"), instructions }).loose(),
  z.object({
    type: z.literal("choice"),
    instructions,
    criteria: z.record(z.string(), z.string()).refine(
      (criteria) => Object.keys(criteria).length >= MIN_CRITERIA,
      `Choice questions need at least ${MIN_CRITERIA} criteria.`,
    ),
    details: z.record(z.string(), z.string().max(ASK_MAX_TEXT_CHARS)).optional(),
    multiple: z.boolean().optional(),
  }).loose().refine(
    (question) => !question.details || Object.keys(question.details).every((key) => Object.hasOwn(question.criteria, key)),
    "Details must describe listed criteria.",
  ),
  z.object({ type: z.literal("score"), instructions, criteria: z.array(z.string()).min(MIN_CRITERIA) }).loose(),
]);

export const questionsSchema = (max: number) =>
  z.record(z.string().trim().min(1).max(64), decisionQuestionSchema)
    .refine((questions) => Object.keys(questions).length > 0, "At least one question.")
    .refine((questions) => Object.keys(questions).length <= max, `At most ${max} questions.`);

const stateImageCount = (state: unknown) =>
  Array.isArray(state) ? state.filter((item) => typeof item === "object").length : 0;

export type AskAnswer =
  | { type: "noul"; noul: boolean; text?: string }
  | { type: "choice"; choice: string; text?: string }
  | { type: "choices"; choices: string[]; text?: string }
  | { type: "score"; score: number; text?: string }
  | { type: "text"; text: string };

const answerText = z.string().trim().min(1).max(ASK_MAX_TEXT_CHARS);
export const askAnswerSchema = z.discriminatedUnion("type", [
  z.object({ type: z.literal("noul"), noul: z.boolean(), text: answerText.optional() }).strict(),
  z.object({ type: z.literal("choice"), choice: z.string().min(1), text: answerText.optional() }).strict(),
  z.object({ type: z.literal("choices"), choices: z.array(z.string().min(1)).min(1).max(100), text: answerText.optional() }).strict(),
  z.object({ type: z.literal("score"), score: z.number().int().min(0), text: answerText.optional() }).strict(),
  z.object({ type: z.literal("text"), text: answerText }).strict(),
]);
export const askAnswersSchema = z.record(z.string(), askAnswerSchema);
export const askQuestionSetSchema = z.object({
  defaults: askAnswersSchema.optional(),
  state: decisionStateSchema.optional(),
  questions: questionsSchema(ASK_MAX_QUESTIONS),
}).superRefine((value, ctx) => {
  const invalid = value.defaults && askAnswersError(value.questions, value.defaults, true);
  if (invalid) ctx.addIssue({ code: "custom", message: invalid, path: ["defaults"] });
  if (value.state === undefined) return;
  if (new TextEncoder().encode(JSON.stringify(value.state)).length > ASK_MAX_STATE_BYTES) {
    ctx.addIssue({ code: "custom", path: ["state"], message: `state exceeds ${ASK_MAX_STATE_BYTES} bytes.` });
  }
  if (stateImageCount(value.state) > ASK_MAX_STATE_IMAGES) {
    ctx.addIssue({ code: "custom", path: ["state"], message: `state holds at most ${ASK_MAX_STATE_IMAGES} images.` });
  }
});

export const createAskSchema = z.object({
  title: z.string().trim().min(1).max(ASK_MAX_TITLE_CHARS).optional(),
  expiresInMs: z.number().int().min(60_000).max(ASK_MAX_TTL_MS).optional(),
}).and(askQuestionSetSchema);

const expectedAnswer = (question: AskQuestion) => question.type === "choice" && question.multiple ? "choices" : question.type;

export function askAnswersError(questions: Record<string, AskQuestion>, answers: Record<string, AskAnswer>, partial = false): string | null {
  for (const key of Object.keys(answers)) if (!Object.hasOwn(questions, key)) return `Unknown question: ${key}`;
  for (const [key, question] of Object.entries(questions)) {
    const answer = Object.hasOwn(answers, key) ? answers[key] : undefined;
    if (!answer && partial) continue;
    if (!answer) return `Missing answer: ${key}`;
    if (answer.type === "text") continue;
    if (answer.type !== expectedAnswer(question)) return `${key} takes a ${expectedAnswer(question)} answer`;
    if (answer.type === "choice" && question.type === "choice" && !Object.hasOwn(question.criteria, answer.choice)) {
      return `${key} has no choice ${answer.choice}`;
    }
    if (answer.type === "choices" && question.type === "choice") {
      const missing = answer.choices.find((choice) => !Object.hasOwn(question.criteria, choice));
      if (missing !== undefined) return `${key} has no choice ${missing}`;
      if (new Set(answer.choices).size !== answer.choices.length) return `${key} repeats a choice`;
    }
    if (answer.type === "score" && question.type === "score" && answer.score >= question.criteria.length) {
      return `${key} score must be below ${question.criteria.length}`;
    }
  }
  return null;
}

export type AskStatus = "pending" | "answered" | "cancelled" | "expired";

export type AskCancelReason = "dismissed" | "steered" | "stopped";

export type AskContinuation = "none" | "suspend" | "resume" | "live";

export type AskContinuationStatus = "pending" | "completed" | "noted" | "blocked" | "failed" | "dropped";

export const isAskStalled = (ask: Pick<Ask, "continuation">) =>
  ask.continuation.status === "blocked" || ask.continuation.status === "failed";

export type AskTrigger = { event: string; path?: string };

export type AskSubject = { kind: "generation" };

export type Ask = AskQuestionSet & {
  id: string;
  spaceId: string;
  sessionId: string;
  turnId: string | null;
  toolCallId: string | null;
  title: string | null;
  initiator: SessionInitiator;
  trigger: AskTrigger | null;
  subject: AskSubject | null;
  held: { kind: "prompt"; content?: ContentBlock[] } | null;
  status: AskStatus;
  cancelReason: AskCancelReason | null;
  requestedBy: string;
  answererId: string;
  canAnswer: boolean;
  canChange?: boolean;
  canRetry: boolean;
  requestedAt: string;
  expiresAt: string | null;
  answers: Record<string, AskAnswer> | null;
  answeredBy: string | null;
  answeredAt: string | null;
  cancelledBy: string | null;
  continuation: { kind: AskContinuation; status: AskContinuationStatus | null; turnId: string | null; error: string | null };
};

export type CreateAskInput = AskQuestionSet & { title?: string; expiresInMs?: number };
export type CreateAskResponse = { ask: Ask };
export type ListAsksResponse = { asks: Ask[] };
export type AskResponse = { ask: Ask };
export type AnswerAskInput = { answers: Record<string, AskAnswer> };

export type HeldPromptResponse = { mode: "held"; askId: string; sessionId: string; ask: Ask };

export const isAskSettled = (ask: Pick<Ask, "status">) => ask.status !== "pending";

type AskOutcomeSource = Pick<Ask, "status" | "cancelReason" | "questions" | "answers" | "subject" | "title" | "state">;

const GATE_NOT_RUN = "Not run: this generation needed the person's confirmation";

export function formatAskAnswers(questions: Ask["questions"], answers: Record<string, AskAnswer>): string[] {
  const lines: string[] = [];
  for (const [key, question] of Object.entries(questions)) {
    const answer = answers[key];
    lines.push(`${question.instructions}: ${describeAskAnswer(question, answer)}`);
    if (answer && answer.type !== "text" && answer.text) lines.push(`Note: ${answer.text}`);
  }
  return lines;
}

export function formatAskOutcome(ask: AskOutcomeSource): string {
  const gate = ask.subject?.kind === "generation";
  if (ask.status === "answered" && ask.answers) {
    const answered = ["The person answered.", ...formatAskAnswers(ask.questions, ask.answers)];
    if (!gate) return answered.join("\n");
    return [
      `${GATE_NOT_RUN}.`,
      ...(ask.title ? [ask.title] : []),
      ...(typeof ask.state === "string" ? [ask.state] : []),
      ...answered,
      "If the answer allows it, run the same command again.",
    ].join("\n");
  }
  if (ask.status === "cancelled" && ask.cancelReason === "stopped") return "Stopped by the person.";
  if (ask.status === "cancelled" && ask.cancelReason === "steered") {
    return gate ? `${GATE_NOT_RUN}, and they sent a new message instead of answering.` : "The person sent a new message instead of answering.";
  }
  if (ask.status === "cancelled") return gate ? `${GATE_NOT_RUN}, and they dismissed it.` : "The person dismissed the question without answering.";
  return gate ? `${GATE_NOT_RUN}, and no answer came before the deadline.` : "No answer came before the deadline.";
}

export const ASK_NOT_RUN_TEXT = "Not run: an earlier call in this batch did not complete.";

export const formatAskWaiting = (askId: string, gate = false) =>
  gate ? `Needs confirmation (ask ${askId}). Waiting for an answer.` : `Waiting for an answer (ask ${askId}).`;

export const ASK_WAITING_EXIT_CODE = 75;

const ASK_WAITING_LINES = [
  /^(?:Waiting for an answer|Needs confirmation) \(ask [0-9a-f-]{36}\)\.(?: Waiting for an answer\.)?$/,
  new RegExp(`^\\[Command exited with code ${ASK_WAITING_EXIT_CODE}\\]$`),
];

export const stripAskWaiting = (output: string) =>
  output.split("\n").filter((line) => !ASK_WAITING_LINES.some((pattern) => pattern.test(line.trim()))).join("\n").trim();

export function describeAskAnswer(question: AskQuestion, answer: AskAnswer | undefined): string {
  if (!answer) return "(no answer)";
  const choice = (key: string) => question.type === "choice" ? `${key} (${question.criteria[key] ?? ""})` : key;
  switch (answer.type) {
    case "noul":
      return answer.noul ? "yes" : "no";
    case "choice":
      return choice(answer.choice);
    case "choices":
      return answer.choices.map(choice).join(", ");
    case "score":
      return question.type === "score" ? `${answer.score} (${question.criteria[answer.score] ?? ""})` : String(answer.score);
    case "text":
      return answer.text;
  }
}

export type SessionAwaitingInput = {
  approval: { turnId: string; requestedAt: string; expiresAt: string } | null;
  asks: { count: number; requestedAt: string; expiresAt: string | null } | null;
};

export const ASK_SYSTEM_JOBS = {
  continue: "session.ask.continue",
  sweep: "session.ask.sweep",
} as const;
export type AskContinueJobData = { askId: string; trace?: Record<string, unknown> };
