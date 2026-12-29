import { BillingAccessBlockedError, serializeBillingWarning } from "@cohub/billing";
import { Hono, type Context } from "hono";
import { resolveGenerationUsageType } from "@cohub/billing";
import { GENERATION_TASK_TYPE, type CreateGenerationTaskResponse, type EstimateGenerationResponse } from "@cohub/protocol/generation";
import { createLogger } from "@cohub/infra/logging";
import { GenerationValidationError } from "@neta-art/generation";
import { ASK_CHANGE_EXECUTION_SOURCE } from "@cohub/protocol";
import { useAuth, authzDenied, getAppSessionAppId, getExecutionPrincipal } from "../lib/middleware.js";
import { billingBlockedResponse } from "../lib/billing-blocked.js";
import { hasPermission } from "../permissions.js";
import { enqueueGenerations, GenerationRequestError } from "../generations/enqueue.js";
import { loadGenerationDeclaration } from "../generations/declarations.js";
import { estimateContent, estimateGenerationUsd } from "../generations/estimate.js";
import { createGenerationTaskRequestSchema, estimateGenerationRequestSchema, resolveGenerationRequestParameters } from "../generations/schema.js";
import { quoteGeneration } from "../generation-billing.js";
import { getSpaceSessionById } from "../space-sessions.js";
import { getSessionTurnById } from "../session-turns.js";
import type { RequestSource } from "@cohub/protocol/provenance";
import { getRequestOAuthClientId, getRequestSource } from "../lib/request-source.js";
import { getRequestAttribution } from "../lib/request-attribution.js";
import { readCallerTurn } from "../caller-turn.js";
import { GenerationGateError } from "../generations/gate.js";

const router = new Hono();
const logger = createLogger({ serviceName: "cohub-api" });

type ErrorStatus = 400 | 401 | 402 | 403 | 404 | 409 | 413 | 422 | 500 | 502 | 503;

function generationError(c: Context, status: ErrorStatus, code: string, message: string, details?: unknown) {
  return c.json({ code, message, ...(details === undefined ? {} : { details }) }, status);
}

function zodDetails(error: { issues: Array<{ path: PropertyKey[]; message: string }> }) {
  return error.issues.map((issue) => ({
    path: issue.path.map(String).join("."),
    message: issue.message,
  }));
}

async function runtimeTurnId(sessionId: string | null, source: RequestSource | null) {
  if (!sessionId || !source?.turnId || source.sessionId !== sessionId) return null;
  const turn = await getSessionTurnById(sessionId, source.turnId);
  const own = turn && (turn.sourceSessionId ?? turn.sessionId) === sessionId;
  return own && turn.executionKind !== "direct_generation" ? source.turnId : null;
}

router.post("/", async (c) => {
  const user = useAuth(c);
  if (user instanceof Response) return user;
  const parsed = createGenerationTaskRequestSchema.safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) {
    return generationError(c, 400, "invalid_generation_request", "Invalid generation request.", zodDetails(parsed.error));
  }

  const request = parsed.data;
  if (!(await hasPermission(user, "generation.create", { spaceId: request.spaceId }))) return authzDenied(c);

  const sessionId = request.sessionId?.trim() || null;
  const requestedTurnId = request.turnId?.trim() || null;
  const source = getRequestSource(c);
  if (sessionId) {
    const session = await getSpaceSessionById(sessionId);
    if (!session || session.spaceId !== request.spaceId) {
      return generationError(c, 404, "generation_session_not_found", "Generation session not found in this space.");
    }
    if (!(await hasPermission(user, "session.view", { spaceId: request.spaceId, sessionId }))) return authzDenied(c);
  }
  if (requestedTurnId) {
    if (!sessionId) {
      return generationError(c, 400, "generation_session_required", "sessionId is required when turnId is provided.");
    }
    const turn = await getSessionTurnById(sessionId, requestedTurnId);
    if (!turn) {
      return generationError(c, 404, "generation_turn_not_found", "Generation turn not found in this session.");
    }
  }
  const turnId = requestedTurnId ?? await runtimeTurnId(sessionId, source);

  try {
    const { taskRunIds, effectiveCount, billing, holds } = await enqueueGenerations({
      userId: user.uuid,
      spaceId: request.spaceId,
      sessionId,
      turnId,
      appId: getAppSessionAppId(c, request.spaceId),
      model: request.model,
      content: request.content,
      parameters: request.parameters,
      meta: request.meta,
      count: request.count,
      requestSource: source,
      oauthClientId: getRequestOAuthClientId(c),
      attribution: getRequestAttribution(c),
      gate: { caller: sessionId ? await readCallerTurn(c, sessionId) : null },
    });
    const reserved = Number(holds.reduce((total, hold) => total + hold.amountUsd, 0).toFixed(6));
    return c.json({
      taskRunId: taskRunIds[0] as string,
      taskRunIds,
      ...(effectiveCount !== (request.count ?? 1) ? { effectiveCount } : {}),
      taskType: GENERATION_TASK_TYPE,
      status: "pending",
      billing: serializeBillingWarning(billing),
      ...(holds.length > 0 ? { reservation: { amountUsd: reserved, status: "held" as const } } : {}),
    } satisfies CreateGenerationTaskResponse, 202);
  } catch (error) {
    if (error instanceof BillingAccessBlockedError) return billingBlockedResponse(c, error);
    if (error instanceof GenerationRequestError) return generationError(c, error.status, error.code, error.message);
    if (error instanceof GenerationGateError) return c.json({ code: error.code, message: error.message, ...(error.ask ? { ask: error.ask } : {}) }, error.status);
    throw error;
  }
});

router.post("/estimate", async (c) => {
  const user = useAuth(c);
  if (user instanceof Response) return user;
  const parsed = estimateGenerationRequestSchema.safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) {
    return generationError(c, 400, "invalid_generation_request", "Invalid generation estimate request.", zodDetails(parsed.error));
  }
  const request = parsed.data;
  const execution = getExecutionPrincipal(c);
  if (execution?.source === ASK_CHANGE_EXECUTION_SOURCE && execution.spaceId !== request.spaceId) return authzDenied(c);
  if (!(await hasPermission(user, "generation.create", { spaceId: request.spaceId }))) return authzDenied(c);

  const declaration = await loadGenerationDeclaration(user.uuid, request.model);
  if (!declaration) return generationError(c, 404, "generation_model_not_found", `Generation model not found: ${request.model}`);
  const content = estimateContent(declaration, request.content ?? [], request.parameters);
  let parameters: Record<string, unknown> | undefined;
  try {
    parameters = resolveGenerationRequestParameters(declaration, { model: request.model, content, parameters: request.parameters, meta: request.meta });
  } catch (error) {
    if (error instanceof GenerationValidationError) return generationError(c, 400, "invalid_generation_input", error.message);
    throw error;
  }

  const officialUsd = await estimateGenerationUsd({ declaration, content, parameters, meta: request.meta });
  if (officialUsd === null) return c.json({ amountUsd: null, listAmountUsd: null } satisfies EstimateGenerationResponse);
  try {
    const quote = await quoteGeneration({
      userId: user.uuid,
      model: request.model,
      provider: declaration.adapter?.type ?? null,
      usageType: resolveGenerationUsageType(declaration.category),
      parameters,
      count: request.count ?? 1,
      officialUsd,
      withQuota: true,
    });
    return c.json(quote satisfies EstimateGenerationResponse);
  } catch (error) {
    logger.error("[generations] failed to price an estimate", { userId: user.uuid, model: request.model, error });
    return generationError(c, 503, "generation_pricing_unavailable", "Generation pricing is temporarily unavailable. Please try again later.");
  }
});

export default router;
