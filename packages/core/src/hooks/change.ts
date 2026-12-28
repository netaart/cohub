import { randomUUID } from "node:crypto";
import { askQuestionSetSchema, isSyncHookEvent, type AskAnswer, type AskQuestionSet, type HookChangeInput, type PromptHookScope } from "@cohub/protocol";
import { buildSpaceHookEnv, mergeSpaceHookExecutionEnv } from "./context.js";
import { buildPlatformHookEnv } from "./platform.js";
import { parseHookOutput, promptHookRevision, PROMPT_HOOK_INPUT_MAX_BYTES, type HookChangeSnapshot } from "./prompt.js";
import type { PromptHooksServiceDependencies } from "./prompt-service.js";

export type AskChange = {
  snapshot: HookChangeSnapshot;
  trigger: { path: string; scope: PromptHookScope; event: string };
  base: AskQuestionSet;
  id: string;
  answers: Record<string, AskAnswer>;
  data: unknown;
};

export function createHookChangeRunner(deps: PromptHooksServiceDependencies) {
  return async ({ snapshot, trigger, base, id, answers, data }: AskChange): Promise<AskQuestionSet> => {
    const original = JSON.parse(snapshot.input) as HookChangeInput;
    const { spaceId, sessionId, userId, source } = original.context;
    if (!sessionId || !isSyncHookEvent(trigger.event) || original.event !== trigger.event) throw new Error("Invalid hook context");
    const space = trigger.scope === "space";
    const definitions = await (space ? deps.loadSpaceHooks(spaceId) : deps.loadPlatformHooks());
    const current = definitions.find(d => d.path === trigger.path);
    if (!current?.onChange || promptHookRevision(current) !== snapshot.revision) throw new Error("Hook definition changed");
    const definition = { ...current, run: current.onChange, timeoutSecs: Math.min(current.timeoutSecs ?? 5, 5) };
    const taskRunId = randomUUID();
    const hookEnv = buildSpaceHookEnv({
      event: { id: taskRunId, type: original.event, timestamp: Date.now(), spaceId, sessionId, payload: { source } },
      hookPath: trigger.path, taskRunId, eventActorUserId: userId, executionUserId: userId,
    });
    const input = JSON.stringify({ ...original, ask: { id, answers, data } } satisfies HookChangeInput);
    if (Buffer.byteLength(input) > PROMPT_HOOK_INPUT_MAX_BYTES + 192 * 1024) throw new Error("Draft too large");
    const result = await (space
      ? deps.runSpaceHook({ spaceId, sessionId, ownerUserId: userId, taskRunId, definition, input, draft: true,
          env: mergeSpaceHookExecutionEnv({ userEnv: definition.env, hookEnv }) })
      : deps.runPlatformHook({ definition, input, env: buildPlatformHookEnv(definition, hookEnv) }));
    if (result.error || result.exitCode !== 0) throw new Error("Draft handler failed");
    const update = result.stdout.trim() ? parseHookOutput(result.stdout) : {};
    if (Object.keys(update).some(k => !["state", "questions", "defaults"].includes(k))) throw new Error("Invalid draft update");
    const questions = update.questions;
    if (questions !== undefined && (!questions || typeof questions !== "object" || Array.isArray(questions))) throw new Error("Invalid questions");
    const merged = { ...base.questions, ...(questions ?? {}) };
    const defaults = Object.fromEntries(Object.entries(base.defaults ?? {}).filter(([key]) => !questions || !Object.hasOwn(questions, key)));
    return askQuestionSetSchema.parse({ state: update.state ?? base.state, questions: merged, defaults: update.defaults ?? defaults });
  };
}
