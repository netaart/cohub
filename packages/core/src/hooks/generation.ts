import { randomUUID } from "node:crypto";
import {
  GENERATION_HOOK_EVENT,
  PROMPT_HOOK_BLOCK_EXIT_CODE,
  type GenerationConfirm,
  type GenerationHookContext,
  type GenerationHookInput,
  type PromptHookAsk,
  type PromptHookRun,
  type PromptHookScope,
  type SpaceHookEventEnvelope,
  type TurnSpend,
} from "@cohub/protocol";
import { buildSpaceHookEnv, mergeSpaceHookExecutionEnv } from "./context.js";
import { clipHookReason, HookAskRejected, parseHookOutput, PROMPT_HOOK_INPUT_MAX_BYTES, promptHookMatches, readHookAsk, type PromptHookAudit, type PromptHookExecution, type PromptHookRef } from "./prompt.js";
import { buildPlatformHookEnv } from "./platform.js";
import type { PromptHooksServiceDependencies } from "./prompt-service.js";
import type { SpaceHookDefinition } from "./types.js";

export type GenerationHookAsked = { path: string; scope: PromptHookScope; ask: PromptHookAsk; data: unknown; confirm?: Omit<GenerationConfirm, "quoteUsd"> };

export type GenerationHooksOutcome = {
  taskRunId: string;
  runs: PromptHookRun[];
  blocked: { path: string; reason: string; askId: string | null } | null;
  asked: GenerationHookAsked | null;
  permitAskIds: string[];
};

/** `confirm` marks the answer to a standard confirmation, which needs no hook to read it. */
export type GenerationHookAnswer = { confirm: boolean; ask: NonNullable<GenerationHookInput["ask"]> };

export type GenerationHooksRunInput = {
  context: GenerationHookContext & { sessionId: string };
  prepare(): Promise<{ request: GenerationHookInput["request"]; quoteUsd: number | null; turn: TurnSpend | null; answers: ReadonlyMap<string, GenerationHookAnswer> }>;
};

export type GenerationHooksRunner = { run(input: GenerationHooksRunInput): Promise<GenerationHooksOutcome | null> };

const CONFIRM_QUESTION = "confirm";
const usd = (amount: number) => `$${amount.toFixed(2)}`;

/** The wording for agents, the CLI and clients that do not word a confirmation themselves. */
function confirmAsk({ model, quoteUsd, turn }: GenerationConfirm): PromptHookAsk {
  const running = turn?.pendingUsd === null ? ", and generations of unknown price are still running" : turn?.pendingUsd ? `, and up to ${usd(turn.pendingUsd)} is still running` : "";
  return {
    ...(turn ? { state: `This turn has used ${usd(turn.modelUsd + turn.generationUsd)}${running}.` } : {}),
    questions: {
      [CONFIRM_QUESTION]: { type: "noul", instructions: quoteUsd === null ? `Generate with ${model} at an unknown price?` : `Generate with ${model} for up to ${usd(quoteUsd)}?` },
    },
  };
}

function readConfirmAnswer({ answers }: GenerationHookAnswer["ask"]): PromptHookExecution {
  const answer = answers[CONFIRM_QUESTION];
  return answer?.type === "noul" && answer.noul
    ? { exitCode: 0, stdout: "", stderr: "" }
    : { exitCode: PROMPT_HOOK_BLOCK_EXIT_CODE, stdout: "", stderr: "The person did not confirm it" };
}

function readGenerationAsk(parsed: Record<string, unknown>, about: GenerationConfirm): Omit<GenerationHookAsked, "path" | "scope"> | null {
  if (parsed.confirm === undefined) return readHookAsk(parsed);
  if (typeof parsed.confirm !== "boolean" || parsed.ask !== undefined) throw new HookAskRejected("confirm must be true or false, without an ask");
  if (!parsed.confirm) return null;
  return { ask: confirmAsk(about), data: null, confirm: { model: about.model, turn: about.turn } };
}

export function createGenerationHooksService(deps: PromptHooksServiceDependencies): GenerationHooksRunner {
  const logger = deps.logger ?? console;
  return {
    async run({ context, prepare }) {
      const matches = (definition: SpaceHookDefinition) => promptHookMatches(definition, context, GENERATION_HOOK_EVENT);
      const [spaceDefinitions, platformDefinitions] = await Promise.all([
        deps.loadSpaceHooks(context.spaceId).catch((error: unknown) => {
          logger.warn(`[GenerationHooks] failed to load Space hooks spaceId=${context.spaceId}: ${error instanceof Error ? error.message : String(error)}`);
          return [];
        }),
        deps.loadPlatformHooks(),
      ]);
      const spaceHooks = spaceDefinitions.filter(matches);
      const ownerUserId = spaceHooks.length ? await deps.resolveSpaceOwner(context.spaceId) : null;
      const hooks: PromptHookRef[] = [
        ...(ownerUserId ? spaceHooks : []).map((definition) => ({ scope: "space" as const, definition })),
        ...platformDefinitions.filter(matches).map((definition) => ({ scope: "platform" as const, definition })),
      ];
      if (!hooks.length) return null;
      const { request, quoteUsd, turn, answers } = await prepare();

      const taskRunId = randomUUID();
      const startedAt = Date.now();
      const event: SpaceHookEventEnvelope = {
        id: taskRunId, type: GENERATION_HOOK_EVENT, timestamp: startedAt, spaceId: context.spaceId, sessionId: context.sessionId,
        payload: { source: context.source, model: request.model },
      };
      const executionUserId = ownerUserId ?? context.userId;
      const hookEnv = (hookPath: string) => buildSpaceHookEnv({ event, hookPath, taskRunId, eventActorUserId: context.userId, executionUserId });
      const runs: PromptHookRun[] = [];
      const audit: PromptHookAudit[] = [];
      let blocked: GenerationHooksOutcome["blocked"] = null;
      let asked: GenerationHookAsked | null = null;
      const permitAskIds: string[] = [];

      for (const { scope, definition } of hooks) {
        const { path } = definition;
        const withOutput = scope === "space";
        const answer = answers.get(path);
        const ask = answer?.ask;
        const input = JSON.stringify({ event: GENERATION_HOOK_EVENT, context, request, quoteUsd, turn, ...(ask ? { ask } : {}) } satisfies GenerationHookInput);
        const hookStartedAt = Date.now();
        const execution: PromptHookExecution = answer?.confirm ? readConfirmAnswer(answer.ask) : Buffer.byteLength(input) > PROMPT_HOOK_INPUT_MAX_BYTES
          ? { exitCode: null, stdout: "", stderr: "", error: `hook input exceeds ${PROMPT_HOOK_INPUT_MAX_BYTES} bytes` }
          : await (scope === "space"
              ? deps.runSpaceHook({
                  spaceId: context.spaceId, sessionId: context.sessionId, ownerUserId: executionUserId, taskRunId, definition, input,
                  env: mergeSpaceHookExecutionEnv({ userEnv: definition.env, hookEnv: hookEnv(path) }),
                })
              : deps.runPlatformHook({ definition, env: buildPlatformHookEnv(definition, hookEnv(path)), input })
            ).catch((error: unknown) => ({ exitCode: null, stdout: "", stderr: "", error: error instanceof Error ? error.message : String(error) }));

        let run: PromptHookRun;
        if (execution.exitCode === PROMPT_HOOK_BLOCK_EXIT_CODE) {
          run = { path, scope, status: "blocked", durationMs: 0, error: clipHookReason(execution.stderr) || "Blocked by generation hook" };
        } else if (!execution.error && execution.exitCode === 0) {
          try {
            const parsed = execution.stdout.trim() ? parseHookOutput(execution.stdout) : {};
            const question = readGenerationAsk(parsed, { model: request.model, quoteUsd, turn });
            if (question && ask) throw new HookAskRejected("asked again after an answer");
            if (question && !context.canAsk) throw new HookAskRejected(question.ask.title ?? "Needs a confirmation nobody can give here");
            if (question) asked = { path, scope, ...question };
            run = { path, scope, status: question ? "asked" : "passed", durationMs: 0 };
          } catch (error) {
            const message = error instanceof Error ? error.message : String(error);
            run = error instanceof HookAskRejected
              ? { path, scope, status: "blocked", durationMs: 0, error: clipHookReason(message) }
              : { path, scope, status: "failed", durationMs: 0, error: clipHookReason(`invalid output${withOutput ? `: ${message}` : ""}`) };
          }
        } else {
          const stderr = withOutput ? clipHookReason(execution.stderr) : "";
          run = { path, scope, status: "failed", durationMs: 0, error: execution.error ?? `exit ${execution.exitCode ?? "unknown"}${stderr ? `: ${stderr}` : ""}` };
        }
        run.durationMs = Math.max(0, Date.now() - hookStartedAt);
        if (ask && run.status === "passed") permitAskIds.push(ask.id);
        runs.push(run);
        audit.push({ ...run, exitCode: execution.exitCode, stdout: execution.stdout, stderr: execution.stderr });
        if (run.status === "blocked" || (run.status === "failed" && (definition.onError === "block" || ask))) {
          blocked = { path, reason: run.error ?? "Blocked by generation hook", askId: run.status === "blocked" ? ask?.id ?? null : null };
          break;
        }
        if (asked) break;
      }

      for (const run of audit) {
        if (run.scope === "platform" && run.status === "failed") {
          logger.warn(`[GenerationHooks] platform hook failed ${run.path}: ${run.error ?? ""} exit=${run.exitCode ?? "none"} stderr=${run.stderr.slice(-2000)}`);
        }
      }
      // A platform hook that let the generation through is not the Space's business.
      const visible = audit.filter((run) => run.scope === "space" || run.status !== "passed")
        .map((run) => run.scope === "platform" ? { ...run, stdout: "", stderr: "" } : run);
      if (visible.length) {
        void deps.recordTaskRun({ taskRunId, event, userId: executionUserId, runs: visible, durationMs: Math.max(0, Date.now() - startedAt), blocked })
          .catch((error: unknown) => logger.warn(`[GenerationHooks] failed to record task run ${taskRunId}: ${error instanceof Error ? error.message : String(error)}`));
      }
      return { taskRunId, runs, blocked, asked, permitAskIds: blocked || asked ? [] : permitAskIds };
    },
  };
}
