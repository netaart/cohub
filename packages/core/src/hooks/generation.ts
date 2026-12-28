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
  type TurnSpend,
} from "@cohub/protocol";
import { buildSpaceHookEnv, mergeSpaceHookExecutionEnv } from "./context.js";
import { promptHookRevision, type HookChangeSnapshot, clipHookReason, HookAskRejected, parseHookOutput, PROMPT_HOOK_INPUT_MAX_BYTES, promptHookMatches, readHookAsk, type PromptHookAudit, type PromptHookExecution, type PromptHookRef } from "./prompt.js";
import { encodeHookInput } from "./memory.js";
import { buildPlatformHookEnv } from "./platform.js";
import type { PromptHooksServiceDependencies } from "./prompt-service.js";
import type { SpaceHookDefinition } from "./types.js";

export type GenerationHookAsked = { change?: HookChangeSnapshot; path: string; scope: PromptHookScope; ask: PromptHookAsk; data: unknown };

export type GenerationHooksOutcome = {
  taskRunId: string;
  runs: PromptHookRun[];
  blocked: { path: string; reason: string; askId: string | null } | null;
  asked: GenerationHookAsked | null;
  commitState?: () => Promise<void>;
  permitAskIds: string[];
};

export type GenerationHooksRunInput = {
  context: Omit<GenerationHookContext, "locale"> & { sessionId: string };
  prepare(changes?: unknown): Promise<{ request: GenerationHookInput["request"]; quoteUsd: number | null; turn: TurnSpend | null; answers: ReadonlyMap<string, NonNullable<GenerationHookInput["ask"]>> }>;
};

export type GenerationHooksRunner = { run(input: GenerationHooksRunInput): Promise<GenerationHooksOutcome | null> };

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
      const [initial, locale, memory] = await Promise.all([prepare(), deps.readLocale(context.userId), deps.loadMemory(context, hooks)]);

      let { request, quoteUsd, turn, answers } = initial;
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

      for (const hook of hooks) {
        const { scope, definition } = hook;
        const { path } = definition;
        const withOutput = scope === "space";
        const ask = answers.get(path);
        const input = encodeHookInput({
          event: GENERATION_HOOK_EVENT, context: { ...context, locale }, request, quoteUsd, turn, ...(ask ? { ask } : {}),
        }, memory.read(hook), PROMPT_HOOK_INPUT_MAX_BYTES);
        const hookStartedAt = Date.now();
        const execution: PromptHookExecution = input === null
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
            const question = readHookAsk(parsed);
            if (question && ask) throw new HookAskRejected("asked again after an answer");
            if (question && !context.canAsk) throw new HookAskRejected(question.ask.title ?? "Needs a confirmation nobody can give here");
            if (question && parsed.request !== undefined) throw new HookAskRejected("Return request changes after the answer, not alongside ask");
            if (question) {
              asked = { path, scope, ...question, ...(definition.onChange && input ? { change: { revision: promptHookRevision(definition), input } } : {}) };
            } else {
              memory.stage(hook, parsed);
              if (parsed.request !== undefined) {
                try {
                  ({ request, quoteUsd, turn, answers } = await prepare(parsed.request));
                } catch {
                  throw new HookAskRejected("Invalid or unavailable generation hook request");
                }
              }
            }
            run = { path, scope, status: question ? "asked" : parsed.request !== undefined ? "changed" : "passed", durationMs: 0 };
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
        if (ask && (run.status === "passed" || run.status === "changed")) permitAskIds.push(ask.id);
        runs.push(run);
        audit.push({ ...run, exitCode: execution.exitCode, stdout: definition.stateVersion || run.status !== "passed" ? "" : execution.stdout, stderr: execution.stderr });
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
      const visible = audit.filter((run) => run.scope === "space" || (run.status !== "passed" && run.status !== "changed"))
        .map((run) => run.scope === "platform" ? { ...run, stdout: "", stderr: "" } : run);
      if (visible.length) {
        void deps.recordTaskRun({ taskRunId, event, userId: executionUserId, runs: visible, durationMs: Math.max(0, Date.now() - startedAt), blocked })
          .catch((error: unknown) => logger.warn(`[GenerationHooks] failed to record task run ${taskRunId}: ${error instanceof Error ? error.message : String(error)}`));
      }
      return {
        taskRunId, runs, blocked, asked, permitAskIds: asked ? [] : permitAskIds,
        ...(!blocked && !asked && memory.writes.length ? { commitState: memory.commit } : {}),
      };
    },
  };
}
