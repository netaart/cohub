import { resolveGenerationUsageType, type BillingAccessDecision } from "@cohub/billing";
import { defaultJobRetention } from "@cohub/infra/bullmq";
import { createLogger } from "@cohub/infra/logging";
import {
  GENERATION_TASK_TYPE,
  TURN_SPEECH_TASK_TYPE,
  type GenerationContentBlock,
  type GenerationReserveHold,
  type GenerationTaskData,
} from "@cohub/protocol/generation";
import { modelCategoryFromDeclaration } from "@cohub/protocol/model-usage";
import { GenerationValidationError } from "@neta-art/generation";
import {
  admitGenerations,
  GenerationBillingUnavailableError,
  GenerationPricingUnavailableError,
  releaseGenerationAdmission,
  type GenerationAdmission,
} from "../generation-billing.js";
import { enqueueTask } from "../tasks.js";
import { loadGenerationDeclaration } from "./declarations.js";
import { createGenerationEstimate } from "./estimate.js";
import { resolveOutputReferences } from "./output-references.js";
import { resolveGenerationRequestParameters } from "./schema.js";
import { gateGeneration, releaseGenerationGate, type GenerationGateInput } from "./gate.js";

const logger = createLogger({ serviceName: "cohub-api" });

export class GenerationRequestError extends Error {
  constructor(readonly status: 400 | 404 | 503, readonly code: string, message: string) {
    super(message);
    this.name = "GenerationRequestError";
  }
}

export type GenerationRequestInput = {
  userId: string;
  model: string;
  content: GenerationContentBlock[];
  parameters?: Record<string, unknown>;
  meta?: Record<string, unknown>;
};

export async function validateGenerationRequest(input: GenerationRequestInput) {
  const declaration = await loadGenerationDeclaration(input.userId, input.model);
  if (!declaration) throw new GenerationRequestError(404, "generation_model_not_found", `Generation model not found: ${input.model}`);
  try {
    return { declaration, parameters: resolveGenerationRequestParameters(declaration, input) };
  } catch (error) {
    if (error instanceof GenerationValidationError) throw new GenerationRequestError(400, "invalid_generation_input", error.message);
    throw error;
  }
}

type EnqueueGenerationInput = GenerationRequestInput & {
  spaceId: string;
  sessionId?: string | null;
  turnId?: string | null;
  gate?: { caller: GenerationGateInput["caller"] };
} & Pick<GenerationTaskData, "requestSource" | "oauthClientId" | "speech" | "appId" | "attribution">;

export async function enqueueGeneration(input: EnqueueGenerationInput & { taskRunId?: string }): Promise<{
  taskRunId: string;
  billing: BillingAccessDecision;
  hold: GenerationReserveHold | null;
}> {
  const { taskRunIds: [taskRunId], billing, holds: [hold] } = await enqueueGenerations({ ...input, taskRunIds: input.taskRunId ? [input.taskRunId] : undefined });
  if (!taskRunId) throw new GenerationRequestError(503, "generation_queue_unavailable", "Generation queue is temporarily unavailable. Please try again later.");
  return { taskRunId, billing, hold: hold ?? null };
}

export async function enqueueGenerations(input: EnqueueGenerationInput & { count?: number; taskRunIds?: string[] }): Promise<{
  taskRunIds: string[];
  effectiveCount: number;
  billing: BillingAccessDecision;
  holds: GenerationReserveHold[];
}> {
  input = { ...input, content: await resolveOutputReferences(input.userId, input.content) };
  const initial = await validateGenerationRequest(input);
  const count = input.taskRunIds?.length ?? input.count ?? 1;
  const base = {
    ...initial, model: input.model, content: input.content, meta: input.meta, count,
    usageType: resolveGenerationUsageType(initial.declaration.category), provider: initial.declaration.adapter?.type ?? null,
    estimate: createGenerationEstimate({ ...initial, content: input.content, meta: input.meta }),
  };
  const pass = input.gate ? await gateGeneration({
    ...base, parameters: initial.parameters ?? {}, userId: input.userId, spaceId: input.spaceId, sessionId: input.sessionId ?? null,
    requestSource: input.requestSource ?? null, caller: input.gate.caller,
  }) : null;
  const effective = pass?.effective ?? base;
  const { declaration, parameters, usageType, estimate } = effective;
  input = { ...input, model: effective.model, content: effective.content, meta: effective.meta };
  const context = { userId: input.userId, spaceId: input.spaceId, model: input.model };
  const requestedIds = Array.from({ length: effective.count }, (_, i) => input.taskRunIds?.[i] ?? crypto.randomUUID());
  let admissions: GenerationAdmission[];
  try {
    admissions = await admitGenerations({
      taskRunIds: requestedIds,
      userId: input.userId,
      spaceId: input.spaceId,
      sessionId: input.sessionId ?? null,
      turnId: input.turnId ?? null,
      appId: input.appId ?? null,
      model: input.model,
      provider: declaration.adapter?.type ?? null,
      usageType,
      parameters,
      estimate,
    });
  } catch (error) {
    await releaseGenerationGate(pass?.permit ?? null);
    if (error instanceof GenerationPricingUnavailableError) throw new GenerationRequestError(503, "generation_pricing_unavailable", error.message);
    if (error instanceof GenerationBillingUnavailableError) throw new GenerationRequestError(503, "generation_balance_unavailable", error.message);
    throw error;
  }

  const queued = await Promise.all(requestedIds.map(async (taskRunId, index) => {
    const admission = admissions[index] as GenerationAdmission;
    const { hold, pricing } = admission;
    const data: GenerationTaskData = {
      model: input.model,
      category: modelCategoryFromDeclaration(declaration.category),
      content: input.content,
      parameters,
      meta: input.meta,
      requestSource: input.requestSource ?? null,
      ...(input.oauthClientId ? { oauthClientId: input.oauthClientId } : {}),
      ...(input.attribution ? { attribution: input.attribution } : {}),
      pricing,
      ...(hold ? { reserveHold: hold } : {}),
      ...(pass?.quoteUsd == null ? {} : { quoteUsd: pass.quoteUsd / requestedIds.length }),
      ...(input.appId ? { appId: input.appId } : {}),
      ...(input.speech ? { speech: input.speech } : {}),
    };
    try {
      const enqueued = await enqueueTask({
        type: input.speech ? TURN_SPEECH_TASK_TYPE : GENERATION_TASK_TYPE,
        spaceId: input.spaceId,
        sessionId: input.sessionId ?? undefined,
        turnId: input.turnId ?? undefined,
        userId: input.userId,
        data,
      }, { attempts: 1, ...defaultJobRetention, taskRunId });
      return { taskRunId: enqueued.taskRunId, hold };
    } catch (error) {
      await releaseGenerationAdmission({ taskRunId, userId: input.userId, admission }, "enqueue_failed");
      logger.error("[generations] failed to enqueue generation task", { ...context, taskRunId, error });
      return null;
    }
  }));
  const tasks = queued.filter((task) => task !== null);
  if (tasks.length === 0) {
    await releaseGenerationGate(pass?.permit ?? null);
    throw new GenerationRequestError(503, "generation_queue_unavailable", "Generation queue is temporarily unavailable. Please try again later.");
  }
  await pass?.commitState?.();
  return {
    effectiveCount: effective.count,
    taskRunIds: tasks.map((task) => task.taskRunId),
    billing: (admissions[0] as GenerationAdmission).decision,
    holds: tasks.flatMap((task) => (task.hold ? [task.hold] : [])),
  };
}
