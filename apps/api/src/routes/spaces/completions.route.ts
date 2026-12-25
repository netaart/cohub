import { type Context, Hono } from "hono";
import * as z from "zod";
import {
  BillingAccessBlockedError,
  billingOperations,
  COHUB_BILLING_TOKEN_TYPES,
  COHUB_BILLING_USAGE_TYPES,
  normalizePositiveUsd,
  serializeBillingBlocked,
} from "@cohub/billing";
import { PROMPT_CACHE_TTLS } from "@cohub/protocol";
import type {
  CompletionMessage,
  CreateSpaceCompletionInput,
  SpaceCompletionResult,
  SpaceCompletionStreamEvent,
} from "@cohub/protocol";
import { normalizeContentBlocksSafe } from "@cohub/core/content/normalize";
import { createLogger } from "@cohub/infra/logging";
import { authzDenied, getAppSessionAppId, getPrincipal, requireValidId, useAuth } from "../../lib/middleware.js";
import { db } from "../../db/index.js";
import { loadOwnerProofIssuer } from "@cohub/model-runtime/acp-session-proof";
import { completionOwnerFetch, hasCompletionReference } from "../../llm/completion-owner.js";
import {
  formatZodIssues,
  RequestError,
  requestErrorFrom,
  requestErrorResponse,
  zodIssueDetails,
} from "../../lib/request-error.js";
import { hasPermission } from "../../permissions.js";
import { getSpaceById } from "../../space-sessions.js";
import { loadSpaceSystemPrompt } from "../../llm/system-prompt.js";
import { archiveCompletionBestEffort, createModelCallId } from "../../model-call-archive.js";
import { resolveCompletionModel } from "../../llm/models.js";
import { loadImageToTextConfig } from "../../llm/image-to-text-config.js";
import { needsImageToText } from "../../llm/image-to-text.js";
import {
  runCompletion,
  streamCompletionEvents,
  type RunCompletionInput,
  type RunCompletionOutcome,
} from "../../llm/stream-completion.js";
import { spaceWalletBilling } from "../../space-wallet-billing.js";
import { admitPricing } from "../../usage-pricing.js";
import { priceUsage, type FrozenPricing } from "@cohub/core/usage-pricing";
import type { ModelUsageRecord } from "@cohub/core/model-usage";
import type { UsageAttribution } from "@cohub/protocol/model-usage";
import { usageCredentialMeta } from "@cohub/protocol/runtime";
import { getRequestAttribution } from "../../lib/request-attribution.js";
import { chargedBy } from "@cohub/core/model-usage";
import { recordRequestModelUsage } from "../../model-usage.js";
import { MAX_PROMPT_CACHE_BREAKPOINTS } from "@cohub/model-runtime/prompt-cache";
import { requestCacheControl } from "../../llm/completion-cache.js";

const logger = createLogger({ serviceName: "cohub-api" });
const router = new Hono();

const billingUsageGate = spaceWalletBilling.gate;
const ownerProof = loadOwnerProofIssuer(process.env);

const contentBlockSchema = z.object({
  type: z.string().min(1),
}).passthrough();

const cacheControlSchema = z.object({
  type: z.literal("ephemeral"),
  ttl: z.enum(PROMPT_CACHE_TTLS).optional(),
});

const completionMessageSchema = z.object({
  role: z.enum(["user", "assistant", "system"]),
  geminiSource: z.object({
    api: z.enum(["google-generative-ai", "google-vertex"]),
    scope: z.uuid(),
    provider: z.string().min(1),
    model: z.string().min(1),
  }).optional(),
  content: z.union([z.string().min(1), z.array(contentBlockSchema).min(1)]),
  clearAt: z.enum(["never", "next_user_message"]).nullish(),
  cacheControl: cacheControlSchema.nullish(),
});

const createCompletionSchema = z.object({
  provider: z.string().trim().min(1).nullish(),
  model: z.string().trim().min(1).nullish(),
  systemPromptPath: z.string().trim().nullish(),
  // No hard cap on message count: long adventure / chat histories are expected.
  // Callers and the upstream model context window remain the real limits.
  messages: z.array(completionMessageSchema).min(1),
  temperature: z.number().finite().nullish(),
  maxTokens: z.number().finite().positive().nullish(),
  thinkingLevel: z.enum(["off", "minimal", "low", "medium", "high", "xhigh", "max"]).nullish(),
  promptCacheKey: z.string().trim().min(1).max(256).nullish(),
  sessionId: z.string().trim().min(1).max(256).nullish(),
  cacheControl: cacheControlSchema.nullish(),
  stream: z.boolean().nullish(),
}).superRefine((body, ctx) => {
  const ttls = new Set([body.cacheControl, ...body.messages.map((message) => message.cacheControl)].flatMap((control) => control?.ttl ?? []));
  if (ttls.size > 1) {
    ctx.addIssue({ code: "custom", path: ["cacheControl", "ttl"], message: `a request uses one cache ttl (got ${[...ttls].join(", ")})` });
  }
  const lastUser = body.messages.map((message) => message.role).lastIndexOf("user");
  const clearableTurn = body.messages.some((message, index) => index > lastUser && message.clearAt === "next_user_message");
  let breakpoints = 0;
  let seenUser = false;
  body.messages.forEach((message, index) => {
    const path = ["messages", index];
    if (message.role === "user") seenUser = true;
    if (message.clearAt && message.role !== "system") {
      ctx.addIssue({ code: "custom", path: [...path, "clearAt"], message: "clearAt applies to system messages only" });
    }
    if (message.clearAt === "next_user_message" && !seenUser) {
      ctx.addIssue({ code: "custom", path: [...path, "clearAt"], message: "a system message with clearAt \"next_user_message\" must follow a user message" });
    }
    if (message.clearAt === "next_user_message" && Array.isArray(message.content) && message.content.some((block) => block.type !== "text")) {
      ctx.addIssue({ code: "custom", path: [...path, "content"], message: "a system message with clearAt \"next_user_message\" takes text only" });
    }
    if (!message.cacheControl) return;
    breakpoints += 1;
    if (clearableTurn && index > lastUser) {
      ctx.addIssue({ code: "custom", path: [...path, "cacheControl"], message: "cacheControl cannot be set after the last user message when that turn has a system message with clearAt \"next_user_message\"" });
    }
    if (message.role === "system") {
      ctx.addIssue({ code: "custom", path: [...path, "cacheControl"], message: "cacheControl applies to user and assistant messages; the system prompt is always cached" });
    }
  });
  if (breakpoints > MAX_PROMPT_CACHE_BREAKPOINTS) {
    ctx.addIssue({ code: "custom", path: ["messages"], message: `at most ${MAX_PROMPT_CACHE_BREAKPOINTS} messages can set cacheControl (got ${breakpoints})` });
  }
});

function summarizeMessagesShape(raw: unknown): {
  messageCount: number | null;
  emptyContentCount: number | null;
  invalidRoleCount: number | null;
} {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    return { messageCount: null, emptyContentCount: null, invalidRoleCount: null };
  }
  const messages = (raw as { messages?: unknown }).messages;
  if (!Array.isArray(messages)) {
    return { messageCount: null, emptyContentCount: null, invalidRoleCount: null };
  }
  let emptyContentCount = 0;
  let invalidRoleCount = 0;
  for (const message of messages) {
    if (!message || typeof message !== "object" || Array.isArray(message)) {
      invalidRoleCount += 1;
      continue;
    }
    const role = (message as { role?: unknown }).role;
    if (role !== "user" && role !== "assistant" && role !== "system") {
      invalidRoleCount += 1;
    }
    const content = (message as { content?: unknown }).content;
    if (typeof content === "string" ? !content : !Array.isArray(content) || content.length === 0) {
      emptyContentCount += 1;
    }
  }
  return {
    messageCount: messages.length,
    emptyContentCount,
    invalidRoleCount,
  };
}

function normalizeMessages(raw: z.infer<typeof createCompletionSchema>["messages"]): CompletionMessage[] {
  return raw.map((message) => ({
    role: message.role,
    ...(message.role === "assistant" && message.geminiSource ? { geminiSource: message.geminiSource } : {}),
    ...(message.clearAt === "next_user_message" ? { clearAt: "next_user_message" as const } : {}),
    ...(message.cacheControl ? { cacheControl: message.cacheControl } : {}),
    content: typeof message.content === "string"
      ? [{ type: "text" as const, text: message.content }]
      : normalizeContentBlocksSafe(message.content, {
          onInvalid: (issue) => logger.warn("[Completion] dropped unreadable content block", { message: issue.message }),
        }),
  })).filter((message) => message.content.length > 0);
}

async function loadSystemPrompt(spaceId: string, systemPromptPath: string | null | undefined): Promise<{ path: string | null; text: string }> {
  const path = systemPromptPath?.trim() || null;
  return path ? loadSpaceSystemPrompt(spaceId, path) : { path: null, text: "" };
}

async function recordCompletionBilling(input: {
  spaceId: string;
  completionId: string;
  userId: string;
  provider: string;
  model: string;
  usage: RunCompletionOutcome["usage"];
  aborted: boolean;
  error: RunCompletionOutcome["error"];
  price: FrozenPricing;
  attribution: UsageAttribution | null;
}): Promise<ModelUsageRecord["charged"]> {
  if (!billingOperations.status.configured) return null;
  if (input.aborted || input.error) return null;
  const officialUsd = normalizePositiveUsd(input.usage?.cost?.total);
  if (officialUsd <= 0) return null;
  let amountUsd = officialUsd;

  try {
    const usageType = COHUB_BILLING_USAGE_TYPES.generationLlmRaw;
    const quote = await input.price({ usageType, model: input.model, provider: input.provider });
    const priced = priceUsage(quote, officialUsd, `Raw LLM completion ${input.provider}/${input.model}`);
    amountUsd = priced.amountUsd;
    const result = await spaceWalletBilling.recordUsage({
      attribution: input.attribution,
      spaceId: input.spaceId,
      userId: input.userId,
      ...priced,
      tokenType: COHUB_BILLING_TOKEN_TYPES.usdMicroCent,
      usageType,
      sourceId: input.completionId,
      operationId: `raw_completion:${input.completionId}`,
    });
    if (result.status === "overage") {
      logger.warn("[Billing] raw completion usage recorded as overage", {
        userId: input.userId,
        completionId: input.completionId,
        amountUsd,
        provider: input.provider,
        model: input.model,
      });
    }
    return chargedBy(result);
  } catch (error) {
    logger.warn("[Billing] failed to record raw completion usage", {
      userId: input.userId,
      completionId: input.completionId,
      amountUsd,
      provider: input.provider,
      model: input.model,
      error,
    });
    return null;
  }
}

function encodeSse(event: SpaceCompletionStreamEvent) {
  return `data: ${JSON.stringify(event)}\n\n`;
}

async function readCompletionRequest(c: Context) {
  let rawBody: unknown;
  try {
    // Hono's json() caches the full text for re-reads throughout the SSE response.
    rawBody = await c.req.raw.json();
  } catch {
    return requestErrorResponse(
      c,
      400,
      "invalid_completion_request",
      "Body must be valid JSON.",
      { reason: "invalid_json" },
    );
  }

  const parsed = createCompletionSchema.safeParse(rawBody);
  if (!parsed.success) {
    const details = zodIssueDetails(parsed.error);
    const shape = summarizeMessagesShape(rawBody);
    return requestErrorResponse(
      c,
      400,
      "invalid_completion_request",
      formatZodIssues(details),
      {
        issues: details,
        messageCount: shape.messageCount,
        emptyContentCount: shape.emptyContentCount,
        invalidRoleCount: shape.invalidRoleCount,
      },
    );
  }

  const cacheControl = requestCacheControl(parsed.data as CreateSpaceCompletionInput);
  const { messages: rawMessages, ...body } = parsed.data;
  const rawMessageCount = rawMessages.length;
  const messages = normalizeMessages(rawMessages);
  if (messages.length === 0) {
    return requestErrorResponse(
      c,
      400,
      "messages_required",
      `No valid message content blocks (received ${rawMessageCount}).`,
      {
        messageCount: rawMessageCount,
        normalizedMessageCount: 0,
        reason: "no_valid_content_blocks",
      },
    );
  }

  const ownerIssuer = ownerProof && !hasCompletionReference(rawBody, c.req.raw.headers) ? ownerProof : undefined;
  return { body, messages, cacheControl, ownerIssuer };
}

router.post("/", async (c) => {
  const user = useAuth(c);
  if (user instanceof Response) return user;

  const spaceId = c.req.param("id");
  if (!spaceId || !requireValidId(spaceId)) {
    return requestErrorResponse(c, 404, "space_not_found", "Space not found.");
  }

  if (!(await hasPermission(user, "session.prompt.readonly", { spaceId }))) {
    return authzDenied(c);
  }

  const space = await getSpaceById(spaceId);
  if (!space) return requestErrorResponse(c, 404, "space_not_found", "Space not found.");

  const request = await readCompletionRequest(c);
  if (request instanceof Response) return request;
  const { body, messages, cacheControl } = request;
  const { signal } = c.req.raw;
  const stream = Boolean(body.stream);
  const completionId = createModelCallId();
  const startedAt = new Date();

  let systemPromptPath: string | null = null;
  let systemPrompt = "";
  try {
    const loaded = await loadSystemPrompt(spaceId, body.systemPromptPath);
    systemPromptPath = loaded.path;
    systemPrompt = loaded.text;
  } catch (error) {
    if (error instanceof RequestError) {
      return requestErrorFrom(c, error);
    }
    throw error;
  }

  const resolved = await resolveCompletionModel({
    userId: user.uuid,
    provider: body.provider,
    model: body.model,
  }).catch((error) => {
    logger.error("[Completion] failed to resolve model", error);
    return null;
  });
  if (!resolved) {
    return requestErrorResponse(c, 502, "models_unavailable", "Models catalog unavailable.");
  }
  if (!resolved.model) {
    const requested = [body.provider, body.model].filter(Boolean).join("/") || "default";
    return requestErrorResponse(
      c,
      404,
      "model_not_found",
      resolved.error ?? `Model not found: ${requested}`,
      {
        provider: body.provider ?? null,
        model: body.model ?? null,
      },
    );
  }

  const model = resolved.model;
  const registry = resolved.registry;
  const imageToTextConfig = await loadImageToTextConfig(user.uuid).catch((error) => {
    logger.warn("[Completion] image-to-text config unavailable; continuing without fallback", { error });
    return null;
  });

  // Pre-check balance before spending tokens. Fail-open if credit lookup errors.
  const usageType = COHUB_BILLING_USAGE_TYPES.generationLlmRaw;
  const fallback = needsImageToText(messages, model, imageToTextConfig) ? imageToTextConfig?.model : null;
  const billed = [model, ...(fallback ? [fallback] : [])].filter((item) => item.credential !== "user");
  const admitted = await admitPricing(user.uuid, billed.map((item) => ({ usageType, model: item.id, provider: item.provider })));
  if (!admitted) return requestErrorResponse(c, 503, "pricing_unavailable", "Pricing is temporarily unavailable. Please try again later.");
  const { price, free } = admitted;
  const gated = billed[0];
  const decision = free || !gated ? null : await billingUsageGate.evaluate({
    userId: user.uuid,
    usageKind: "llm.raw_completion",
    source: "raw_completion",
    model: gated.id,
    provider: gated.provider,
    spaceId,
    appId: getAppSessionAppId(c, spaceId),
  });
  if (decision?.status === "blocked") {
    const blocked = new BillingAccessBlockedError(decision);
    return c.json(serializeBillingBlocked(blocked), 402);
  }

  const runInput: RunCompletionInput = {
    completionId,
    registry,
    model,
    systemPrompt,
    messages,
    temperature: body.temperature,
    maxTokens: body.maxTokens,
    thinkingLevel: body.thinkingLevel,
    promptCacheKey: body.promptCacheKey,
    sessionId: body.sessionId,
    cacheControl,
    userId: user.uuid,
    spaceId,
    imageToTextConfig,
    signal,
  };
  if (request.ownerIssuer) runInput.ownerFetch = completionOwnerFetch(request.ownerIssuer, db, getPrincipal(c), runInput);

  const attribution = getRequestAttribution(c);
  const finalize = async (outcome: RunCompletionOutcome) => {
    const completedAt = new Date();
    const charged = model.credential !== "user" ? await recordCompletionBilling({
      spaceId,
      completionId,
      userId: user.uuid,
      provider: model.provider,
      model: model.id,
      usage: outcome.usage,
      aborted: outcome.aborted,
      error: outcome.error,
      price,
      attribution,
    }) : null;
    const fallbackCharges = await Promise.all(outcome.imageToTextCalls.map((call, index) => call.status === "succeeded" && imageToTextConfig?.model.credential !== "user"
      ? recordCompletionBilling({
          spaceId,
          completionId: `${completionId}:image-to-text:${call.messageIndex}:${call.imageIndex}:${index}`,
          userId: user.uuid,
          provider: call.provider,
          model: call.model,
          usage: call.usage,
          aborted: false,
          error: null,
          price,
          attribution,
        })
      : Promise.resolve(null)));
    const base = { at: completedAt, userId: user.uuid, spaceId, modelCategory: "llm" as const, attribution };
    const succeeded = !outcome.aborted && !outcome.error;
    recordRequestModelUsage([
      {
        ...base,
        operation: "completion",
        ...usageCredentialMeta(model),
        provider: model.provider,
        model: model.id,
        usage: outcome.usage,
        succeeded: succeeded ? 1 : 0,
        failed: succeeded ? 0 : 1,
        charged,
      },
      ...outcome.imageToTextCalls.map((call, index): ModelUsageRecord => ({
        ...base,
        operation: "image_to_text",
        ...usageCredentialMeta(imageToTextConfig?.model),
        provider: call.provider,
        model: call.model,
        usage: call.usage,
        succeeded: call.status === "succeeded" ? 1 : 0,
        failed: call.status === "succeeded" ? 0 : 1,
        charged: fallbackCharges[index] ?? null,
      })),
    ]);
    archiveCompletionBestEffort({
      completionId,
      spaceId,
      userId: user.uuid,
      provider: model.provider,
      model: model.id,
      systemPromptPath,
      systemPrompt,
      request: {
        messages: outcome.archivedMessages,
        contextFallbacks: outcome.imageToTextCalls,
        temperature: body.temperature ?? null,
        maxTokens: body.maxTokens ?? null,
        thinkingLevel: body.thinkingLevel ?? null,
        promptCacheKey: body.promptCacheKey ?? null,
        cacheControl: body.cacheControl ?? null,
        stream,
      },
      response: {
        message: outcome.message,
        usage: outcome.usage,
        stopReason: outcome.message.stopReason,
        errorMessage: outcome.message.errorMessage ?? null,
      },
      startedAt: startedAt.toISOString(),
      completedAt: completedAt.toISOString(),
      durationMs: Math.max(0, completedAt.getTime() - startedAt.getTime()),
      clientAborted: outcome.aborted,
      error: outcome.error,
    });
  };

  if (!stream) {
    const outcome = await runCompletion(runInput);
    await finalize(outcome);
    if (outcome.error && !outcome.aborted) {
      return requestErrorResponse(c, 502, outcome.error.code, outcome.error.message);
    }
    const result: SpaceCompletionResult = {
      completionId,
      provider: model.provider,
      model: model.id,
      systemPromptPath,
      message: outcome.message,
      usage: outcome.usage,
      ...(outcome.imageToTextCalls.length > 0 ? { contextFallbacks: outcome.imageToTextCalls } : {}),
    };
    return c.json(result);
  }

  const encoder = new TextEncoder();
  let settled = false;
  const readable = new ReadableStream<Uint8Array>({
    async start(controller) {
      const push = (event: SpaceCompletionStreamEvent) => {
        controller.enqueue(encoder.encode(encodeSse(event)));
      };

      // Override meta with actual systemPromptPath.
      push({
        type: "meta",
        completionId,
        provider: model.provider,
        model: model.id,
        systemPromptPath,
      });

      const iterator = streamCompletionEvents(runInput);
      let outcome: RunCompletionOutcome | null = null;
      try {
        while (true) {
          const next = await iterator.next();
          if (next.done) {
            outcome = next.value;
            break;
          }
          // Skip the internal meta event; we already sent a corrected one.
          if (next.value.type === "meta") continue;
          push(next.value);
        }
      } catch (error) {
        const message = runInput.ownerFetch ? "LLM request failed" : error instanceof Error ? error.message : String(error);
        push({
          type: "error",
          code: "llm_error",
          message,
          completionId,
        });
        outcome = {
          message: {
            role: "assistant",
            content: [{ type: "text", text: "" }],
            stopReason: "error",
            errorMessage: message,
          },
          usage: null,
          totalUsage: null,
          imageToTextCalls: [],
          archivedMessages: messages,
          raw: null,
          aborted: signal.aborted,
          error: { code: "llm_error", message },
        };
      } finally {
        if (outcome && !settled) {
          settled = true;
          await finalize(outcome);
        }
        controller.close();
      }
    },
    cancel() {
      // Abort is observed via c.req.raw.signal.
    },
  });

  return new Response(readable, {
    headers: {
      "Content-Type": "text/event-stream; charset=utf-8",
      "Cache-Control": "no-cache, no-transform",
      Connection: "keep-alive",
      "X-Accel-Buffering": "no",
    },
  });
});

export default router;
