import { randomUUID } from "node:crypto";
import {
  PROMPT_HOOK_EVENT,
  type PromptHookContext,
  type PromptHookRequest,
  type PromptHookRun,
  type SpaceHookEventEnvelope,
} from "@cohub/protocol";
import { buildSpaceHookEnv, mergeSpaceHookExecutionEnv } from "./context.js";
import { buildPlatformHookEnv } from "./platform.js";
import {
  promptHookMatches,
  runPromptHookChain,
  type PromptHookAudit,
  type PromptHookAsked,
  type PromptHookExecution,
  type PromptHookRef,
  type PromptHookResume,
} from "./prompt.js";
import type { HookActor, HookMemory, HookStateWrite } from "./memory.js";
import type { SpaceHookDefinition } from "./types.js";

export type PromptHooksOutcome = {
  pendingState?: HookStateWrite[];
  commitState?: () => Promise<void>;
  request: PromptHookRequest;
  runs: PromptHookRun[];
  durationMs: number;
  taskRunId: string;
  blocked: { path: string; reason: string } | null;
  asked: PromptHookAsked | null;
};

export type PromptHooksRunInput = {
  context: Omit<PromptHookContext, "locale">;
  request: PromptHookRequest;
  submissionId: string;
  canAsk: boolean;
  pendingState?: HookStateWrite[];
  resume?: PromptHookResume | null;
};

export type PromptHooksRunner = {
  run(input: PromptHooksRunInput): Promise<PromptHooksOutcome | null>;
};

export type PromptHookTaskRecord = {
  taskRunId: string;
  event: SpaceHookEventEnvelope;
  userId: string;
  runs: PromptHookAudit[];
  durationMs: number;
  blocked: { path: string; reason: string } | null;
};

export type PromptHooksServiceDependencies = {
  loadSpaceHooks(spaceId: string): Promise<SpaceHookDefinition[]>;
  loadPlatformHooks(): Promise<SpaceHookDefinition[]>;
  resolveSpaceOwner(spaceId: string): Promise<string | null>;
  loadMemory(actor: HookActor, hooks: PromptHookRef[], pending?: HookStateWrite[]): Promise<HookMemory>;
  readLocale(userId: string): Promise<string | null>;
  runSpaceHook(input: {
    spaceId: string;
    sessionId: string;
    draft?: boolean;
    ownerUserId: string;
    taskRunId: string;
    definition: SpaceHookDefinition;
    env: Record<string, string>;
    input: string;
  }): Promise<PromptHookExecution>;
  runPlatformHook(input: { definition: SpaceHookDefinition; env: Record<string, string>; input: string }): Promise<PromptHookExecution>;
  recordTaskRun(record: PromptHookTaskRecord): Promise<void>;
  logger?: Pick<Console, "warn">;
};

export function createPromptHooksService(deps: PromptHooksServiceDependencies): PromptHooksRunner {
  const logger = deps.logger ?? console;
  return {
    async run({ context, request, submissionId, canAsk, resume, pendingState }) {
      const filter = { sessionId: context.sessionId, source: context.source };
      const [spaceDefinitions, platformDefinitions] = await Promise.all([
        deps.loadSpaceHooks(context.spaceId).catch((error: unknown) => {
          logger.warn(`[PromptHooks] failed to load Space hooks spaceId=${context.spaceId}: ${error instanceof Error ? error.message : String(error)}`);
          return [];
        }),
        deps.loadPlatformHooks(),
      ]);
      let spaceHooks = spaceDefinitions.filter((definition) => promptHookMatches(definition, filter));
      const platformHooks = platformDefinitions.filter((definition) => promptHookMatches(definition, filter));
      if (!spaceHooks.length && !platformHooks.length) return null;

      const ownerUserId = spaceHooks.length
        ? await deps.resolveSpaceOwner(context.spaceId).catch((error: unknown) => {
            logger.warn(`[PromptHooks] failed to resolve Space owner spaceId=${context.spaceId}: ${error instanceof Error ? error.message : String(error)}`);
            return null;
          })
        : null;
      if (!ownerUserId) spaceHooks = [];
      if (!spaceHooks.length && !platformHooks.length) return null;

      const taskRunId = randomUUID();
      const event: SpaceHookEventEnvelope = {
        id: taskRunId,
        type: PROMPT_HOOK_EVENT,
        timestamp: Date.now(),
        spaceId: context.spaceId,
        sessionId: context.sessionId,
        payload: { source: context.source },
      };
      const hookEnv = (definition: SpaceHookDefinition) => buildSpaceHookEnv({
        event,
        hookPath: definition.path,
        taskRunId,
        eventActorUserId: context.userId,
        executionUserId: ownerUserId ?? context.userId,
      });
      const hooks: PromptHookRef[] = [
        ...spaceHooks.map((definition) => ({ scope: "space" as const, definition })),
        ...platformHooks.map((definition) => ({ scope: "platform" as const, definition })),
      ];
      const active = resume ? hooks.filter(hook => !resume.completed.includes(hook.definition.path)) : hooks;
      const [locale, memory] = await Promise.all([deps.readLocale(context.userId), deps.loadMemory(context, active, pendingState)]);
      const chain = await runPromptHookChain({
        hooks, memory,
        context: { ...context, locale },
        request,
        submissionId,
        canAsk,
        resume,
        execute: ({ scope, definition }, input) => scope === "space"
          ? deps.runSpaceHook({
              spaceId: context.spaceId,
              sessionId: context.sessionId,
              ownerUserId: ownerUserId as string,
              taskRunId,
              definition,
              env: mergeSpaceHookExecutionEnv({ userEnv: definition.env, hookEnv: hookEnv(definition) }),
              input,
            })
          : deps.runPlatformHook({ definition, env: buildPlatformHookEnv(definition, hookEnv(definition)), input }),
      });

      for (const run of chain.audit) {
        if (run.scope === "platform" && run.status === "failed") {
          logger.warn(`[PromptHooks] platform hook failed ${run.path}: ${run.error ?? ""} exit=${run.exitCode ?? "none"} stderr=${run.stderr.slice(-2000)}`);
        }
      }
      const runs = chain.runs.filter((run) => run.scope === "space" || run.status !== "passed");
      if (!runs.length && !resume && !memory.writes.length) return null;
      if (runs.length || resume) void deps.recordTaskRun({
        taskRunId,
        event,
        userId: ownerUserId ?? context.userId,
        runs: chain.audit.map((run) => run.scope === "platform" ? { ...run, stdout: "", stderr: "" } : run),
        durationMs: chain.durationMs,
        blocked: chain.blocked,
      }).catch((error: unknown) => {
        logger.warn(`[PromptHooks] failed to record task run ${taskRunId}: ${error instanceof Error ? error.message : String(error)}`);
      });
      return {
        request: chain.request, runs, durationMs: chain.durationMs, taskRunId, blocked: chain.blocked, asked: chain.asked,
        ...(chain.asked ? { pendingState: memory.writes } : !chain.blocked && memory.writes.length ? { commitState: memory.commit } : {}),
      };
    },
  };
}
