import type { CreateSpaceDecisionInput, DecisionAnswer, SpaceDecisionResult } from "@neta-art/cohub";
import type { Command } from "commander";
import { createClient } from "../client.js";
import { collectOption } from "../command-input.js";
import { mergeDecisionState, readQuestionInput } from "../question-input.js";
import { error, handleHttp, json as outJson, jsonRequested, table } from "../output.js";
import { resolveSpace } from "../space.js";

type DecisionOptions = {
  questions?: string;
  input?: string;
  image?: string[];
  model?: string;
  provider?: string;
  json?: boolean;
};

const LIST_MODELS_HINT = "List decision models with `cohub models ls --model-type decision`";

export { mergeDecisionState };

function formatAnswer(answer: DecisionAnswer): string {
  if (answer.type === "noul") return (answer.noul ?? 0).toFixed(2);
  if (answer.type === "choice") return answer.choice ?? "";
  const top = Object.entries(answer.probabilities ?? {}).sort(([, a], [, b]) => b - a)[0]?.[0];
  const label = top === undefined ? undefined : answer.legend?.[top];
  return `${(answer.score ?? 0).toFixed(2)}${label ? ` ${label}` : ""}`;
}

function printResult(result: SpaceDecisionResult) {
  table(
    Object.entries(result.answers).map(([key, answer]) => ({
      question: key,
      type: answer.type,
      answer: formatAnswer(answer),
      confidence: answer.confidence,
    })),
    [
      { key: "question", label: "QUESTION" },
      { key: "type", label: "TYPE" },
      { key: "answer", label: "ANSWER" },
      { key: "confidence", label: "CONFIDENCE", format: (value) => (typeof value === "number" ? value.toFixed(2) : "") },
    ],
  );
  const cost = result.usage.cost?.total;
  process.stderr.write(`\n  ${result.provider}/${result.model}${typeof cost === "number" ? `  cost: $${cost}` : ""}\n`);
}

async function runDecisionCommand(command: Command, words: string[], opts: DecisionOptions) {
  if (!opts.questions && !opts.input) return error("Questions required", "Pass --questions or --input");
  const spaceId = await resolveSpace(command, { home: true });
  const client = createClient();
  try {
    const { base, questions, state } = await readQuestionInput(words, opts, { client, spaceId, stateRequired: true });
    const input = {
      ...base,
      provider: opts.provider ?? base.provider,
      model: opts.model ?? base.model,
      state,
      questions,
    } as CreateSpaceDecisionInput;
    const result = await client.space(spaceId).decision(input);
    if (jsonRequested(opts)) return outJson(result);
    printResult(result);
  } catch (e: unknown) {
    handleHttp(e, (e as { code?: unknown }).code === "model_not_found" ? LIST_MODELS_HINT : undefined);
  }
}

export function registerDecisionCommand(parent: Command): void {
  parent
    .command("decision [state...]")
    .description("Answer yes/no, choice and score questions about text or images")
    .option("-q, --questions <json|path>", "Questions as inline JSON or a JSON file")
    .option("--input <path>", "Full request JSON file (state, questions, model)")
    .option("--image <path-or-url>", "Attach an image to the state", collectOption, [])
    .option("-m, --model <model>", "Decision model ID")
    .option("-p, --provider <provider>", "Provider name")
    .option("--json", "Output as JSON")
    .addHelpText("after", `
Examples:
  cohub decision "I was charged twice" -q '{"refund":{"type":"noul","instructions":"Refund?"}}'
  cat ticket.txt | cohub decision -q questions.json --json
  cohub decision "Duplicate charge?" --image receipt.png -q questions.json
  cohub decision --input request.json
  cohub models ls --model-type decision`)
    .action((words: string[], opts: DecisionOptions) => runDecisionCommand(parent, words, opts));
}
