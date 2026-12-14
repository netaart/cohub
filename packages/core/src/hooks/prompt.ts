import {
  PROMPT_HOOK_BLOCK_EXIT_CODE,
  PROMPT_HOOK_EVENT,
  isChannelReplyAction,
  isModelThinkingLevel,
  parseChatSystemMessage,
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

export type PromptHookChainResult = {
  request: PromptHookRequest;
  runs: PromptHookRun[];
  audit: PromptHookAudit[];
  durationMs: number;
  blocked: { path: string; reason: string } | null;
};

export function promptHookMatches(definition: SpaceHookDefinition, input: { sessionId: string; source: string }) {
  if (definition.event !== PROMPT_HOOK_EVENT || definition.action !== "run") return false;
  if (definition.ignoreSessionIds?.includes(input.sessionId)) return false;
  if (definition.sessionIds?.length && !definition.sessionIds.includes(input.sessionId)) return false;
  return !definition.sources?.length || definition.sources.includes(input.source);
}

const clip = (value: string) => {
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

function readHookRequest(stdout: string, current: PromptHookRequest, restore: (blocks: ContentBlock[]) => ContentBlock[]): PromptHookRequest {
  const parsed = JSON.parse(stdout) as unknown;
  if (!isRecord(parsed)) throw new Error("output must be a JSON object");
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
  const stderr = withOutput ? clip(execution.stderr) : "";
  return `exit ${execution.exitCode ?? "unknown"}${stderr ? `: ${stderr}` : ""}`;
}

export async function runPromptHookChain(input: {
  hooks: PromptHookRef[];
  context: PromptHookContext;
  request: PromptHookRequest;
  execute: PromptHookExecutor;
  now?: () => number;
}): Promise<PromptHookChainResult> {
  const now = input.now ?? Date.now;
  const startedAt = now();
  const runs: PromptHookRun[] = [];
  const audit: PromptHookAudit[] = [];
  let request = input.request;
  let blocked: PromptHookChainResult["blocked"] = null;

  for (const hook of input.hooks) {
    const { path, onError } = hook.definition;
    const hookStartedAt = now();
    const media = elideMedia(request.content);
    const payload = JSON.stringify({
      event: PROMPT_HOOK_EVENT,
      context: input.context,
      request: { ...request, content: media.elided },
    } satisfies PromptHookInput);

    let execution: PromptHookExecution;
    if (Buffer.byteLength(payload) > PROMPT_HOOK_INPUT_MAX_BYTES) {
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
      run = { ...base, status: "blocked", durationMs: 0, error: clip(execution.stderr) || "Blocked by prompt hook" };
    } else if (!execution.error && execution.exitCode === 0) {
      try {
        const next = execution.stdout.trim() ? readHookRequest(execution.stdout, request, media.restore) : request;
        if (next.replyActions && input.context.channel?.connector !== "discord_bot") throw new Error("request.replyActions requires a Discord channel");
        const changed = changedFields(request, next);
        request = next;
        run = { ...base, status: changed.length ? "changed" : "passed", durationMs: 0, ...(changed.length ? { changed } : {}) };
      } catch (error) {
        const detail = withOutput ? `: ${error instanceof Error ? error.message : String(error)}` : "";
        run = { ...base, status: "failed", durationMs: 0, error: clip(`invalid output${detail}`) };
      }
    } else {
      run = { ...base, status: "failed", durationMs: 0, error: clip(failureReason(execution, withOutput)) };
    }
    run.durationMs = Math.max(0, now() - hookStartedAt);
    runs.push(run);
    audit.push({ ...run, exitCode: execution.exitCode, stdout: execution.stdout, stderr: execution.stderr });

    if (run.status === "blocked" || (run.status === "failed" && onError === "block")) {
      blocked = { path, reason: run.error ?? "Blocked by prompt hook" };
      break;
    }
  }

  return { request, runs, audit, durationMs: Math.max(0, now() - startedAt), blocked };
}
