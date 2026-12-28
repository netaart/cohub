import { createHash } from "node:crypto";
import {
  askQuestionSetSchema,
  ASK_MAX_TITLE_CHARS,
  PROMPT_HOOK_BLOCK_EXIT_CODE,
  PROMPT_HOOK_DATA_MAX_BYTES,
  PROMPT_HOOK_EVENT,
  isChannelReplyAction,
  isModelThinkingLevel,
  parseChatSystemMessage,
  type PromptHookAsk,
  type PromptHookContext,
  type PromptHookField,
  type PromptHookInput,
  type PromptHookRequest,
  type PromptHookRun,
  type PromptHookScope,
} from "@cohub/protocol";
import type { ContentBlock } from "@cohub/protocol/core";
import { normalizeGenerationPolicy } from "@cohub/protocol/generation";
import { parsePromptEnv } from "../sessions/prompt-env.js";
import { normalizeContentBlocksStrict } from "../content/normalize.js";
import { encodeHookInput, type HookMemory } from "./memory.js";
import type { SpaceHookDefinition } from "./types.js";

export const PROMPT_HOOK_INPUT_MAX_BYTES = 1024 * 1024;
export const PROMPT_HOOK_OUTPUT_MAX_BYTES = 1024 * 1024;
const REASON_MAX_CHARS = 500;
const MEDIA_TOKEN_PREFIX = "cohub-media:";
const HOOK_CONTENT_TYPES = new Set<ContentBlock["type"]>(["text", "image"]);

export type PromptHookRef = { scope: PromptHookScope; definition: SpaceHookDefinition };

export type PromptHookExecution = {
  exitCode: number | null;
  stdout: string;
  stderr: string;
  error?: string;
};

export type PromptHookExecutor = (hook: PromptHookRef, input: string) => Promise<PromptHookExecution>;

export type PromptHookAudit = PromptHookRun & {
  exitCode: number | null;
  stdout: string;
  stderr: string;
};

export type HookChangeSnapshot = { revision: string; input: string };

export type PromptHookAsked = {
  change?: HookChangeSnapshot;
  path: string;
  scope: PromptHookScope;
  ask: PromptHookAsk;
  data: unknown;
  request: PromptHookRequest;
  completed: string[];
  revisions: Record<string, string>;
};

export type PromptHookResume = {
  path: string;
  completed: string[];
  revisions: Record<string, string>;
  ask: NonNullable<PromptHookInput["ask"]>;
};

export const PROMPT_HOOKS_CHANGED_REASON = "Prompt hooks changed while this message waited for an answer; send it again";

export const promptHookRevision = (definition: SpaceHookDefinition) =>
  createHash("sha256").update(JSON.stringify(definition)).digest("hex").slice(0, 16);

export type PromptHookChainResult = {
  request: PromptHookRequest;
  runs: PromptHookRun[];
  audit: PromptHookAudit[];
  durationMs: number;
  blocked: { path: string; reason: string } | null;
  asked: PromptHookAsked | null;
};

export function promptHookMatches(definition: SpaceHookDefinition, input: { sessionId: string | null; source: string }, event: string = PROMPT_HOOK_EVENT) {
  if (definition.event !== event || definition.action !== "run") return false;
  if (input.sessionId && definition.ignoreSessionIds?.includes(input.sessionId)) return false;
  if (definition.sessionIds?.length && (!input.sessionId || !definition.sessionIds.includes(input.sessionId))) return false;
  return !definition.sources?.length || definition.sources.includes(input.source);
}

export const clipHookReason = (value: string) => {
  const text = value.trim();
  return text.length > REASON_MAX_CHARS ? `…${text.slice(-REASON_MAX_CHARS)}` : text;
};

const isRecord = (value: unknown): value is Record<string, unknown> =>
  Boolean(value) && typeof value === "object" && !Array.isArray(value);

function elideMedia(content: ContentBlock[]) {
  const media: string[] = [];
  const elided = content.map((block) => {
    if (block.type !== "image" || block.source.type !== "base64") return block;
    media.push(block.source.data);
    return { ...block, source: { ...block.source, data: `${MEDIA_TOKEN_PREFIX}${media.length - 1}` } };
  });
  const restore = (blocks: ContentBlock[]) => blocks.map((block) => {
    if (block.type !== "image" || block.source.type !== "base64" || !block.source.data.startsWith(MEDIA_TOKEN_PREFIX)) return block;
    const data = media[Number(block.source.data.slice(MEDIA_TOKEN_PREFIX.length))];
    if (data === undefined) throw new Error(`unknown media token ${block.source.data}`);
    return { ...block, source: { ...block.source, data } };
  });
  return { elided, restore };
}

const nullableString = (value: unknown, field: string) => {
  if (value === null || value === undefined) return null;
  if (typeof value !== "string") throw new Error(`${field} must be a string or null`);
  return value.trim() || null;
};

export class HookAskRejected extends Error {}

export function readHookAsk(parsed: Record<string, unknown>): { ask: PromptHookAsk; data: unknown } | null {
  if (parsed.ask === undefined) return null;
  if (!isRecord(parsed.ask)) throw new HookAskRejected("ask must be an object");
  const { title, ...questionSet } = parsed.ask;
  if (title !== undefined && (typeof title !== "string" || !title.trim() || title.length > ASK_MAX_TITLE_CHARS)) {
    throw new HookAskRejected(`ask.title must be 1-${ASK_MAX_TITLE_CHARS} characters`);
  }
  const checked = askQuestionSetSchema.safeParse(questionSet);
  if (!checked.success) throw new HookAskRejected(`invalid ask: ${checked.error.issues[0]?.message ?? "invalid"}`);
  const data = parsed.data ?? null;
  if (Buffer.byteLength(JSON.stringify(data)) > PROMPT_HOOK_DATA_MAX_BYTES) throw new HookAskRejected(`data exceeds ${PROMPT_HOOK_DATA_MAX_BYTES} bytes`);
  return { ask: { ...checked.data, ...(typeof title === "string" ? { title: title.trim() } : {}) } as PromptHookAsk, data };
}

export function parseHookOutput(stdout: string) {
  let parsed: unknown;
  try {
    parsed = JSON.parse(stdout);
  } catch {
    throw new Error("output is not valid JSON");
  }
  if (!isRecord(parsed)) throw new Error("output must be a JSON object");
  return parsed;
}

function readHookRequest(parsed: Record<string, unknown>, current: PromptHookRequest, restore: (blocks: ContentBlock[]) => ContentBlock[]): PromptHookRequest {
  if (parsed.request === undefined) return current;
  if (!isRecord(parsed.request)) throw new Error("request must be an object");
  const request = parsed.request;
  const next = { ...current };
  if ("content" in request) {
    if (!Array.isArray(request.content) || request.content.length === 0) throw new Error("request.content must be a non-empty array");
    const content = restore(normalizeContentBlocksStrict(request.content as Record<string, unknown>[]));
    const unsupported = content.find((block) => !HOOK_CONTENT_TYPES.has(block.type));
    if (unsupported) throw new Error(`request.content does not support ${unsupported.type} blocks`);
    next.content = content;
  }
  if ("model" in request) next.model = nullableString(request.model, "request.model");
  if ("provider" in request) next.provider = nullableString(request.provider, "request.provider");
  if ("thinkingLevel" in request) {
    const level = nullableString(request.thinkingLevel, "request.thinkingLevel");
    if (level !== null && !isModelThinkingLevel(level)) throw new Error(`request.thinkingLevel ${level} is not a thinking level`);
    next.thinkingLevel = level;
  }
  if (next.provider && !next.model) throw new Error("request.provider requires request.model");
  if (!["accessMode", "env", "generationPolicy", "systemMessage", "replyActions"].some((key) => key in request)) return next;
  if (!current.accessMode) {
    throw new Error("Turn settings require a channel message on the Cohub harness");
  }
  if ("accessMode" in request && request.accessMode !== current.accessMode) {
    if (request.accessMode !== "read_only") throw new Error("request.accessMode can only narrow access to read_only");
    next.accessMode = "read_only";
  }
  if ("env" in request) {
    if (!isRecord(request.env) || Object.entries(request.env).some(([key, value]) => !/^APP_[A-Za-z0-9_]+$/.test(key) || typeof value !== "string" || value.includes("\0"))) {
      throw new Error("request.env requires APP_ names and string values");
    }
    next.env = parsePromptEnv({ ...current.env, ...request.env }) ?? {};
  }
  if ("generationPolicy" in request) {
    const policy = normalizeGenerationPolicy(request.generationPolicy);
    if (policy?.mode !== "limited") throw new Error("request.generationPolicy requires a limited policy");
    if (current.generationPolicy?.mode === "limited" && JSON.stringify(current.generationPolicy) !== JSON.stringify(policy)) {
      throw new Error("Cannot replace a limited generation policy");
    }
    next.generationPolicy = policy;
  }
  if ("replyActions" in request) {
    if (!Array.isArray(request.replyActions) || !request.replyActions.every(isChannelReplyAction)) throw new Error("Invalid request.replyActions");
    const allowed = current.replyActions;
    if (allowed && request.replyActions.some((action) => !allowed.includes(action))) throw new Error("Cannot widen reply actions");
    next.replyActions = [...new Set(request.replyActions)];
  }
  if ("systemMessage" in request) {
    const message = parseChatSystemMessage(request.systemMessage);
    if (typeof message === "string") throw new Error(message);
    next.systemMessage = message;
  }
  return next;
}

function changedFields(before: PromptHookRequest, after: PromptHookRequest): PromptHookField[] {
  const changed: PromptHookField[] = [];
  if (before.content !== after.content && JSON.stringify(before.content) !== JSON.stringify(after.content)) changed.push("content");
  if (before.model !== after.model || before.provider !== after.provider) changed.push("model");
  if (before.thinkingLevel !== after.thinkingLevel) changed.push("thinkingLevel");
  if (before.accessMode !== after.accessMode) changed.push("accessMode");
  for (const field of ["env", "generationPolicy", "systemMessage", "replyActions"] as const) {
    if (before[field] !== after[field] && JSON.stringify(before[field]) !== JSON.stringify(after[field])) changed.push(field);
  }
  return changed;
}

function failureReason(execution: PromptHookExecution, withOutput: boolean) {
  if (execution.error) return execution.error;
  const stderr = withOutput ? clipHookReason(execution.stderr) : "";
  return `exit ${execution.exitCode ?? "unknown"}${stderr ? `: ${stderr}` : ""}`;
}

export async function runPromptHookChain(input: {
  hooks: PromptHookRef[];
  context: PromptHookContext;
  request: PromptHookRequest;
  memory?: HookMemory;
  execute: PromptHookExecutor;
  submissionId: string;
  canAsk: boolean;
  resume?: PromptHookResume | null;
  now?: () => number;
}): Promise<PromptHookChainResult> {
  const now = input.now ?? Date.now;
  const startedAt = now();
  const runs: PromptHookRun[] = [];
  const audit: PromptHookAudit[] = [];
  let request = input.request;
  let blocked: PromptHookChainResult["blocked"] = null;
  let asked: PromptHookAsked | null = null;
  const revisions = new Map(input.hooks.map((hook) => [hook.definition.path, promptHookRevision(hook.definition)]));
  const resume = input.resume ?? null;
  if (resume && (!revisions.has(resume.path) || Object.entries(resume.revisions).some(([path, revision]) => revisions.get(path) !== revision))) {
    return { request, runs, audit, durationMs: 0, blocked: { path: resume.path, reason: PROMPT_HOOKS_CHANGED_REASON }, asked: null };
  }
  const skipped = new Set(resume?.completed ?? []);
  const completed = [...skipped];

  for (const hook of input.hooks) {
    const { path, onError } = hook.definition;
    if (skipped.has(path)) continue;
    const answered = resume?.path === path ? resume.ask : undefined;
    const hookStartedAt = now();
    const media = elideMedia(request.content);
    const payload = encodeHookInput({
      event: PROMPT_HOOK_EVENT,
      context: input.context,
      request: { ...request, content: media.elided },
      submissionId: input.submissionId,
      ...(answered ? { ask: answered } : {}),
    }, input.memory?.read(hook), PROMPT_HOOK_INPUT_MAX_BYTES);

    let execution: PromptHookExecution;
    if (payload === null) {
      execution = { exitCode: null, stdout: "", stderr: "", error: `hook input exceeds ${PROMPT_HOOK_INPUT_MAX_BYTES} bytes` };
    } else {
      execution = await input.execute(hook, payload).catch((error: unknown) => ({
        exitCode: null, stdout: "", stderr: "", error: error instanceof Error ? error.message : String(error),
      }));
    }

    let run: PromptHookRun;
    const base = { path, scope: hook.scope };
    const withOutput = hook.scope === "space";
    if (execution.exitCode === PROMPT_HOOK_BLOCK_EXIT_CODE) {
      run = { ...base, status: "blocked", durationMs: 0, error: clipHookReason(execution.stderr) || "Blocked by prompt hook" };
    } else if (!execution.error && execution.exitCode === 0) {
      try {
        const parsed = execution.stdout.trim() ? parseHookOutput(execution.stdout) : {};
        const ask = readHookAsk(parsed);
        if (ask) {
          if (answered) throw new HookAskRejected("asked again after an answer");
          if (!input.canAsk) throw new HookAskRejected(ask.ask.title ?? "Needs a confirmation nobody can give here");
          const asking = [...completed, path];
          asked = {
            ...(hook.definition.onChange && payload ? { change: { revision: promptHookRevision(hook.definition), input: payload } } : {}),
            path, scope: hook.scope, ask: ask.ask, data: ask.data, request, completed: [...completed],
            revisions: Object.fromEntries(asking.map((hookPath) => [hookPath, revisions.get(hookPath) ?? ""])),
          };
          run = { ...base, status: "asked", durationMs: 0 };
        } else {
          const next = readHookRequest(parsed, request, media.restore);
          if (next.replyActions && input.context.channel?.connector !== "discord_bot") throw new Error("request.replyActions requires a Discord channel");
          const changed = changedFields(request, next);
          input.memory?.stage(hook, parsed);
          request = next;
          run = { ...base, status: changed.length ? "changed" : "passed", durationMs: 0, ...(changed.length ? { changed } : {}) };
        }
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        run = error instanceof HookAskRejected
          ? { ...base, status: "blocked", durationMs: 0, error: clipHookReason(message) }
          : { ...base, status: "failed", durationMs: 0, error: clipHookReason(`invalid output${withOutput ? `: ${message}` : ""}`) };
      }
    } else {
      run = { ...base, status: "failed", durationMs: 0, error: clipHookReason(failureReason(execution, withOutput)) };
    }
    run.durationMs = Math.max(0, now() - hookStartedAt);
    runs.push(run);
    audit.push({ ...run, exitCode: execution.exitCode, stdout: hook.definition.stateVersion || (run.status !== "passed" && run.status !== "changed") ? "" : execution.stdout, stderr: execution.stderr });

    // A hook that asked decides on its answer; failing then must not let the prompt through.
    if (run.status === "blocked" || (run.status === "failed" && (onError === "block" || answered))) {
      blocked = { path, reason: run.error ?? "Blocked by prompt hook" };
      break;
    }
    if (asked) break;
    completed.push(path);
  }

  return { request, runs, audit, durationMs: Math.max(0, now() - startedAt), blocked, asked };
}
