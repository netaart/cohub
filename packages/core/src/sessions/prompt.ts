import { BillingAccessBlockedError, type BillingAccessDecision, type BillingUsageGate } from "@cohub/billing";
import type { ContentBlock } from "@cohub/protocol/core";
import type { GenerationPolicy } from "@cohub/protocol/generation";
import { normalizeSessionTurnOrigin, readTurnInitiator, type SessionTurnIntent, type SessionTurnOrigin, type SessionTurnOriginKind, type SessionTurnReply } from "@cohub/protocol/model";
import { isRequestSourceClientId, normalizeRequestSource, type RequestSource } from "@cohub/protocol/provenance";
import { harnessAccessError, harnessLabel, harnessSchema, isApprovalMode, isLocalHarness, runtimeServiceTierIdSchema, supportsApprovalMode, type ApprovalMode, type HarnessKind, type RuntimeRegistration, type UsageCredential } from "@cohub/protocol/runtime";
import { findRuntimeModel, isModelThinkingLevel, isOutsideSource, MAX_SYSTEM_PROMPT_CHARS, isPromptCacheControl, parseChatSystemMessage, type ChannelMessageContext, type ChatSystemMessage, type PromptCacheControl, type PromptHookRequest, type PromptMode, type SystemPrompt, type TurnHooksMeta } from "@cohub/protocol";
import { hookAttributionId, normalizeUsageAttribution, type UsageAttribution } from "@cohub/protocol/model-usage";
import { normalizeContentBlocks } from "../content/normalize.js";
import { promptAuthAppId } from "./prompt-auth.js";
import type { TurnRequest } from "./continuation.js";
import type { PromptEnv } from "./prompt-env.js";
import type { PromptHooksOutcome, PromptHooksRunner } from "../hooks/prompt-service.js";
import { PROMPT_HOOKS_CHANGED_REASON, type PromptHookAsked } from "../hooks/prompt.js";
import type { Ask, AskAnswer, PromptHookRun } from "@cohub/protocol";

export const ASK_PROMPT_SOURCE = "ask";

export type PromptSource =
  | "web_app"
  | "public_api"
  | "scheduled_task"
  | "websocket"
  | string;

export type WebAppPromptContext = {
  kind: "web_app";
  requestId?: string | null;
};

export type WebsocketPromptContext = {
  kind: "websocket";
  requestId?: string | null;
  connectionId?: string | null;
  auth?: PromptAuthContext | null;
};

export type AppSessionPromptAuthContext = {
  type: "app_session";
  appId: string;
  spaceId: string;
  scopes: string[];
  appScopes: string[];
  viewerScopes: string[];
  exp: number;
  appViewerGrantId?: string | null;
};

export type DelegatedPromptAuthContext = {
  type: "delegated_prompt";
  source: "app_session" | string;
  actorUserId: string;
  appId?: string | null;
  spaceId: string;
  scopes: string[];
  appScopes: string[];
  viewerScopes: string[];
  delegatedAt: string;
  exp: number;
  appViewerGrantId?: string | null;
};

export type PromptAuthContext = AppSessionPromptAuthContext | DelegatedPromptAuthContext;

export type PublicApiPromptContext = {
  kind: "public_api";
  requestId?: string | null;
  auth?: PromptAuthContext | null;
};

export type ScheduledTaskPromptContext = {
  kind: "scheduled_task";
  taskRunId: string;
  cronJobId?: string | null;
  auth?: PromptAuthContext | null;
};

export type BackgroundBashTaskPromptContext = {
  kind: "background_bash_task";
  taskRunId: string;
  auth?: PromptAuthContext | null;
  origin?: {
    kind: "bash_tool_call";
    sessionId: string;
    turnId: string;
    toolCallId: string;
    requestId?: string | null;
  } | null;
};

export type SpaceHookPromptContext = {
  kind: "space_hook";
  taskRunId: string;
  hookPath: string;
  eventId: string;
  eventType: string;
  eventActorUserId?: string | null;
  /** Shared curated hook env (COHUB_HOOK_*), also used for tool injection. */
  env?: Record<string, string> | null;
};

export type ChannelPromptContext = {
  kind: "channel";
  provider: string;
  spaceChannelId: string;
  requestId?: string | null;
  externalConversationId?: string | null;
  externalMessageId: string;
  providerContext?: Record<string, unknown> | null;
  channel?: ChannelMessageContext | null;
};

export type SubmitSessionPromptContext =
  | WebAppPromptContext
  | WebsocketPromptContext
  | PublicApiPromptContext
  | ScheduledTaskPromptContext
  | BackgroundBashTaskPromptContext
  | SpaceHookPromptContext
  | ChannelPromptContext;

export type PromptTemplateUsageMeta = {
  name: string;
  description: string;
  argumentHint: string | null;
  category: string | null;
  scope: "platform" | "mod" | "user" | "project";
  rawInput: string;
  args: string[];
};

export type SkillUsageMeta = {
  name: string;
  description: string;
  scope: "platform" | "mod" | "user" | "project";
  sandboxFilePath: string;
  sandboxBaseDir: string;
  rawInput: string;
  argsText: string;
};

export type PromptAccessMode = "read_only" | "full_access";
export type PromptHarness = HarnessKind;

export type SubmitSessionPromptInput = {
  spaceId: string;
  sessionId: string;
  userId: string;
  clientMessageId: string;
  content: ContentBlock[];
  source: PromptSource;
  sourceClientId?: string | null;
  /** Verified OAuth `client_id` of the user token that submitted or scheduled this prompt; never read from client input. */
  oauthClientId?: string | null;
  requestSource?: RequestSource | null;
  /** Server-resolved provenance, including snapshots retained by scheduled tasks. */
  origin?: SessionTurnOrigin | null;
  reply?: SessionTurnReply | null;
  model?: string | null;
  provider?: string | null;
  /** Agent implementation for this turn; omit to continue the Session's, or `cohub` for its first Turn. */
  harness?: PromptHarness | null;
  /** Optional thinking level override for this turn. Omit to inherit session default. */
  thinkingLevel?: string | null;
  /** Optional context window for this session from this Turn on, capped at the platform value. */
  contextWindow?: number | null;
  /** Compact the session context before this Turn's first LLM round (cohub harness only). */
  compactFirst?: boolean | null;
  /** Local Harness approval mode for this Turn; omit to continue the Session's last one on this Harness. */
  approvalMode?: ApprovalMode | null;
  /** Local Harness service tier for this Turn; omit to continue the Session's last one with its model. */
  serviceTier?: string | null;
  generationPolicy?: GenerationPolicy | null;
  accessMode?: PromptAccessMode | null;
  mode?: PromptMode | null;
  systemPrompt?: SystemPrompt;
  systemMessage?: ChatSystemMessage | null;
  temperature?: number | null;
  maxTokens?: number | null;
  cacheControl?: PromptCacheControl | null;
  env?: PromptEnv | null;
  intent?: SessionTurnIntent | null;
  context?: SubmitSessionPromptContext | null;
  attribution?: UsageAttribution | null;
  askId?: string | null;
  resumeAsk?: PromptResumeAsk | null;
  handedBack?: boolean;
};

export type HeldPromptResume = {
  pendingState?: PromptHooksOutcome["pendingState"];
  path: string;
  completed: string[];
  revisions: Record<string, string>;
  request: PromptHookRequest;
  data: unknown;
  runs: PromptHookRun[];
  durationMs: number;
  taskRunId: string;
};

export type PromptResumeAsk = HeldPromptResume & {
  askId: string;
  answers: Record<string, AskAnswer>;
  answeredBy: string;
};

export type HoldPromptInput = {
  input: SubmitSessionPromptInput;
  asked: PromptHookAsked;
  resume: HeldPromptResume;
};

export type SubmitSessionPromptResult = {
  turnId: string;
  userMessageId: string;
  systemPromptTurnId?: string | null;
};

export type SubmitSessionPromptHooks = {
  beforeEnqueue?: (input: {
    turnId: string;
    userMessageId: string;
    content: ContentBlock[];
    meta: Record<string, unknown>;
  }) => Promise<void>;
};

export type SubmitSessionPromptOptions = {
  prevalidatedModel?: { provider: string; model: string; credential: UsageCredential };
};

export type ExpandedPromptTemplate = {
  renderedText: string;
  template: {
    name: string;
    description: string;
    argumentHint?: string | null;
    category?: string | null;
    scope: "platform" | "mod" | "user" | "project";
  };
  args: string[];
  rawInput: string;
};

import type { ExpandedSkillCommand } from "@cohub/infra/config-runtime/skills";

export type { ExpandedSkillCommand };

export type SessionPromptDependencies = {
  resolveOrigin?(source: RequestSource, kind: SessionTurnOriginKind): Promise<SessionTurnOrigin | null>;
  randomUUID(): string;
  expandPromptTemplate(input: {
    text: string;
    userId: string;
    spaceId: string;
    sessionId?: string | null;
  }): Promise<ExpandedPromptTemplate | null>;
  expandSkillCommand?(input: {
    text: string;
    userId: string;
    spaceId: string;
    harness?: PromptHarness | null;
  }): Promise<ExpandedSkillCommand | null>;
  sandboxRecovery?: {
    maybeRecoverForPrompt(input: {
      spaceId: string;
      sessionId: string;
      userId: string;
      source: PromptSource;
      context?: SubmitSessionPromptContext | null;
    }): void | Promise<void>;
  };
  createSessionTurn(input: {
    sessionId: string;
    userUuid: string;
    userContent: ContentBlock[];
    intent: SessionTurnIntent;
    meta: Record<string, unknown>;
    chat?: { systemPrompt?: SystemPrompt };
    handedBack?: boolean;
  }): Promise<{ id: string; spaceId: string; systemPromptTurnId?: string | null }>;
  enqueueSpacePrompt(input: {
    spaceId: string;
    sessionId: string;
    turnId: string;
    userMessageId: string;
    content: ContentBlock[];
    meta: Record<string, unknown>;
  }): Promise<void>;
  failSessionTurn(input: {
    sessionId: string;
    turnId: string;
    errorMessage: string;
  }): Promise<unknown>;
  validateLocalHarness?(input: SubmitSessionPromptInput): Promise<void>;
  resolvePromptModelCredential?(input: { userId: string; provider: string; model: string }): Promise<UsageCredential | null>;
  readSessionContinuation?(sessionId: string, harness: HarnessKind | null, mode: PromptMode): Promise<TurnRequest | null>;
  billingUsageGate?: BillingUsageGate;
  promptHooks?: PromptHooksRunner;
  holdPrompt?(input: HoldPromptInput): Promise<Ask>;
};

export class SubmitSessionPromptError extends Error {
  constructor(
    message: string,
    public readonly cause: unknown,
  ) {
    super(message);
    this.name = "SubmitSessionPromptError";
  }
}

export class HarnessUnavailableError extends Error {
  readonly code = "harness_unavailable";
  constructor(message = "Local Harness is unavailable") { super(message); this.name = "HarnessUnavailableError"; }
}

export class ModelUnavailableError extends Error {
  override name = "ModelUnavailableError";
  readonly code = "model_unavailable";

  constructor(public readonly provider: string, public readonly model: string, harness?: HarnessKind) {
    super(harness && isLocalHarness(harness)
      ? `${model} is not available on ${harnessLabel(harness)}`
      : `Requested model is not available: ${provider}/${model}`);
  }
}

export class InvalidPromptError extends Error {
  override name = "InvalidPromptError";
}

export class PromptBlockedError extends Error {
  override name = "PromptBlockedError";
  readonly code = "prompt_blocked";
  constructor(public readonly hookPath: string, public readonly reason: string, public readonly taskRunId: string | null) {
    super(`Blocked by ${hookPath}: ${reason}`);
  }

  toJSON() {
    return { code: this.code, message: this.message, hook: this.hookPath, reason: this.reason, taskRunId: this.taskRunId };
  }
}

export class PromptHeldError extends Error {
  override name = "PromptHeldError";
  readonly code = "prompt_held";
  constructor(public readonly ask: Ask) {
    super(`Waiting for an answer: ${ask.title ?? "confirm this message"}`);
  }
}

export const createLocalHarnessValidator = (readRegistration: (spaceId: string) => Promise<RuntimeRegistration | null>) =>
  async (prompt: SubmitSessionPromptInput) => {
    const harness = prompt.harness;
    if (!isLocalHarness(harness)) throw new HarnessUnavailableError();
    const registration = await readRegistration(prompt.spaceId);
    if (!registration) throw new HarnessUnavailableError(`${harnessLabel(harness)} needs Cohub Local, which is offline`);
    const { capabilities } = registration;
    if (!capabilities.harnesses.includes(harness)) throw new HarnessUnavailableError(`Cohub Local does not offer ${harnessLabel(harness)}`);
    // An unenforced choice must not run with the Harness's defaults instead.
    if (prompt.approvalMode && !supportsApprovalMode(capabilities, harness, prompt.approvalMode)) {
      throw new HarnessUnavailableError("The Local Runtime does not support this approval mode; update Cohub Local");
    }
    if (prompt.model && !findRuntimeModel(capabilities, { harness, model: prompt.model, provider: prompt.provider })) {
      throw new ModelUnavailableError(prompt.provider ?? harness, prompt.model, harness);
    }
  };

function validateChatPrompt(input: SubmitSessionPromptInput) {
  if (input.mode !== "chat") {
    if (input.systemPrompt !== undefined || input.systemMessage != null || input.temperature != null || input.maxTokens != null || input.cacheControl != null) {
      throw new InvalidPromptError("systemPrompt, systemMessage, temperature, maxTokens and cacheControl require chat mode");
    }
    return;
  }
  if (input.harness != null && input.harness !== "cohub") throw new InvalidPromptError("Chat mode runs on the cohub harness");
  if (input.temperature != null && !Number.isFinite(input.temperature)) throw new InvalidPromptError("temperature must be a finite number");
  if (input.maxTokens != null && !(Number.isSafeInteger(input.maxTokens) && input.maxTokens > 0)) throw new InvalidPromptError("maxTokens must be a positive integer");
  if (input.systemPrompt && !input.systemPrompt.text.trim()) throw new InvalidPromptError("systemPrompt is empty");
  if (input.systemPrompt && input.systemPrompt.text.length > MAX_SYSTEM_PROMPT_CHARS) {
    throw new InvalidPromptError(`System prompt exceeds ${MAX_SYSTEM_PROMPT_CHARS} characters (${input.systemPrompt.text.length})`);
  }
  const systemMessage = parseChatSystemMessage(input.systemMessage);
  if (typeof systemMessage === "string") throw new InvalidPromptError(systemMessage);
  if (input.cacheControl != null && !isPromptCacheControl(input.cacheControl)) {
    throw new InvalidPromptError("cacheControl must be { type: \"ephemeral\", ttl?: \"5m\" | \"1h\" }");
  }
}

function normalizeDirectShellCommandContent(content: ContentBlock[]): ContentBlock[] {
  if (content.length !== 1) return content;
  const first = content[0];
  if (first?.type !== "text") return content;
  const rawText = first.text.trimStart();
  if (!rawText.startsWith("!")) return content;
  const command = rawText.slice(1);
  if (!command.trim()) throw new Error("shell command is empty");
  return [{ type: "shell_command", command, rawText } satisfies ContentBlock];
}

export function resolvePromptAttribution(input: Pick<SubmitSessionPromptInput, "spaceId" | "context" | "attribution">): UsageAttribution | null {
  const { context } = input;
  if (context?.kind === "scheduled_task") return normalizeUsageAttribution({ kind: "schedule", id: context.cronJobId || context.taskRunId });
  if (context?.kind === "space_hook") return normalizeUsageAttribution({ kind: "hook", id: hookAttributionId(input.spaceId, context.hookPath) });
  if (context?.kind === "channel") return normalizeUsageAttribution({ kind: "channel", id: context.spaceChannelId });
  const explicit = normalizeUsageAttribution(input.attribution);
  if (explicit) return explicit;
  const auth = context && "auth" in context ? context.auth : null;
  return auth?.appId ? normalizeUsageAttribution({ kind: "app", id: auth.appId }) : null;
}

const hasDelegatedAuth = (context: SubmitSessionPromptContext | null | undefined) =>
  Boolean(context && "auth" in context && context.auth);

async function continueSessionPrompt(deps: SessionPromptDependencies, input: SubmitSessionPromptInput) {
  const modelOmitted = !input.model?.trim();
  const harness = input.harness ?? (hasDelegatedAuth(input.context) ? "cohub" : null);
  const needed = !harness || modelOmitted || (isLocalHarness(harness) && !input.approvalMode);
  const request = needed ? await deps.readSessionContinuation?.(input.sessionId, harness, input.mode === "chat" ? "chat" : "agent") ?? null : null;
  const continued = { ...input, harness: harness ?? request?.harness ?? "cohub" };
  if (!request) return continued;
  if (!isLocalHarness(continued.harness)) {
    return modelOmitted ? { ...continued, model: request.model, provider: request.provider } : continued;
  }
  const approvalMode = input.approvalMode
    ?? (input.accessMode === "read_only" && request.approvalMode !== "read_only" ? null : request.approvalMode);
  if (!modelOmitted) return { ...continued, approvalMode };
  return {
    ...continued,
    approvalMode,
    model: request.model,
    provider: request.provider,
    thinkingLevel: input.thinkingLevel ?? request.thinkingLevel,
    serviceTier: input.serviceTier ?? request.serviceTier,
  };
}

async function validateLocalPrompt(deps: SessionPromptDependencies, input: SubmitSessionPromptInput, requested: SubmitSessionPromptInput) {
  if (!deps.validateLocalHarness) throw new Error("Local Harness execution is unavailable on this prompt entry point");
  try {
    await deps.validateLocalHarness(input);
    return input;
  } catch (error) {
    if (!(error instanceof ModelUnavailableError) || requested.model?.trim()) throw error;
    const fallback = { ...input, model: null, provider: null, thinkingLevel: requested.thinkingLevel ?? null, serviceTier: requested.serviceTier ?? null };
    await deps.validateLocalHarness(fallback);
    return fallback;
  }
}

function buildTurnHooksMeta(outcome: PromptHooksOutcome, requested: PromptHookRequest): TurnHooksMeta {
  const changed = new Set(outcome.runs.flatMap((run) => run.changed ?? []));
  const original = changed.has("content")
    ? requested.content.filter((block) => block.type !== "image" || block.source.type === "url")
    : null;
  return {
    runs: outcome.runs,
    durationMs: outcome.durationMs,
    taskRunId: outcome.taskRunId,
    ...(original?.length ? { original } : {}),
    ...(changed.has("model") || changed.has("thinkingLevel")
      ? { requested: { model: requested.model, provider: requested.provider, thinkingLevel: requested.thinkingLevel } }
      : {}),
  };
}

function normalizePromptModelProvider(input: Pick<SubmitSessionPromptInput, "model" | "provider" | "harness">): {
  model: string | null;
  provider: string | null;
} {
  const model = input.model?.trim() || null;
  const provider = input.provider?.trim() || null;
  return {
    model,
    provider: provider ?? (model && !isLocalHarness(input.harness) ? "cohub" : null),
  };
}

/**
 * Expand one-shot composer shortcuts in the leading text block.
 *
 * Prompt templates are pure platform text and expand everywhere. Skills are
 * sandbox-anchored, so `expandSkillCommand` receives the executing Harness and
 * serves only reachable scopes. Direct `!` shell commands run through the
 * Cohub sandbox only: Local Harnesses (Pi/Codex) keep their native shell and
 * receive them verbatim (`sandboxSemantics: false`).
 */
export const expandPromptContent = async (
  deps: Pick<SessionPromptDependencies, "expandPromptTemplate" | "expandSkillCommand">,
  input: {
    content: ContentBlock[];
    userId: string;
    spaceId: string;
    sessionId?: string | null;
    harness?: PromptHarness | null;
    sandboxSemantics?: boolean;
  },
) => {
  let content = input.content;
  let promptTemplate: PromptTemplateUsageMeta | null = null;
  let skillUsage: SkillUsageMeta | null = null;

  const [first, ...rest] = content;
  if (first?.type === "text" && typeof first.text === "string") {
    const rawText = first.text.trim();
    let renderedText: string | null = null;
    if (rawText.startsWith("/skill:")) {
      const expanded = await deps.expandSkillCommand?.({
        text: rawText,
        userId: input.userId,
        spaceId: input.spaceId,
        harness: input.harness,
      });
      if (expanded) {
        renderedText = expanded.renderedText;
        skillUsage = {
          name: expanded.skill.name,
          description: expanded.skill.description,
          scope: expanded.skill.scope,
          sandboxFilePath: expanded.skill.sandboxFilePath,
          sandboxBaseDir: expanded.skill.sandboxBaseDir,
          rawInput: expanded.rawInput,
          argsText: expanded.argsText,
        };
      }
    } else if (rawText.startsWith("/")) {
      const expanded = await deps.expandPromptTemplate({
        text: rawText,
        userId: input.userId,
        spaceId: input.spaceId,
        sessionId: input.sessionId,
      });
      if (expanded) {
        renderedText = expanded.renderedText;
        promptTemplate = {
          name: expanded.template.name,
          description: expanded.template.description,
          argumentHint: expanded.template.argumentHint ?? null,
          category: expanded.template.category ?? null,
          scope: expanded.template.scope,
          rawInput: expanded.rawInput,
          args: expanded.args,
        };
      }
    }
    if (renderedText !== null) content = [{ ...first, text: renderedText }, ...rest];
  }

  if (input.sandboxSemantics !== false) {
    content = normalizeDirectShellCommandContent(content);
  }

  return { content, promptTemplate, skillUsage };
};

export const submitSessionPrompt = async (
  deps: SessionPromptDependencies,
  requested: SubmitSessionPromptInput,
  hooks: SubmitSessionPromptHooks = {},
  options: SubmitSessionPromptOptions = {},
): Promise<SubmitSessionPromptResult> => {
  const userId = requested.userId.trim();
  if (!userId) throw new Error("userId is required");
  const clientMessageId = requested.clientMessageId.trim();
  if (!clientMessageId) throw new Error("clientMessageId is required");
  if (!Array.isArray(requested.content) || requested.content.length === 0) throw new Error("content is required");
  if (requested.harness != null && !harnessSchema.safeParse(requested.harness).success) throw new InvalidPromptError("Invalid Harness");
  validateChatPrompt(requested);
  const chat = requested.mode === "chat";

  let input: SubmitSessionPromptInput = await continueSessionPrompt(deps, chat ? { ...requested, harness: "cohub", accessMode: "read_only" } : requested);
  const localHarness = isLocalHarness(input.harness);
  if (input.approvalMode != null && !isApprovalMode(input.approvalMode)) throw new InvalidPromptError("approvalMode must be one of: inherit, auto, full_access, read_only");
  if (input.serviceTier != null && !runtimeServiceTierIdSchema.safeParse(input.serviceTier).success) throw new InvalidPromptError("serviceTier must be a non-empty string of at most 100 characters");
  if (!localHarness && (input.approvalMode != null || input.serviceTier != null)) throw new InvalidPromptError("approvalMode and serviceTier require a local Harness");
  if (localHarness && input.compactFirst) throw new InvalidPromptError("compactFirst is only supported by the cohub harness");
  if (localHarness && input.contextWindow != null) throw new InvalidPromptError("contextWindow is only supported by the cohub harness");
  if (input.accessMode === "read_only" && input.approvalMode != null && input.approvalMode !== "read_only") throw new InvalidPromptError("approvalMode conflicts with read-only access");
  if (localHarness) {
    if (hasDelegatedAuth(input.context)) throw new InvalidPromptError("App prompts run only on the cohub harness");
    const accessError = harnessAccessError(input.harness, input.accessMode);
    if (accessError) throw new InvalidPromptError(accessError);
    if (input.env && Object.keys(input.env).length) throw new InvalidPromptError("Local Harness uses its native environment; per-turn environment overrides are unavailable");
    input = await validateLocalPrompt(deps, input, requested);
  }
  let modelProvider = normalizePromptModelProvider(input);
  const modelContinued = !requested.model?.trim() && Boolean(modelProvider.model);
  const prevalidated = modelProvider.model &&
    modelProvider.provider &&
    options.prevalidatedModel?.model === modelProvider.model &&
    options.prevalidatedModel.provider === modelProvider.provider
    ? options.prevalidatedModel
    : null;
  let modelCredential = prevalidated?.credential ?? null;
  if (modelProvider.model && modelProvider.provider && !prevalidated && !localHarness && !modelContinued && deps.resolvePromptModelCredential) {
    modelCredential = await deps.resolvePromptModelCredential({ userId, provider: modelProvider.provider, model: modelProvider.model });
    if (!modelCredential) throw new ModelUnavailableError(modelProvider.provider, modelProvider.model);
  }

  if (deps.sandboxRecovery && !chat) {
    void Promise.resolve(deps.sandboxRecovery.maybeRecoverForPrompt({
      spaceId: input.spaceId,
      sessionId: input.sessionId,
      userId,
      source: input.source,
      context: input.context ?? null,
    })).catch((error: unknown) => {
      console.warn(`[SandboxResume] failed to resume sandbox for prompt spaceId=${input.spaceId}:`, error);
    });
  }

  const channel = input.context?.kind === "channel" ? input.context.channel ?? null : null;
  const outside = input.context?.kind === "channel" || isOutsideSource(input.source);
  const { content: expandedContent, promptTemplate, skillUsage } = await expandPromptContent(deps, {
    content: input.content,
    userId,
    spaceId: input.spaceId,
    sessionId: input.sessionId,
    harness: input.harness ?? null,
    // Direct `!` shell commands run through the Cohub sandbox only; Local
    // Harnesses keep their native shell and receive them verbatim.
    sandboxSemantics: !localHarness && !chat && !outside,
  });
  let content = normalizeContentBlocks(expandedContent);
  if (outside && content.some((block) => block.type === "shell_command")) {
    throw new InvalidPromptError("Channel prompts cannot contain shell commands");
  }
  const accessMode = input.accessMode ?? "full_access";
  const sourceClientId = typeof input.sourceClientId === "string"
    && isRequestSourceClientId(input.sourceClientId.trim())
    ? input.sourceClientId.trim()
    : null;

  const isDirectShellCommand = content.length === 1 && content[0]?.type === "shell_command";
  if (accessMode === "read_only" && isDirectShellCommand) {
    throw new InvalidPromptError("shell_command is not allowed in read_only accessMode");
  }
  if (modelContinued && !localHarness) {
    const { model, provider } = modelProvider;
    modelCredential = !isDirectShellCommand && model && provider
      ? await deps.resolvePromptModelCredential?.({ userId, provider, model }) ?? null
      : null;
    if (!modelCredential) modelProvider = { model: null, provider: null };
  }

  let hooksMeta: TurnHooksMeta | null = null;
  const resumeAsk = requested.resumeAsk ?? null;
  const originalRequest: PromptHookRequest = {
    content,
    model: modelProvider.model,
    provider: modelProvider.provider,
    thinkingLevel: input.thinkingLevel?.trim() || null,
    ...(channel && !localHarness && !chat ? { accessMode, generationPolicy: input.generationPolicy ?? undefined } : {}),
  };
  const ran = isDirectShellCommand ? null : await deps.promptHooks?.run({
    context: {
      spaceId: input.spaceId,
      sessionId: input.sessionId,
      userId,
      source: input.source,
      harness: input.harness ?? "cohub",
      credential: modelCredential,
      channel,
      env: input.env ?? {},
    },
    request: resumeAsk?.request ?? originalRequest,
    submissionId: clientMessageId,
    canAsk: Boolean(deps.holdPrompt) && !hasDelegatedAuth(input.context) && !input.handedBack,
    pendingState: resumeAsk?.pendingState,
    resume: resumeAsk ? {
      path: resumeAsk.path,
      completed: resumeAsk.completed,
      revisions: resumeAsk.revisions,
      ask: { id: resumeAsk.askId, answers: resumeAsk.answers, answeredBy: resumeAsk.answeredBy, data: resumeAsk.data },
    } : null,
  }) ?? null;
  // The hook that asked is gone: its answer vouches for nothing now.
  if (resumeAsk && !ran) throw new PromptBlockedError(resumeAsk.path, PROMPT_HOOKS_CHANGED_REASON, resumeAsk.taskRunId);
  const hooked: PromptHooksOutcome | null = resumeAsk && ran
    ? { ...ran, runs: [...resumeAsk.runs, ...ran.runs], durationMs: resumeAsk.durationMs + ran.durationMs }
    : ran?.commitState && !ran.runs.length ? null : ran;
  if (hooked?.asked) {
    const asked = hooked.asked;
    if (!deps.holdPrompt) throw new PromptBlockedError(asked.path, asked.ask.title ?? "Needs a confirmation", hooked.taskRunId);
    const ask = await deps.holdPrompt({
      input: { ...requested, resumeAsk: null },
      asked,
      resume: {
        pendingState: hooked.pendingState,
        path: asked.path,
        completed: asked.completed,
        revisions: asked.revisions,
        request: asked.request,
        data: asked.data,
        runs: hooked.runs,
        durationMs: hooked.durationMs,
        taskRunId: hooked.taskRunId,
      },
    });
    throw new PromptHeldError(ask);
  }
  if (hooked) {
    if (hooked.blocked) throw new PromptBlockedError(hooked.blocked.path, hooked.blocked.reason, hooked.taskRunId);
    hooksMeta = buildTurnHooksMeta(hooked, originalRequest);
    if (resumeAsk) hooksMeta.askId = resumeAsk.askId;
    content = hooked.request.content;
    input = { ...input, thinkingLevel: hooked.request.thinkingLevel };
    if (originalRequest.accessMode) {
      const { env, generationPolicy, systemMessage } = hooked.request;
      input = {
        ...input,
        ...(env ? { env: { ...input.env, ...env } } : {}),
        generationPolicy: generationPolicy ?? input.generationPolicy,
        systemMessage,
      };
    }
    if (hooksMeta.requested && (hooked.request.model !== originalRequest.model || hooked.request.provider !== originalRequest.provider)) {
      const previousCredential = modelCredential;
      input = { ...input, model: hooked.request.model, provider: hooked.request.provider };
      if (localHarness) {
        await deps.validateLocalHarness?.(input).catch((error: unknown) => {
          throw new InvalidPromptError(`A prompt hook selected an unavailable model: ${error instanceof Error ? error.message : String(error)}`);
        });
      }
      modelProvider = normalizePromptModelProvider(input);
      const { model, provider } = modelProvider;
      modelCredential = !localHarness && model && provider
        ? await deps.resolvePromptModelCredential?.({ userId, provider, model }) ?? null
        : null;
      if (!localHarness && model && !modelCredential) throw new InvalidPromptError(`A prompt hook selected an unavailable model: ${provider}/${model}`);
      if (previousCredential === "user" && modelCredential !== "user") {
        throw new InvalidPromptError("A prompt hook cannot move a prompt from your own provider key to platform credits");
      }
    }
  }

  const inputIntent = isDirectShellCommand ? "shell_command" : "prompt";
  const turnIntent: SessionTurnIntent = isDirectShellCommand ? "steer" : (input.intent ?? "followup");
  const userMessageId = deps.randomUUID();
  const requestedThinkingLevel = typeof input.thinkingLevel === "string" && isModelThinkingLevel(input.thinkingLevel.trim()) ? input.thinkingLevel.trim() : undefined;
  const requestedContextWindow = typeof input.contextWindow === "number" && Number.isSafeInteger(input.contextWindow) && input.contextWindow > 0 ? input.contextWindow : undefined;
  const billingDecision: BillingAccessDecision | null = isDirectShellCommand || localHarness || modelCredential === "user"
    ? null
    : (await deps.billingUsageGate?.evaluate({
      userId,
      usageKind: "llm.turn",
      source: input.context?.kind === "scheduled_task" ? "scheduled_prompt" : "session_prompt",
      model: modelProvider.model,
      provider: modelProvider.provider,
      spaceId: input.spaceId,
      sessionId: input.sessionId,
      appId: promptAuthAppId(input.context && "auth" in input.context ? input.context.auth : null, input.spaceId),
    })) ?? null;
  if (billingDecision?.status === "blocked") {
    throw new BillingAccessBlockedError(billingDecision);
  }
  const requestSource = normalizeRequestSource(input.requestSource ?? (
    input.context?.kind === "background_bash_task" && input.context.origin
      ? { ...input.context.origin, spaceId: input.spaceId }
      : null
  ));
  const originKind: SessionTurnOriginKind = input.context?.kind === "scheduled_task" ? "scheduled_prompt"
    : input.context?.kind === "background_bash_task" ? "background_task"
    : input.context?.kind === "space_hook" ? "hook" : "prompt";
  const origin = input.origin !== undefined
    ? normalizeSessionTurnOrigin(input.origin)
    : requestSource?.turnId ? await deps.resolveOrigin?.(requestSource, originKind) ?? null : null;
  const attribution = resolvePromptAttribution(input);
  const oauthClientId = typeof input.oauthClientId === "string" && input.oauthClientId.trim()
    ? input.oauthClientId.trim()
    : null;
  const baseMeta = {
    source: input.source,
    initiator: readTurnInitiator({ source: input.source, context: input.context, origin, requestSource }),
    ...(requestSource ? { requestSource } : {}),
    ...(origin ? { origin } : {}),
    ...(origin && input.reply ? { reply: input.reply } : {}),
    ...(sourceClientId ? { sourceClientId } : {}),
    ...(oauthClientId ? { oauthClientId } : {}),
    userId,
    clientMessageId,
    userMessageId,
    ...(requested.askId ? { askId: requested.askId } : {}),
    intent: inputIntent,
    dispatchIntent: turnIntent,
    llm: isDirectShellCommand ? false : undefined,
    model: modelProvider.model,
    provider: modelProvider.provider,
    harness: input.harness ?? "cohub",
    requestedThinkingLevel,
    ...(requestedContextWindow ? { requestedContextWindow } : {}),
    ...(input.compactFirst && !isDirectShellCommand ? { compactFirst: true } : {}),
    ...(input.approvalMode ? { approvalMode: input.approvalMode } : {}),
    ...(input.serviceTier ? { requestedServiceTier: input.serviceTier } : {}),
    promptTemplate,
    skillUsage,
    generationPolicy: chat ? null : input.generationPolicy ?? null,
    accessMode: hooked?.request.accessMode === "read_only" ? "read_only" : accessMode,
    ...(channel?.connector === "discord_bot" && hooked?.request.replyActions?.length && hooked.request.accessMode === "full_access"
      ? { replyActions: hooked.request.replyActions } : {}),
    ...(input.systemMessage ? { systemMessage: input.systemMessage } : {}),
    ...(chat ? {
      mode: "chat",
      ...(input.temperature != null ? { temperature: input.temperature } : {}),
      ...(input.maxTokens != null ? { maxTokens: input.maxTokens } : {}),
      ...(input.cacheControl ? { cacheControl: input.cacheControl } : {}),
    } : {}),
    env: input.env ?? null,
    billing: billingDecision?.status === "allowed_with_debt" ? billingDecision : null,
    context: input.context ?? null,
    ...(attribution ? { attribution } : {}),
    ...(hooksMeta ? { hooks: hooksMeta } : {}),
  };

  const turn = await deps.createSessionTurn({
    sessionId: input.sessionId,
    userUuid: userId,
    userContent: content,
    intent: turnIntent,
    meta: baseMeta,
    ...(chat ? { chat: input.systemPrompt ? { systemPrompt: input.systemPrompt } : {} } : {}),
    ...(input.handedBack ? { handedBack: true } : {}),
  }).catch((error: unknown) => {
    throw new SubmitSessionPromptError("failed to create session turn", error);
  });

  const turnId = turn.id;
  const turnSpaceId = turn.spaceId;
  const meta = {
    ...baseMeta,
    turnId,
  };

  try {
    await hooks.beforeEnqueue?.({ turnId, userMessageId, content, meta });
    await deps.enqueueSpacePrompt({
      spaceId: turnSpaceId,
      sessionId: input.sessionId,
      turnId,
      userMessageId,
      content,
      meta,
    });
  } catch (error) {
    await deps.failSessionTurn({
      sessionId: input.sessionId,
      turnId,
      errorMessage: error instanceof Error ? error.message : String(error),
    }).catch(() => undefined);

    throw error;
  }

  await ran?.commitState?.();
  return { turnId, userMessageId, ...(chat ? { systemPromptTurnId: turn.systemPromptTurnId ?? null } : {}) };
};
