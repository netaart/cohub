import { randomUUID } from "node:crypto";
import {
  GENERATION_HOOK_EVENT,
  PROMPT_HOOK_BLOCK_EXIT_CODE,
  type GenerationHookContext,
  type GenerationHookInput,
  type PromptHookAsk,
  type PromptHookRun,
  type PromptHookScope,
  type SpaceHookEventEnvelope,
} from "@cohub/protocol";
import { buildSpaceHookEnv, mergeSpaceHookExecutionEnv } from "./context.js";
import { clipHookReason, HookAskRejected, parseHookOutput, PROMPT_HOOK_INPUT_MAX_BYTES, promptHookMatches, readHookAsk, type PromptHookAudit, type PromptHookExecution } from "./prompt.js";
import type { PromptHooksServiceDependencies } from "./prompt-service.js";

export type GenerationHookAsked = { path: string; scope: PromptHookScope; ask: PromptHookAsk; data: unknown };

export type GenerationHooksOutcome = {
  taskRunId: string;
  runs: PromptHookRun[];
  blocked: { path: string; reason: string } | null;
  asked: GenerationHookAsked | null;
  permitAskIds: string[];
  /** Answered asks handed to the hook that blocked; they must be consumed so the stale answer is not reused forever. */
  blockedAskIds: string[];
};

export type GenerationHooksRunInput = {
  context: GenerationHookContext & { sessionId: string };
  prepare(): Promise<{ request: GenerationHookInput["request"]; quoteUsd: number | null; answers: ReadonlyMap<string, NonNullable<GenerationHookInput["ask"]>> }>;
  canAsk: boolean;
};

export type GenerationHooksRunner = { run(input: GenerationHooksRunInput): Promise<GenerationHooksOutcome | null> };

export function createGenerationHooksService(deps: Pick<PromptHooksServiceDependencies, "loadSpaceHooks" | "resolveSpaceOwner" | "runSpaceHook" | "recordTaskRun" | "logger">): GenerationHooksRunner {
  const logger = deps.logger ?? console;
  return {
    async run({ context, prepare, canAsk }) {
      const definitions = await deps.loadSpaceHooks(context.spaceId).catch((error: unknown) => {
        logger.warn(`[GenerationHooks] failed to load Space hooks spaceId=${context.spaceId}: ${error instanceof Error ? error.message : String(error)}`);
        return [];
      });
      const hooks = definitions.filter((definition) => promptHookMatches(definition, context, GENERATION_HOOK_EVENT));
      if (!hooks.length) return null;
      const ownerUserId = await deps.resolveSpaceOwner(context.spaceId);
      if (!ownerUserId) return null;
      const { request, quoteUsd, answers } = await prepare();

      const taskRunId = randomUUID();
      const startedAt = Date.now();
      const event: SpaceHookEventEnvelope = {
        id: taskRunId, type: GENERATION_HOOK_EVENT, timestamp: startedAt, spaceId: context.spaceId, sessionId: context.sessionId,
        payload: { source: context.source, model: request.model },
      };
      const runs: PromptHookRun[] = [];
      const audit: PromptHookAudit[] = [];
      let blocked: GenerationHooksOutcome["blocked"] = null;
      let asked: GenerationHookAsked | null = null;
      const permitAskIds: string[] = [];
      const blockedAskIds: string[] = [];

      for (const definition of hooks) {
        const { path } = definition;
        const ask = answers.get(path);
        const input = JSON.stringify({ event: GENERATION_HOOK_EVENT, context, request, quoteUsd, ...(ask ? { ask } : {}) } satisfies GenerationHookInput);
        const hookStartedAt = Date.now();
        const execution: PromptHookExecution = Buffer.byteLength(input) > PROMPT_HOOK_INPUT_MAX_BYTES
          ? { exitCode: null, stdout: "", stderr: "", error: `hook input exceeds ${PROMPT_HOOK_INPUT_MAX_BYTES} bytes` }
          : await deps.runSpaceHook({
              spaceId: context.spaceId, sessionId: context.sessionId, ownerUserId, taskRunId, definition, input,
              env: mergeSpaceHookExecutionEnv({ userEnv: definition.env, hookEnv: buildSpaceHookEnv({ event, hookPath: path, taskRunId, eventActorUserId: context.userId, executionUserId: ownerUserId }) }),
            }).catch((error: unknown) => ({ exitCode: null, stdout: "", stderr: "", error: error instanceof Error ? error.message : String(error) }));

        let run: PromptHookRun;
        if (execution.exitCode === PROMPT_HOOK_BLOCK_EXIT_CODE) {
          run = { path, scope: "space", status: "blocked", durationMs: 0, error: clipHookReason(execution.stderr) || "Blocked by generation hook" };
        } else if (!execution.error && execution.exitCode === 0) {
          try {
            const parsed = execution.stdout.trim() ? parseHookOutput(execution.stdout) : {};
            const question = readHookAsk(parsed);
            if (question && ask) throw new HookAskRejected("asked again after an answer");
            if (question && !canAsk) throw new HookAskRejected(question.ask.title ?? "Needs a confirmation nobody can give here");
            if (question) asked = { path, scope: "space", ...question };
            run = { path, scope: "space", status: question ? "asked" : "passed", durationMs: 0 };
          } catch (error) {
            const message = error instanceof Error ? error.message : String(error);
            run = error instanceof HookAskRejected
              ? { path, scope: "space", status: "blocked", durationMs: 0, error: clipHookReason(message) }
              : { path, scope: "space", status: "failed", durationMs: 0, error: clipHookReason(`invalid output: ${message}`) };
          }
        } else {
          const stderr = clipHookReason(execution.stderr);
          run = { path, scope: "space", status: "failed", durationMs: 0, error: execution.error ?? `exit ${execution.exitCode ?? "unknown"}${stderr ? `: ${stderr}` : ""}` };
        }
        run.durationMs = Math.max(0, Date.now() - hookStartedAt);
        if (ask && run.status === "passed") permitAskIds.push(ask.id);
        runs.push(run);
        audit.push({ ...run, exitCode: execution.exitCode, stdout: execution.stdout, stderr: execution.stderr });
        if (run.status === "blocked" || (run.status === "failed" && (definition.onError === "block" || ask))) {
          if (ask && run.status === "blocked") blockedAskIds.push(ask.id);
          blocked = { path, reason: run.error ?? "Blocked by generation hook" };
          break;
        }
        if (asked) break;
      }

      void deps.recordTaskRun({ taskRunId, event, userId: ownerUserId, runs: audit, durationMs: Math.max(0, Date.now() - startedAt), blocked })
        .catch((error: unknown) => logger.warn(`[GenerationHooks] failed to record task run ${taskRunId}: ${error instanceof Error ? error.message : String(error)}`));
      return { taskRunId, runs, blocked, asked, permitAskIds: blocked || asked ? [] : permitAskIds, blockedAskIds };
    },
  };
}
