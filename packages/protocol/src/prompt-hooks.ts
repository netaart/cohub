import type { ContentBlock } from "./core/content.js";

export const PROMPT_HOOK_EVENT = "session.prompt.submit";
export const PLATFORM_HOOKS_DIR = ".cohub/platform-hooks";
export const PROMPT_HOOK_DEFAULT_TIMEOUT_SECS = 10;
export const PROMPT_HOOK_MAX_TIMEOUT_SECS = 60;
export const PROMPT_HOOK_BLOCK_EXIT_CODE = 2;
export const PROMPT_HOOK_EXECUTION_SOURCE = "prompt_hook";

export type PromptHookScope = "space" | "platform";
export type PromptHookOnError = "continue" | "block";
export type PromptHookField = "content" | "model" | "thinkingLevel";
export type PromptHookRunStatus = "passed" | "changed" | "blocked" | "failed";

export type PromptHookRequest = {
  content: ContentBlock[];
  model: string | null;
  provider: string | null;
  thinkingLevel: string | null;
};

export type PromptHookContext = {
  spaceId: string;
  sessionId: string;
  userId: string;
  source: string;
  harness: string;
  credential: "platform" | "user" | null;
};

export type PromptHookInput = {
  event: typeof PROMPT_HOOK_EVENT;
  context: PromptHookContext;
  request: PromptHookRequest;
};

export type PromptHookRun = {
  path: string;
  scope: PromptHookScope;
  status: PromptHookRunStatus;
  durationMs: number;
  changed?: PromptHookField[];
  error?: string;
};

export type TurnHooksMeta = {
  runs: PromptHookRun[];
  durationMs: number;
  taskRunId?: string | null;
  original?: ContentBlock[];
  requested?: Pick<PromptHookRequest, "model" | "provider" | "thinkingLevel">;
};

const isRecord = (value: unknown): value is Record<string, unknown> =>
  Boolean(value) && typeof value === "object" && !Array.isArray(value);
const nullableText = (value: unknown) => (typeof value === "string" ? value : null);
const RUN_STATUSES = new Set<PromptHookRunStatus>(["passed", "changed", "blocked", "failed"]);
const FIELDS = new Set<PromptHookField>(["content", "model", "thinkingLevel"]);

function readRun(value: unknown): PromptHookRun | null {
  if (!isRecord(value) || typeof value.path !== "string") return null;
  const status = value.status as PromptHookRunStatus;
  if (!RUN_STATUSES.has(status)) return null;
  const changed = Array.isArray(value.changed)
    ? value.changed.filter((field): field is PromptHookField => FIELDS.has(field as PromptHookField))
    : [];
  return {
    path: value.path,
    scope: value.scope === "platform" ? "platform" : "space",
    status,
    durationMs: typeof value.durationMs === "number" && value.durationMs >= 0 ? value.durationMs : 0,
    ...(changed.length ? { changed } : {}),
    ...(typeof value.error === "string" && value.error ? { error: value.error } : {}),
  };
}

export function readTurnHooksMeta(meta: unknown): TurnHooksMeta | null {
  const hooks = isRecord(meta) ? meta.hooks : null;
  if (!isRecord(hooks) || !Array.isArray(hooks.runs)) return null;
  const runs = hooks.runs.map(readRun).filter((run): run is PromptHookRun => run !== null);
  if (!runs.length) return null;
  const requested = isRecord(hooks.requested)
    ? {
        model: nullableText(hooks.requested.model),
        provider: nullableText(hooks.requested.provider),
        thinkingLevel: nullableText(hooks.requested.thinkingLevel),
      }
    : undefined;
  return {
    runs,
    durationMs: typeof hooks.durationMs === "number" && hooks.durationMs >= 0 ? hooks.durationMs : 0,
    taskRunId: typeof hooks.taskRunId === "string" ? hooks.taskRunId : null,
    ...(Array.isArray(hooks.original) ? { original: hooks.original as ContentBlock[] } : {}),
    ...(requested ? { requested } : {}),
  };
}
