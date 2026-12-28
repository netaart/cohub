import type { ContentBlock } from "./core/content.js";
import type { GenerationContentBlock, GenerationPolicy } from "./generation/index.js";
import type { ChatSystemMessage } from "./model/chat.js";
import type { ChannelMessageContext } from "./space-hooks.js";
import type { AskAnswer, AskQuestionSet } from "./ask.js";

export const PROMPT_HOOK_EVENT = "session.prompt.submit";
export const GENERATION_HOOK_EVENT = "generation.submit";
export const isSyncHookEvent = (event: string) => event === PROMPT_HOOK_EVENT || event === GENERATION_HOOK_EVENT;
export const PLATFORM_HOOKS_DIR = ".cohub/platform-hooks";
export const PROMPT_HOOK_DEFAULT_TIMEOUT_SECS = 10;
export const PROMPT_HOOK_MAX_TIMEOUT_SECS = 60;
export const PROMPT_HOOK_BLOCK_EXIT_CODE = 2;
export const ASK_CHANGE_EXECUTION_SOURCE = "ask_change";
export const PROMPT_HOOK_EXECUTION_SOURCE = "prompt_hook";
export const PROMPT_HOOK_DATA_MAX_BYTES = 16 * 1024;

export type PromptHookScope = "space" | "platform";
export type PromptHookOnError = "continue" | "block";
export const CHANNEL_REPLY_ACTIONS = ["send_message", "send_file", "add_reaction"] as const;
export type ChannelReplyAction = typeof CHANNEL_REPLY_ACTIONS[number];
export const isChannelReplyAction = (value: unknown): value is ChannelReplyAction => CHANNEL_REPLY_ACTIONS.some((action) => action === value);
const HOOK_FIELDS = ["content", "model", "thinkingLevel", "accessMode", "env", "generationPolicy", "systemMessage", "replyActions"] as const;
export type PromptHookField = typeof HOOK_FIELDS[number];
export type PromptHookRunStatus = "passed" | "changed" | "asked" | "blocked" | "failed";

export type PromptHookRequest = {
  content: ContentBlock[];
  model: string | null;
  provider: string | null;
  thinkingLevel: string | null;
  accessMode?: "read_only" | "full_access";
  env?: Record<string, string>;
  generationPolicy?: GenerationPolicy;
  systemMessage?: ChatSystemMessage;
  replyActions?: ChannelReplyAction[];
};

/** What a hook can word its question by. */
type HookAudience = {
  /** The language the user reads Cohub in, or null when unknown. */
  locale: string | null;
  /** The environment the client sent with the prompt. */
  env: Record<string, string>;
};

export type PromptHookContext = HookAudience & {
  spaceId: string;
  sessionId: string;
  userId: string;
  source: string;
  harness: string;
  credential: "platform" | "user" | null;
  channel: ChannelMessageContext | null;
};

export type PromptHookAsk = AskQuestionSet & { title?: string };

export const HOOK_PREFERENCES_PATH = ".cohub/hook-preferences.json";
export const HOOK_STATE_MAX_BYTES = 16 * 1024;

export type HookSettings = {
  state: Record<string, unknown> | null;
  preferences: Record<string, unknown>;
  preferenceSources: Record<string, string>;
};

export type SessionHookSettings = {
  scope: PromptHookScope;
  path: string | null;
  revision: string | null;
  settings: HookSettings | null;
};

export type PromptHookInput = HookSettings & {
  event: typeof PROMPT_HOOK_EVENT;
  context: PromptHookContext;
  request: PromptHookRequest;
  submissionId: string;
  ask?: { id: string; answers: Record<string, AskAnswer>; answeredBy: string; data: unknown };
};

export type GenerationHookContext = HookAudience & {
  spaceId: string;
  sessionId: string | null;
  turnId: string | null;
  userId: string;
  source: string;
  /** False when nobody in Cohub can answer here, so asking blocks the generation. */
  canAsk: boolean;
};

/** What a Turn has cost so far, in USD. */
export type TurnSpend = {
  /** Its model calls, at list price. */
  modelUsd: number;
  /** Its finished generations, as charged. */
  generationUsd: number;
  /** Its unfinished generations at their quotes; null when one of them had none. */
  pendingUsd: number | null;
};

export type HookChangeInput = (Omit<PromptHookInput, "ask"> | Omit<GenerationHookInput, "ask">) & {
  ask: { id: string; answers: Record<string, AskAnswer>; data: unknown };
};

type HookGenerationBlock = Extract<GenerationContentBlock, { type: "text" }> | {
  type: Exclude<GenerationContentBlock["type"], "text">;
  source: { type: "url"; url: string } | { type: "base64"; mediaType: string; sha256: string };
  meta?: Record<string, unknown>;
};

export type GenerationHookInput = HookSettings & {
  event: typeof GENERATION_HOOK_EVENT;
  context: GenerationHookContext;
  request: { model: string; parameters: Record<string, unknown>; count: number; content: HookGenerationBlock[]; meta?: Record<string, unknown> };
  quoteUsd: number | null;
  /** Null when no agent Turn submitted the generation. */
  turn: TurnSpend | null;
  ask?: PromptHookInput["ask"];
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
  askId?: string;
};

const isRecord = (value: unknown): value is Record<string, unknown> =>
  Boolean(value) && typeof value === "object" && !Array.isArray(value);
const nullableText = (value: unknown) => (typeof value === "string" ? value : null);
const RUN_STATUSES = new Set<PromptHookRunStatus>(["passed", "changed", "asked", "blocked", "failed"]);
const FIELDS = new Set<PromptHookField>(HOOK_FIELDS);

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
    ...(typeof hooks.askId === "string" ? { askId: hooks.askId } : {}),
  };
}
