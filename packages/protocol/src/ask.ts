import * as z from "zod";
import type { ContentBlock } from "./core/content.js";
import type { DecisionQuestion, DecisionState } from "./model/decision.js";
import type { SessionInitiator } from "./session-attribution.js";

export type AskQuestionSet = {
  state?: DecisionState;
  questions: Record<string, DecisionQuestion>;
};

export const ASK_MAX_QUESTIONS = 10;
export const ASK_MAX_STATE_BYTES = 32 * 1024;
export const ASK_MAX_STATE_IMAGES = 8;
export const ASK_MAX_TITLE_CHARS = 200;
export const ASK_MAX_TEXT_CHARS = 4_000;
export const ASK_MAX_PENDING_PER_SESSION = 20;
export const ASK_MAX_PER_SUBMISSION = 5;
export const ASK_DEFAULT_TTL_MS = 24 * 60 * 60_000;
export const ASK_MAX_TTL_MS = 7 * 24 * 60 * 60_000;
export const ASK_POLL_MAX_MS = 25_000;
export const ASK_WAIT_DEFAULT_MS = 60_000;
export const ASK_WAIT_MAX_MS = 30 * 60_000;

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
  }).loose(),
  z.object({ type: z.literal("score"), instructions, criteria: z.array(z.string()).min(MIN_CRITERIA) }).loose(),
]);

export const questionsSchema = (max: number) =>
  z.record(z.string().trim().min(1).max(64), decisionQuestionSchema)
    .refine((questions) => Object.keys(questions).length > 0, "At least one question.")
    .refine((questions) => Object.keys(questions).length <= max, `At most ${max} questions.`);

const stateImageCount = (state: unknown) =>
  Array.isArray(state) ? state.filter((item) => typeof item === "object").length : 0;

export const askQuestionSetSchema = z.object({
  state: decisionStateSchema.optional(),
  questions: questionsSchema(ASK_MAX_QUESTIONS),
}).superRefine((value, ctx) => {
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

export type AskAnswer =
  | { type: "noul"; noul: boolean; text?: string }
  | { type: "choice"; choice: string; text?: string }
  | { type: "score"; score: number; text?: string }
  | { type: "text"; text: string };

const answerText = z.string().trim().min(1).max(ASK_MAX_TEXT_CHARS);
export const askAnswerSchema = z.discriminatedUnion("type", [
  z.object({ type: z.literal("noul"), noul: z.boolean(), text: answerText.optional() }).strict(),
  z.object({ type: z.literal("choice"), choice: z.string().min(1), text: answerText.optional() }).strict(),
  z.object({ type: z.literal("score"), score: z.number().int().min(0), text: answerText.optional() }).strict(),
  z.object({ type: z.literal("text"), text: answerText }).strict(),
]);
export const askAnswersSchema = z.record(z.string(), askAnswerSchema);

export function askAnswersError(questions: Record<string, DecisionQuestion>, answers: Record<string, AskAnswer>): string | null {
  for (const key of Object.keys(answers)) if (!Object.hasOwn(questions, key)) return `Unknown question: ${key}`;
  for (const [key, question] of Object.entries(questions)) {
    const answer = answers[key];
    if (!answer) return `Missing answer: ${key}`;
    if (answer.type === "text") continue;
    if (answer.type !== question.type) return `${key} is a ${question.type} question`;
    if (answer.type === "choice" && question.type === "choice" && !Object.hasOwn(question.criteria, answer.choice)) {
      return `${key} has no choice ${answer.choice}`;
    }
    if (answer.type === "score" && question.type === "score" && answer.score >= question.criteria.length) {
      return `${key} score must be below ${question.criteria.length}`;
    }
  }
  return null;
}

export type AskStatus = "pending" | "answered" | "cancelled" | "expired";

export type AskContinuation = "none" | "followup" | "resume";

export type AskContinuationStatus = "pending" | "completed" | "noted" | "blocked" | "failed" | "dropped";

export const isAskStalled = (ask: Pick<Ask, "continuation">) =>
  ask.continuation.status === "blocked" || ask.continuation.status === "failed";

export type AskTrigger = { event: string; path?: string };

export type Ask = AskQuestionSet & {
  id: string;
  spaceId: string;
  sessionId: string;
  turnId: string | null;
  toolCallId: string | null;
  title: string | null;
  initiator: SessionInitiator;
  trigger: AskTrigger | null;
  held: { kind: "prompt"; content?: ContentBlock[] } | null;
  status: AskStatus;
  requestedBy: string;
  answererId: string;
  canAnswer: boolean;
  canRetry: boolean;
  requestedAt: string;
  expiresAt: string;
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

export function formatAskAnswerText(ask: Pick<Ask, "id" | "title" | "turnId" | "questions" | "state">, answers: Record<string, AskAnswer>): string {
  const lines = [`Answer to an earlier question (ask ${ask.id}${ask.turnId ? `, asked in turn ${ask.turnId}` : ""}).`];
  if (ask.title) lines.push(`Title: ${ask.title}`);
  if (typeof ask.state === "string") lines.push(`Context: ${ask.state}`);
  for (const [key, question] of Object.entries(ask.questions)) {
    const answer = answers[key];
    lines.push("", `Original question (${key}): ${question.instructions}`, `User's answer: ${describeAskAnswer(question, answer)}`);
    if (answer && answer.type !== "text" && answer.text) lines.push(`User's note: ${answer.text}`);
  }
  return lines.join("\n");
}

export type AskAnswerRecord = Pick<Ask, "id" | "title" | "questions"> & { answers: Record<string, AskAnswer> };

export const askAnswerRecord = (ask: Pick<Ask, "id" | "title" | "questions">, answers: Record<string, AskAnswer>): AskAnswerRecord =>
  ({ id: ask.id, title: ask.title, questions: ask.questions, answers });

const askAnswerRecordSchema = z.object({
  id: z.string(),
  title: z.string().nullable(),
  questions: questionsSchema(ASK_MAX_QUESTIONS),
  answers: askAnswersSchema,
});

export function readAskAnswerRecord(turnMeta: unknown, content: readonly ContentBlock[]): AskAnswerRecord | null {
  const askId = turnMeta && typeof turnMeta === "object" ? (turnMeta as { askId?: unknown }).askId : undefined;
  if (typeof askId !== "string") return null;
  for (const block of content) {
    const parsed = askAnswerRecordSchema.safeParse(block._meta?.ask);
    if (parsed.success && parsed.data.id === askId) return parsed.data as AskAnswerRecord;
  }
  return null;
}

export function describeAskAnswer(question: DecisionQuestion, answer: AskAnswer | undefined): string {
  if (!answer) return "(no answer)";
  switch (answer.type) {
    case "noul":
      return answer.noul ? "yes" : "no";
    case "choice":
      return question.type === "choice" ? `${answer.choice} (${question.criteria[answer.choice] ?? ""})` : answer.choice;
    case "score":
      return question.type === "score" ? `${answer.score} (${question.criteria[answer.score] ?? ""})` : String(answer.score);
    case "text":
      return answer.text;
  }
}

export type SessionAwaitingInput = {
  approval: { turnId: string; requestedAt: string; expiresAt: string } | null;
  asks: { count: number; requestedAt: string; expiresAt: string } | null;
};

export const ASK_SYSTEM_JOBS = {
  continue: "session.ask.continue",
  sweep: "session.ask.sweep",
} as const;
export type AskContinueJobData = { askId: string; waits?: number; trace?: Record<string, unknown> };
