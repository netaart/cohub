import {
  ASK_MAX_TTL_MS,
  ASK_WAIT_DEFAULT_MS,
  ASK_WAITING_EXIT_CODE,
  describeAskAnswer,
  formatAskOutcome,
  formatAskWaiting,
  isAskStalled,
  type Ask,
  type AskAnswer,
  type CreateAskInput,
  type AskQuestion,
} from "@neta-art/cohub";
import type { Command } from "commander";
import { createClient } from "../client.js";
import { collectOption } from "../command-input.js";
import { error, formatLocalDateTime, handleHttp, json as outJson, jsonRequested, ok, table } from "../output.js";
import { readJsonObject, readQuestionInput, type QuestionInputOptions } from "../question-input.js";
import { resolveSpace } from "../space.js";
import { parseDuration } from "./rooms.js";

type SessionOptions = { session?: string; json?: boolean };
type AskOptions = QuestionInputOptions & SessionOptions & { title?: string; expires?: string; wait?: boolean; timeoutMs?: string };

const env = (name: string) => process.env[name]?.trim() || undefined;
const agentTurnId = () => env("COHUB_TURN_ID");

async function sessionClient(command: Command, opts: SessionOptions) {
  const sessionId = opts.session ?? env("COHUB_SESSION_ID");
  if (!sessionId) return error("Session required", "Pass --session <id>, or run inside a Cohub chat");
  const spaceId = await resolveSpace(command);
  return createClient().space(spaceId).session(sessionId);
}

function questionLine(key: string, question: AskQuestion) {
  if (question.type === "choice") {
    const options = Object.entries(question.criteria).map(([choice, label]) => `    ${choice}=${label}${question.details?.[choice] ? ` — ${question.details[choice]}` : ""}`);
    return `  ${key} (${question.multiple ? "choices, comma-separated" : "choice"}): ${question.instructions}\n${options.join("\n")}`;
  }
  const options = question.type === "score" ? question.criteria.map((label, index) => `${index}=${label}`).join(", ") : "yes, no";
  return `  ${key} (${question.type}): ${question.instructions}\n    ${options}`;
}

function printAsk(ask: Ask) {
  console.log(`${ask.title ?? "Question"}  [${ask.cancelReason ? `${ask.status}: ${ask.cancelReason}` : ask.status}]  ${ask.id}`);
  if (typeof ask.state === "string") console.log(ask.state);
  for (const [key, question] of Object.entries(ask.questions)) {
    const answer = ask.answers?.[key];
    const preset = ask.defaults?.[key];
    console.log(answer ? `  ${key}: ${question.instructions}\n    → ${describeAskAnswer(question, answer)}${answer.type !== "text" && answer.text ? ` — ${answer.text}` : ""}` : questionLine(key, question));
    if (!answer && preset) console.log(`    Default: ${describeAskAnswer(question, preset)}`);
  }
  const { status, error: reason } = ask.continuation;
  if (status && status !== "completed") {
    console.log(`  ${ask.continuation.kind} ${status}${reason ? `: ${reason}` : ""}`);
    if (isAskStalled(ask)) console.log(`  Retry with \`cohub ask retry ${ask.id}\`, or let it go with \`cohub ask cancel ${ask.id}\``);
  }
  if (ask.status === "pending" && ask.expiresAt) console.log(`  Expires ${formatLocalDateTime(ask.expiresAt)}`);
}

function waitTimeout(opts: { timeoutMs?: string }) {
  const requested = opts.timeoutMs ? Number(opts.timeoutMs) : ASK_WAIT_DEFAULT_MS;
  if (!Number.isInteger(requested) || requested < 1 || requested > ASK_MAX_TTL_MS) return error("Invalid timeout", `--timeout-ms must be between 1 and ${ASK_MAX_TTL_MS}`);
  return requested;
}

async function runAsk(command: Command, words: string[], opts: AskOptions) {
  if (!opts.questions && !opts.input) return error("Questions required", "Pass --questions or --input");
  const session = await sessionClient(command, opts);
  const expiresInMs = opts.expires ? parseDuration("--expires", opts.expires) : undefined;
  try {
    const { base, questions, state } = await readQuestionInput(words, opts, { client: createClient(), spaceId: session.spaceId, stateRequired: false });
    const input = {
      ...(typeof base.title === "string" ? { title: base.title } : {}),
      ...(opts.title ? { title: opts.title } : {}),
      ...(state !== undefined && state !== "" ? { state } : {}),
      ...(expiresInMs ? { expiresInMs } : {}),
      questions,
      ...(base.defaults ? { defaults: base.defaults } : {}),
    } as CreateAskInput;
    const created = await session.ask(input);
    if (created.continuation.kind === "suspend" && created.status === "pending") {
      if (jsonRequested(opts)) outJson(created);
      else console.log(formatAskWaiting(created.id));
      process.exitCode = ASK_WAITING_EXIT_CODE;
      return;
    }
    // A local Harness's Turn waits here until the person settles the Ask, which closes with its Turn.
    const live = created.continuation.kind === "live";
    const wait = opts.wait || live || Boolean(agentTurnId());
    const timeoutMs = live && !opts.timeoutMs && created.expiresAt ? Math.max(0, Date.parse(created.expiresAt) - Date.now()) + 5_000 : waitTimeout(opts);
    // A tool timeout may cut the wait short; the id lets the agent read the answer later.
    if (live && created.status === "pending") console.error(`${formatAskWaiting(created.id)} If this stops early, run \`cohub ask get ${created.id} --wait\`.`);
    const ask = wait && created.status === "pending" ? await session.getAsk(created.id, { wait: true, timeoutMs }) : created;
    if (jsonRequested(opts)) return outJson(ask);
    if (ask.status === "answered") return printAsk(ask);
    if (live && ask.status !== "pending") return error(formatAskOutcome(ask), ask.id);
    if (ask.status !== "pending") return error(`Ask ${ask.status}`, ask.id);
    ok(`${wait ? "Still waiting" : "Asked"} — ${ask.id}; read it with \`cohub ask get ${ask.id} --wait\``);
  } catch (e: unknown) {
    handleHttp(e);
  }
}

const YES = new Set(["yes", "y", "true", "1"]);
const NO = new Set(["no", "n", "false", "0"]);

export function parseAnswers(questions: Record<string, AskQuestion>, pairs: string[], texts: string[]): Record<string, AskAnswer> {
  const split = (pair: string, flag: string) => {
    const at = pair.indexOf("=");
    if (at <= 0) return error(`Invalid ${flag}`, `Use key=value, got ${pair}`);
    const key = pair.slice(0, at);
    if (!Object.hasOwn(questions, key)) return error("Unknown question", `${key} is not one of: ${Object.keys(questions).join(", ")}`);
    return [key, pair.slice(at + 1)] as const;
  };
  const answers: Record<string, AskAnswer> = {};
  for (const pair of pairs) {
    const [key, value] = split(pair, "answer");
    const question = questions[key] as AskQuestion;
    if (question.type === "noul") {
      const word = value.toLowerCase();
      if (!YES.has(word) && !NO.has(word)) return error("Invalid answer", `${key} takes yes or no`);
      answers[key] = { type: "noul", noul: YES.has(word) };
    } else if (question.type === "choice" && question.multiple) {
      const choices = [...new Set(value.split(",").map((choice) => choice.trim()).filter(Boolean))];
      const unknown = choices.find((choice) => !Object.hasOwn(question.criteria, choice));
      if (!choices.length || unknown !== undefined) return error("Invalid answer", `${key} takes any of: ${Object.keys(question.criteria).join(", ")}, comma-separated`);
      answers[key] = { type: "choices", choices };
    } else if (question.type === "choice") {
      if (!Object.hasOwn(question.criteria, value)) return error("Invalid answer", `${key} takes one of: ${Object.keys(question.criteria).join(", ")}`);
      answers[key] = { type: "choice", choice: value };
    } else {
      const index = /^\d+$/.test(value) ? Number(value) : question.criteria.indexOf(value);
      if (index < 0 || index >= question.criteria.length) return error("Invalid answer", `${key} takes 0-${question.criteria.length - 1} or a label`);
      answers[key] = { type: "score", score: index };
    }
  }
  for (const pair of texts) {
    const [key, text] = split(pair, "--text");
    const picked = answers[key];
    answers[key] = picked && picked.type !== "text" ? { ...picked, text } : { type: "text", text };
  }
  return answers;
}

// Commander hands options `ask` shares with a subcommand to `ask`, so subcommands read them merged.
export function registerAskCommand(parent: Command): void {
  const ask = parent
    .command("ask [state...]")
    .description("Ask a person in this chat; an agent's Turn pauses here until they respond")
    .option("-q, --questions <json|path>", "Questions as inline JSON or a JSON file (same shape as `cohub decision`)")
    .option("--input <path>", "Full request JSON file (title, state, questions)")
    .option("--image <path-or-url>", "Attach an image to the state", collectOption, [])
    .option("--title <text>", "Short title shown on the card")
    .option("--expires <duration>", "Close the question if nobody answers in time (default: no deadline, max 30d)")
    .option("--session <id>", "Chat to ask in (default: the current chat)")
    .option("--wait", "Wait for the answer here (outside an agent's Turn)")
    .option("--timeout-ms <ms>", `How long --wait waits (default ${ASK_WAIT_DEFAULT_MS})`)
    .option("--json", "Output as JSON")
    .addHelpText("after", `
Each question can also be answered in the person's own words.

Examples:
  cohub ask 'Generating 10 videos costs about $20.' --title "Continue?" \\
    -q '{"go":{"type":"choice","instructions":"Generate them now?","criteria":{"go":"Generate","cheaper":"Use a cheaper model","stop":"Stop"}}}'
  cohub ask --input request.json --wait
  cohub ask ls
  cohub ask answer <id> go=cheaper --text go="draft quality is fine"`)
    .action((words: string[], opts: AskOptions) => runAsk(parent, words, opts));

  ask.command("ls")
    .description("Open questions in this chat")
    .option("--all", "Include answered, cancelled and expired questions")
    .option("--session <id>", "Chat (default: the current chat)")
    .option("--json", "Output as JSON")
    .action(async (_opts: unknown, command: Command) => {
      const opts = command.optsWithGlobals<SessionOptions & { all?: boolean }>();
      const session = await sessionClient(parent, opts);
      try {
        const asks = await session.asks({ status: opts.all ? "all" : "pending" });
        if (jsonRequested(opts)) return outJson(asks);
        table(asks.map((item) => ({ ...item, questions: Object.keys(item.questions).join(", ") })), [
          { key: "id", label: "ID" },
          { key: "status", label: "STATUS" },
          { key: "title", label: "TITLE" },
          { key: "questions", label: "QUESTIONS" },
          { key: "expiresAt", label: "EXPIRES", format: formatLocalDateTime },
        ]);
      } catch (e: unknown) {
        handleHttp(e);
      }
    });

  ask.command("get <id>")
    .description("Show a question and its answer")
    .option("--wait", "Wait until it is answered, cancelled or expires")
    .option("--timeout-ms <ms>", `How long --wait waits (default ${ASK_WAIT_DEFAULT_MS})`)
    .option("--session <id>", "Chat (default: the current chat)")
    .option("--json", "Output as JSON")
    .action(async (id: string, _opts: unknown, command: Command) => {
      const opts = command.optsWithGlobals<SessionOptions & { wait?: boolean; timeoutMs?: string }>();
      const session = await sessionClient(parent, opts);
      const timeoutMs = opts.wait ? waitTimeout(opts) : undefined;
      try {
        const result = await session.getAsk(id, { wait: opts.wait, timeoutMs });
        if (jsonRequested(opts)) return outJson(result);
        printAsk(result);
      } catch (e: unknown) {
        handleHttp(e);
      }
    });

  for (const action of ["answer", "change"]) ask.command(`${action} <id> [answers...]`)
    .description(action === "change" ? "Preview draft answers without submitting" : "Answer a question asked of you: key=value per question")
    .option("--text <key=text>", "Answer or add a note in your own words", collectOption, [])
    .option("--answers <json|path>", "Answers as JSON, as the API takes them")
    .option("--session <id>", "Chat (default: the current chat)")
    .option("--json", "Output as JSON")
    .action(async (id: string, pairs: string[], _opts: unknown, command: Command) => {
      const opts = command.optsWithGlobals<SessionOptions & { text: string[]; answers?: string }>();
      const session = await sessionClient(parent, opts);
      try {
        const answers = opts.answers
          ? await readJsonObject(opts.answers, "answers") as Record<string, AskAnswer>
          : parseAnswers((await session.getAsk(id)).questions, pairs, opts.text);
        if (action === "change") return outJson(await session.changeAsk(id, answers));
        const result = await session.answerAsk(id, answers);
        if (jsonRequested(opts)) return outJson(result);
        ok(result.held ? "Answered; sending the held message" : "Answered");
      } catch (e: unknown) {
        handleHttp(e);
      }
    });

  ask.command("retry <id>")
    .description("Try again what an answer started, after it was blocked or failed")
    .option("--session <id>", "Chat (default: the current chat)")
    .option("--json", "Output as JSON")
    .action(async (id: string, _opts: unknown, command: Command) => {
      const opts = command.optsWithGlobals<SessionOptions>();
      const session = await sessionClient(parent, opts);
      try {
        const current = await session.getAsk(id);
        if (!isAskStalled(current) || !current.answers) return error("Nothing to retry", `Ask ${id} is ${current.continuation.status ?? current.status}`);
        const result = await session.answerAsk(id, current.answers);
        if (jsonRequested(opts)) return outJson(result);
        ok("Retrying");
      } catch (e: unknown) {
        handleHttp(e);
      }
    });

  ask.command("cancel <id>")
    .description("Dismiss an open question without answering (a held message is not sent), or let go of one that stopped short")
    .option("--session <id>", "Chat (default: the current chat)")
    .option("--json", "Output as JSON")
    .action(async (id: string, _opts: unknown, command: Command) => {
      const opts = command.optsWithGlobals<SessionOptions>();
      const session = await sessionClient(parent, opts);
      try {
        const result = await session.cancelAsk(id);
        if (jsonRequested(opts)) return outJson(result);
        ok("Dismissed");
      } catch (e: unknown) {
        handleHttp(e);
      }
    });
}
