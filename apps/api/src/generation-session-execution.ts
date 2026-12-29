import { resolveGenerationUsageType } from "@cohub/billing";
import { GenerationValidationError } from "@neta-art/generation";
import { buildGenerationRequestMessage, buildGenerationResultMessage, type GenerationContentBlock } from "@cohub/protocol/generation";
import { readTurnInitiator } from "@cohub/protocol/model";
import type { RequestSource } from "@cohub/protocol/provenance";
import { generationResultMessageKey, generationTurnTaskIds, settleGenerationTurnTask } from "@cohub/core/sessions";
import { appendGenerationResultPlaceholders, createInitialSpaceSession, getSpaceSessionById, persistMessageNode } from "./space-sessions.js";
import { db } from "./db/index.js";
import { sessionTurns, taskRuns } from "@cohub/db";
import { and, eq, sql } from "drizzle-orm";
import { getPostgresErrorConstraint, isPostgresUniqueViolation } from "./db/postgres-error.js";
import { createSessionTurn, setGenerationTurnAssistantProjection } from "./session-turns.js";
import { loadGenerationDeclaration } from "./generations/declarations.js";
import { resolveGenerationRequestParameters } from "./generations/schema.js";
import { resolveOutputReferences } from "./generations/output-references.js";
import { enqueueTask } from "./tasks.js";
import { onTurnSettled } from "./turn-settled.js";
import { defaultJobRetention } from "@cohub/infra/bullmq";
import { gateGeneration, releaseGenerationGate } from "./generations/gate.js";
import { admitGenerations, GenerationBillingUnavailableError, GenerationPricingUnavailableError, releaseGenerationAdmission, type GenerationAdmission } from "./generation-billing.js";
import { createGenerationEstimate } from "./generations/estimate.js";
import type { UsageAttribution } from "@cohub/protocol/model-usage";

async function retryDatabaseOperation<T>(operation: () => Promise<T>, attempts = 3): Promise<T> {
  let lastError: unknown;
  for (let attempt = 0; attempt < attempts; attempt += 1) {
    try {
      return await operation();
    } catch (error) {
      lastError = error;
      if (attempt + 1 < attempts) await new Promise((resolve) => setTimeout(resolve, 100 * 2 ** attempt));
    }
  }
  throw lastError;
}

export class GenerationSessionExecutionError extends Error {
  constructor(public readonly status: 400 | 404 | 409 | 503, public readonly code: string, message: string) {
    super(message);
    this.name = "GenerationSessionExecutionError";
  }
}

type ExistingExecution = { taskRunId: string; taskRunIds: string[]; sessionId: string; turnId: string; billing: null; reservation: null };

async function findExistingExecution(sessionId: string, userId: string, clientMessageId: string): Promise<ExistingExecution | null> {
  const [existing] = await db.select({ id: sessionTurns.id, meta: sessionTurns.meta, status: sessionTurns.status }).from(sessionTurns).where(and(eq(sessionTurns.sessionId, sessionId), eq(sessionTurns.userUuid, userId), eq(sessionTurns.executionKind, "direct_generation"), sql`${sessionTurns.meta}->>'clientMessageId' = ${clientMessageId}`)).limit(1);
  const taskRunIds = generationTurnTaskIds(existing?.meta);
  const [first] = taskRunIds;
  if (!existing || !first) return null;
  const [task] = await db.select({ status: taskRuns.status }).from(taskRuns).where(eq(taskRuns.id, first)).limit(1);
  if (!task) throw new GenerationSessionExecutionError(503, "generation_task_unavailable", "The existing generation task could not be found.");
  if (existing.status === "failed" || (taskRunIds.length === 1 && task.status === "failed")) {
    throw new GenerationSessionExecutionError(409, "generation_retry_required", "This generation already failed. Retry with a new client message ID.");
  }
  return { taskRunId: first, taskRunIds, sessionId, turnId: existing.id, billing: null, reservation: null };
}

export async function createGenerationSessionExecution(input: {
  spaceId: string;
  userId: string;
  sessionId?: string | null;
  clientMessageId?: string | null;
  model: string;
  content: GenerationContentBlock[];
  parameters?: Record<string, unknown>;
  meta?: Record<string, unknown>;
  count?: number;
  source?: string | null;
  requestSource?: RequestSource | null;
  oauthClientId?: string | null;
  appId?: string | null;
  attribution?: UsageAttribution | null;
}) {
  const oauthClientId = typeof input.oauthClientId === "string" && input.oauthClientId.trim()
    ? input.oauthClientId.trim()
    : null;
  const newSession = {
    spaceId: input.spaceId,
    userUuid: input.userId,
    title: null,
    source: input.source ?? "web",
    externalSessionId: null,
    meta: {
      createdBy: "direct_generation",
      ...(input.requestSource ? { requestSource: input.requestSource } : {}),
      ...(oauthClientId ? { oauthClientId } : {}),
    },
  };
  const requestedSessionId = input.sessionId?.trim() || null;
  const requestedClientMessageId = input.clientMessageId?.trim() || null;
  const existingSession = requestedSessionId ? await getSpaceSessionById(requestedSessionId) : null;
  if (existingSession && existingSession.spaceId !== input.spaceId) throw new GenerationSessionExecutionError(404, "generation_session_not_found", "Generation session not found in this space.");
  if (existingSession && requestedClientMessageId) {
    const existing = await findExistingExecution(existingSession.id, input.userId, requestedClientMessageId);
    if (existing) return existing;
  }
  const sessionId = existingSession?.id ?? requestedSessionId ?? crypto.randomUUID();
  let sessionOpened = Boolean(existingSession);
  const openSession = async () => {
    if (sessionOpened) return;
    await createInitialSpaceSession({ ...newSession, sessionId });
    sessionOpened = true;
  };

  input = { ...input, content: await resolveOutputReferences(input.userId, input.content) };
  const declaration = await loadGenerationDeclaration(input.userId, input.model);
  if (!declaration) throw new GenerationSessionExecutionError(404, "generation_model_not_found", `Generation model not found: ${input.model}`);
  let parameters: Record<string, unknown> | undefined;
  try {
    parameters = resolveGenerationRequestParameters(declaration, input);
  } catch (error) {
    if (error instanceof GenerationValidationError) throw new GenerationSessionExecutionError(400, "invalid_generation_input", error.message);
    throw error;
  }
  const base = {
    model: input.model, content: input.content, meta: input.meta, count: input.count ?? 1,
    usageType: resolveGenerationUsageType(declaration.category), provider: declaration.adapter?.type ?? null,
    estimate: createGenerationEstimate({ declaration, content: input.content, parameters, meta: input.meta }),
  };
  const { permit, commitState, effective } = await gateGeneration({
    ...base, userId: input.userId, spaceId: input.spaceId, sessionId, parameters: parameters ?? {},
    requestSource: input.requestSource ?? null, caller: null, openSession,
  });
  if (effective) {
    input = { ...input, model: effective.model, content: effective.content, meta: effective.meta };
    parameters = effective.parameters;
  }
  const { usageType, provider, estimate, count } = effective ?? base;
  const taskRunIds = Array.from({ length: count }, () => crypto.randomUUID());
  const [firstTaskId] = taskRunIds as [string, ...string[]];
  let admissions: GenerationAdmission[];
  try {
    admissions = await admitGenerations({ taskRunIds, userId: input.userId, spaceId: input.spaceId, sessionId: requestedSessionId, appId: input.appId ?? null, model: input.model, provider, usageType, parameters, estimate });
  } catch (error) {
    await releaseGenerationGate(permit);
    if (error instanceof GenerationPricingUnavailableError) throw new GenerationSessionExecutionError(503, "generation_pricing_unavailable", "Generation pricing is temporarily unavailable.");
    if (error instanceof GenerationBillingUnavailableError) throw new GenerationSessionExecutionError(503, "generation_balance_unavailable", error.message);
    throw error;
  }
  const releaseAll = (indexes: number[], reason: Parameters<typeof releaseGenerationAdmission>[1]) => Promise.all(indexes.map((index) => releaseGenerationAdmission(
    { taskRunId: taskRunIds[index] as string, userId: input.userId, admission: admissions[index] as GenerationAdmission },
    reason,
  )));

  const turnProvenance = {
    source: newSession.source,
    ...(input.requestSource ? { requestSource: input.requestSource } : {}),
    ...(oauthClientId ? { oauthClientId } : {}),
    initiator: readTurnInitiator({ source: newSession.source, requestSource: input.requestSource }),
    ...(input.attribution ? { attribution: input.attribution } : {}),
  };
  const rawCallerMeta = input.meta && typeof input.meta === "object" && !Array.isArray(input.meta)
    ? (input.meta as Record<string, unknown>)
    : {};
  const {
    oauthClientId: _ignoredOAuthClientId,
    requestSource: _ignoredRequestSource,
    origin: _ignoredOrigin,
    context: _ignoredContext,
    attribution: _ignoredAttribution,
    ...callerMeta
  } = rawCallerMeta;
  const unqueued = new Set(taskRunIds.map((_, index) => index));
  let turnId: string | null = null;
  try {
    await openSession();
    const request = buildGenerationRequestMessage({ taskId: firstTaskId, model: input.model, provider, parameters, content: input.content, count: taskRunIds.length });
    let turn: Awaited<ReturnType<typeof createSessionTurn>>;
    try {
      turn = await createSessionTurn({ id: crypto.randomUUID(), sessionId, userUuid: input.userId, userContent: request.content, executionKind: "direct_generation", intent: "followup", meta: { ...callerMeta, ...turnProvenance, executionKind: "direct_generation", generationTaskId: firstTaskId, generationTaskIds: taskRunIds, clientMessageId: input.clientMessageId ?? null } });
    } catch (error) {
      const clientMessageId = input.clientMessageId?.trim();
      if (!clientMessageId || !isPostgresUniqueViolation(error) || getPostgresErrorConstraint(error) !== "v2_uq_session_turns_direct_generation_client_message") throw error;
      const existing = await findExistingExecution(sessionId, input.userId, clientMessageId);
      if (!existing) throw error;
      await releaseAll([...unqueued], "duplicate_client_message");
      unqueued.clear();
      return existing;
    }
    turnId = turn.id;
    await persistMessageNode({ spaceId: input.spaceId, sessionId, userId: input.userId, idempotencyKey: `generation:${firstTaskId}:request`, message: { role: "user", content: request.content, meta: { ...request.meta, messageKind: "generation_request", turnId, generationTaskId: firstTaskId } } });
    const placeholders = taskRunIds.map((taskId) => {
      const placeholder = buildGenerationResultMessage({ taskId, model: input.model, provider, parameters, status: "queued" });
      return {
        taskId,
        content: placeholder.content,
        text: placeholder.content.find((block) => block.type === "text")?.text ?? null,
        meta: { ...placeholder.meta, messageKind: "generation_result", turnId, generationTaskId: taskId, generationStatus: "queued" },
      };
    });
    const [first, ...siblings] = placeholders as [(typeof placeholders)[number], ...typeof placeholders];
    await persistMessageNode({ spaceId: input.spaceId, sessionId, userId: input.userId, idempotencyKey: generationResultMessageKey(firstTaskId), message: { role: "assistant", content: first.content, text: first.text, model: input.model, meta: first.meta } });
    await appendGenerationResultPlaceholders({
      sessionId,
      turnId,
      userId: input.userId,
      messages: siblings.map((placeholder) => ({ idempotencyKey: generationResultMessageKey(placeholder.taskId), content: placeholder.content, text: placeholder.text, model: input.model, meta: placeholder.meta })),
    });
    await setGenerationTurnAssistantProjection({
      sessionId,
      turnId,
      content: placeholders.flatMap((placeholder) => placeholder.content),
      text: placeholders.map((placeholder) => placeholder.text).filter(Boolean).join("\n") || null,
      model: input.model,
    });

    const enqueuedSessionId = sessionId;
    const enqueuedTurnId = turnId;
    const results = await Promise.allSettled(taskRunIds.map(async (taskRunId, index) => {
      const { hold, pricing } = admissions[index] as GenerationAdmission;
      await enqueueTask({ type: "generation", spaceId: input.spaceId, sessionId: enqueuedSessionId, turnId: enqueuedTurnId, userId: input.userId, data: { model: input.model, content: input.content, parameters, meta: input.meta, requestSource: null, ...(oauthClientId ? { oauthClientId } : {}), attribution: input.attribution ?? null, pricing, ...(hold ? { reserveHold: hold } : {}), ...(input.appId ? { appId: input.appId } : {}) } }, { taskRunId, attempts: 1, ...defaultJobRetention });
      unqueued.delete(index);
    }));
    if (unqueued.size === taskRunIds.length) {
      throw new GenerationSessionExecutionError(503, "generation_queue_unavailable", "Generation queue is temporarily unavailable.");
    }
    await commitState?.();
    const queued = taskRunIds.flatMap((taskRunId, index) => (unqueued.has(index) ? [] : [{ taskRunId, hold: admissions[index]?.hold }]));
    if (unqueued.size > 0) {
      const reason = results.find((result) => result.status === "rejected")?.reason;
      console.error("[GenerationSession] some generation tasks could not be queued", { sessionId, turnId, failed: unqueued.size, error: reason });
      await failUnqueued(new Error("Generation queue is temporarily unavailable."));
    }
    const reserved = queued.flatMap((task) => (task.hold ? [task.hold.amountUsd] : []));
    return {
      taskRunId: (queued[0] as (typeof queued)[number]).taskRunId,
      taskRunIds: queued.map((task) => task.taskRunId),
      sessionId,
      turnId,
      billing: (admissions[0] as GenerationAdmission).decision,
      reservation: reserved.length > 0 ? { amountUsd: Number(reserved.reduce((total, amount) => total + amount, 0).toFixed(6)), status: "held" as const } : null,
    };
  } catch (error) {
    await failUnqueued(error);
    throw error;
  }

  async function failUnqueued(error: unknown) {
    const indexes = [...unqueued];
    unqueued.clear();
    if (indexes.length === 0) return;
    if (indexes.length === taskRunIds.length) await releaseGenerationGate(permit);
    await releaseAll(indexes, turnId ? "enqueue_failed" : "session_creation_failed");
    if (!sessionId || !turnId) return;
    const message = error instanceof Error ? error.message : String(error);
    for (const index of indexes) {
      const outcome = { taskRunId: taskRunIds[index] as string, status: "failed" as const, model: input.model, provider, parameters, error: message };
      try {
        const settled = await retryDatabaseOperation(() => settleGenerationTurnTask(db, { sessionId: sessionId as string, turnId: turnId as string, outcome }));
        if (settled?.settled) void onTurnSettled(settled.turn);
      } catch (cleanupError) {
        console.error("[GenerationSession] failed to persist generation failure after retries", { sessionId, turnId, taskRunId: outcome.taskRunId, cleanupError });
      }
    }
  }
}
