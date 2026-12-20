import { createLogger } from "@cohub/infra/logging";
import { Hono, type Context } from "hono";
import * as z from "zod";
import { BillingAccessBlockedError, serializeBillingBlocked } from "@cohub/billing";
import { spaceWalletBilling } from "../../space-wallet-billing.js";
import { attachSandboxPublicEndpoints } from "../../sandbox-public-network.js";
import type {
  PersistMessageInput,
  UpdateSessionInfoInput,
} from "@cohub/protocol/model";
import type { ContentBlock } from "@cohub/protocol/core";
import { isModelThinkingLevel, MODEL_THINKING_LEVELS } from "@cohub/protocol";
import type { ApprovalMode, HarnessKind } from "@cohub/protocol/runtime";
import {
  getSpaceById,
  getSpaceSessionById,
  persistMessageNode,
  updateSpaceSessionInfo,
  updateSpaceStatus,
  SandboxNotReadyError,
} from "../../space-sessions.js";
import { abortSessionTurn, failSessionTurn, interruptSessionTurn } from "../../session-turns.js";
import { hasPermission } from "../../permissions.js";
import { isAccountDeactivated } from "../../account-deactivation.js";
import { dispatchTurnFinalized, dispatchTurnUpdated } from "../../session-output.js";
import { openVoiceCall, readVoiceCallTurn, recordVoiceCallTurn, recordVoiceCallUsage, VoiceCallError } from "../../session-voice.js";
import { resolveInternalCaller } from "../../internal-caller.js";
import { normalizeUsageAttribution } from "@cohub/protocol/model-usage";
import { submitSessionPrompt, type PromptAccessMode, type SubmitSessionPromptContext } from "../../session-prompts.js";
import { hostPromptImages } from "../../session-images.js";
import { normalizeContentBlocks } from "@cohub/core/content/normalize";
import { HarnessUnavailableError, InvalidPromptError, ModelUnavailableError, parsePromptEnv, PromptBlockedError, PromptEnvValidationError, PromptHeldError } from "@cohub/core/sessions";
import { mergePromptContextAuth, promptAuthContextFromAppSession } from "../../prompt-auth-context.js";
import { getSpaceSandboxBySpaceId, updateSpaceSandbox, recoverSpaceSandbox } from "../../space-sandboxes.js";
import { isSandboxReportTokenValid } from "../../crypto.js";
import { sandboxWsEndpoint } from "@cohub/sandbox-client";
import { k8sCoreApi } from "../../k8s.js";
import { sessionsNamespace } from "../../config.js";
import { getSandboxBootstrapGate, normalizeSandboxLifecycleStatus, normalizeSandboxRuntimeStatus } from "@cohub/sandbox-controller";
import { sandboxSetupInfoSchema } from "@cohub/protocol/sandbox";
import { dispatchSpaceListChanged } from "../../space-list-events.js";
import {
  ensureInternalRequest,
  getRequestRemoteAddress,
  isPrivateNetworkAddress,
  requireValidId,
} from "../../lib/middleware.js";


const logger = createLogger({ serviceName: "cohub-api" });
const ALLOWED_SANDBOX_META_KEYS = new Set([
  "workspaceDir",
  "sandboxId",
  "lastProvisionedAt",
  "lastStatus",
  "lastError",
  "podName",
  "podIp",
  "wsEndpoint",
  "hostname",
  "imageVersion",
  "startedAt",
  "errorClass",
  "requiresPodRecreate",
  "mountPath",
  "recoverySource",
]);

function sanitizeSandboxMeta(input: Record<string, unknown> | null | undefined) {
  if (!input) return null;
  const output: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(input)) {
    if (!ALLOWED_SANDBOX_META_KEYS.has(key)) continue;
    if (
      value === null ||
      typeof value === "string" ||
      typeof value === "number" ||
      typeof value === "boolean"
    ) {
      output[key] = value;
    }
  }
  const setup = sandboxSetupInfoSchema.safeParse(input.setup);
  if (setup.success) output.setup = setup.data;
  return Object.keys(output).length > 0 ? output : null;
}

const router = new Hono();

// GET /internal/spaces/:id
router.get("/:id", async (c) => {
  const forbidden = ensureInternalRequest(c);
  if (forbidden) return forbidden;

  const spaceId = c.req.param("id");
  if (!requireValidId(spaceId)) return c.json({ message: "space not found" }, 404);
  const space = await getSpaceById(spaceId);
  if (!space) return c.json({ message: "space not found" }, 404);

  return c.json({
    space: {
      id: space.id,
      userUuid: space.userUuid,
      name: space.name,
      meta: space.meta,
    },
  });
});

// POST /internal/spaces/:id/status
router.post("/:id/status", async (c) => {
  const forbidden = ensureInternalRequest(c);
  if (forbidden) return forbidden;

  const spaceId = c.req.param("id");
  if (!requireValidId(spaceId)) return c.json({ message: "space not found" }, 404);
  const space = await getSpaceById(spaceId);
  if (!space) return c.json({ message: "space not found" }, 404);

  const body = await c.req.json<{ status?: string; meta?: Record<string, unknown> | null }>().catch(() => null);
  if (!body?.status) return c.json({ message: "status is required" }, 400);

  await updateSpaceStatus(spaceId, body.status);

  const safeMeta = sanitizeSandboxMeta(body.meta);
  if (safeMeta) {
    try {
      const sandbox = await getSpaceSandboxBySpaceId(spaceId);
      await updateSpaceSandbox({
        spaceId,
        meta: {
          ...((sandbox?.meta as Record<string, unknown> | null) ?? {}),
          ...safeMeta,
        },
        lastHeartbeatAt: new Date(),
      });
    } catch (error) {
      logger.warn("[SandboxStatus] failed to persist sandbox meta:", error);
    }
  }

  return c.json({ ok: true });
});

// POST /internal/spaces/:id/sandbox-report
router.post("/:id/sandbox-report", async (c) => {
  const remoteAddress = getRequestRemoteAddress(c);
  if (!isPrivateNetworkAddress(remoteAddress)) return c.json({ message: "forbidden" }, 403);

  const spaceId = c.req.param("id");
  if (!requireValidId(spaceId)) return c.json({ message: "space not found" }, 404);
  const space = await getSpaceById(spaceId);
  if (!space) return c.json({ message: "space not found" }, 404);

  const body = await c
    .req.json<{
      status?: string;
      podName?: string;
      sandboxId?: string;
      meta?: Record<string, unknown> | null;
    }>()
    .catch(() => null);
  if (!body?.status) return c.json({ message: "status is required" }, 400);

  const sandboxReportToken = c.req.header("x-sandbox-report-token")?.trim();
  if (!sandboxReportToken) return c.json({ message: "forbidden" }, 403);

  const sandbox = await getSpaceSandboxBySpaceId(spaceId);
  const sandboxMeta = (sandbox?.meta as Record<string, unknown> | null) ?? null;
  const expectedTokenHash = typeof sandboxMeta?.reportTokenHash === "string" ? sandboxMeta.reportTokenHash : null;
  if (!sandbox || !expectedTokenHash || !isSandboxReportTokenValid(sandboxReportToken, expectedTokenHash)) {
    return c.json({ message: "forbidden" }, 403);
  }

  if (sandbox.provider !== "cloud" || !sandbox.podName) return c.json({ message: "forbidden" }, 403);
  if (body.meta?.setup !== undefined && !sandboxSetupInfoSchema.safeParse(body.meta.setup).success) {
    return c.json({ message: "invalid sandbox setup report" }, 400);
  }
  let pod: Awaited<ReturnType<typeof k8sCoreApi.readNamespacedPod>>;
  try {
    pod = await k8sCoreApi.readNamespacedPod({ name: sandbox.podName, namespace: sessionsNamespace });
  } catch (error) {
    const statusCode = (error as { statusCode?: number; code?: number }).statusCode
      ?? (error as { code?: number }).code;
    if (statusCode === 404) return c.json({ message: "sandbox Pod is not ready" }, 409);
    logger.warn("[SandboxReport] Pod lookup failed", { spaceId, podName: sandbox.podName, statusCode });
    return c.json({ message: "sandbox Pod lookup is temporarily unavailable" }, 503);
  }
  if (pod.metadata?.labels?.["space-id"] !== spaceId || pod.metadata.labels.app !== "agent-sandbox") {
    return c.json({ message: "sandbox instance mismatch" }, 403);
  }
  const podIp = pod.status?.podIP;
  if (!podIp) return c.json({ message: "sandbox Pod IP is not ready" }, 409);
  const safeMeta = sanitizeSandboxMeta({
    ...(body.meta ?? {}),
    podName: sandbox.podName,
    sandboxId: sandbox.podName,
    podIp,
    wsEndpoint: sandboxWsEndpoint(podIp),
  });
  const reportedImageVersion = typeof safeMeta?.imageVersion === "string"
    ? safeMeta.imageVersion.trim() || null
    : null;

  const updatedSandbox = await updateSpaceSandbox({
    spaceId,
    expectedReportTokenHash: expectedTokenHash,
    expectedProvisioningGeneration: typeof sandboxMeta?.provisioningGeneration === "string"
      ? sandboxMeta.provisioningGeneration
      : null,
    status: normalizeSandboxLifecycleStatus(body.status),
    runtimeStatus: normalizeSandboxRuntimeStatus(body.status),
    podName: sandbox.podName,
    reportedImageVersion,
    reportedAt: new Date(),
    lastHeartbeatAt: new Date(),
    meta: {
      ...(sandboxMeta ?? {}),
      ...(safeMeta ?? {}),
    },
  });
  if (!updatedSandbox) return c.json({ message: "sandbox instance changed" }, 403);
  if (safeMeta?.setup && JSON.stringify(sandboxMeta?.setup) !== JSON.stringify(safeMeta.setup)) {
    await dispatchSpaceListChanged(spaceId).catch((error) => logger.warn("[SandboxSetup] failed to publish status change", { spaceId, error }));
  }

  if (safeMeta?.requiresPodRecreate === true && safeMeta.errorClass === "stale_mount") {
    void recoverSpaceSandbox({
      spaceId,
      userUuid: space.userUuid,
      ownerUserUuid: space.userUuid,
      reason: typeof safeMeta.errorClass === "string" ? safeMeta.errorClass : body.status,
      source: "sandbox",
    }).catch((error) => logger.error(`[SandboxRecovery] auto recovery failed spaceId=${spaceId}`, error));
  }

  return c.json({ ok: true, bootstrap: getSandboxBootstrapGate(space.meta) });
});

// POST /internal/spaces/:id/sandbox/recover
router.post("/:id/sandbox/recover", async (c) => {
  const forbidden = ensureInternalRequest(c);
  if (forbidden) return forbidden;

  const spaceId = c.req.param("id");
  if (!requireValidId(spaceId)) return c.json({ message: "space not found" }, 404);
  const space = await getSpaceById(spaceId);
  if (!space) return c.json({ message: "space not found" }, 404);

  const body = (await c.req.json<{ reason?: string; source?: string }>().catch(() => ({}))) as { reason?: string; source?: string };
  try {
    const result = await recoverSpaceSandbox({
      spaceId,
      userUuid: space.userUuid,
      ownerUserUuid: space.userUuid,
      reason: body.reason ?? "recover",
      source: body.source ?? "internal",
      verify: true,
    });
    return c.json(result);
  } catch (error) {
    logger.error("[sandbox] failed to recover sandbox", error);
    return c.json({ ok: false, status: "error", message: "failed to recover sandbox" }, 500);
  }
});


// GET /internal/spaces/:id/sandbox
router.get("/:id/sandbox", async (c) => {
  const forbidden = ensureInternalRequest(c);
  if (forbidden) return forbidden;

  const spaceId = c.req.param("id");
  if (!requireValidId(spaceId)) return c.json({ message: "space not found" }, 404);
  const space = await getSpaceById(spaceId);
  if (!space) return c.json({ message: "space not found" }, 404);

  const sandbox = await getSpaceSandboxBySpaceId(spaceId);
  return c.json({ sandbox: attachSandboxPublicEndpoints(sandbox) });
});

const roundBillingSchema = z.object({
  userId: z.string().min(1), sessionId: z.uuid(), turnId: z.uuid(),
  provider: z.string().min(1), model: z.string().min(1),
});

router.post("/:spaceId/round-billing", async (c) => {
  const forbidden = ensureInternalRequest(c);
  if (forbidden) return forbidden;
  const body = roundBillingSchema.safeParse(await c.req.json().catch(() => null));
  if (!body.success) return c.json({ message: "Invalid billing request" }, 400);
  const decision = await spaceWalletBilling.gate.evaluate({
    ...body.data, spaceId: c.req.param("spaceId"), usageKind: "llm.turn", source: "agent_llm_call",
  });
  if (decision.status === "blocked") return c.json(serializeBillingBlocked(new BillingAccessBlockedError(decision)), 402);
  return c.body(null, 204);
});

// POST /internal/spaces/:spaceId/sessions/:sessionId/info
router.post("/:spaceId/sessions/:sessionId/info", async (c) => {
  const forbidden = ensureInternalRequest(c);
  if (forbidden) return forbidden;

  const spaceId = c.req.param("spaceId");
  const sessionId = c.req.param("sessionId");
  if (!requireValidId(spaceId) || !requireValidId(sessionId)) return c.json({ message: "session not found" }, 404);

  const session = await getSpaceSessionById(sessionId);
  if (!session || session.spaceId !== spaceId) return c.json({ message: "session not found" }, 404);

  const body = await c.req.json<UpdateSessionInfoInput>().catch(() => null);
  if (!body) return c.json({ message: "invalid body" }, 400);

  await updateSpaceSessionInfo({
    spaceId,
    sessionId,
    title: body.title,
    updatedAt: body.updatedAt,
    meta: body.meta,
  });

  return c.json({ ok: true });
});

// POST /internal/spaces/:spaceId/sessions/:sessionId/messages
router.post("/:spaceId/sessions/:sessionId/messages", async (c) => {
  const forbidden = ensureInternalRequest(c);
  if (forbidden) return forbidden;

  const spaceId = c.req.param("spaceId");
  const sessionId = c.req.param("sessionId");
  if (!requireValidId(spaceId) || !requireValidId(sessionId)) return c.json({ message: "session not found" }, 404);

  const session = await getSpaceSessionById(sessionId);
  if (!session || session.spaceId !== spaceId) return c.json({ message: "session not found" }, 404);

  const body = await c
    .req.json<{
      previousMessageId?: string | null;
      anchorUserMessageId?: string | null;
      userId?: string | null;
      idempotencyKey?: string;
      message?: PersistMessageInput["message"] & { id?: string | null };
    }>()
    .catch(() => null);
  if (!body?.idempotencyKey?.trim()) return c.json({ message: "idempotencyKey is required" }, 400);
  if (!body.message || !Array.isArray(body.message.content)) return c.json({ message: "message.content is required" }, 400);

  const messageNode = await persistMessageNode({
    spaceId,
    sessionId,
    previousMessageId: body.previousMessageId ?? null,
    anchorUserMessageId: body.anchorUserMessageId ?? null,
    userId: body.userId ?? null,
    idempotencyKey: body.idempotencyKey,
    message: {
      ...(body.message as PersistMessageInput["message"]),
      id: body.message.id ?? undefined,
      content: body.message.content as never,
    } as PersistMessageInput["message"] & { id?: string },
  });

  return c.json({ ok: true, message: messageNode });
});

const VOICE_CALL_TOKEN_HEADER = "x-cohub-caller-token";
const voiceCallOpenSchema = z.object({ userId: z.string().min(1), sessionId: z.uuid().nullish() });
const voiceCallTurnSchema = z.object({
  userId: z.string().min(1),
  clientMessageId: z.string().min(1).max(255),
  userText: z.string().trim().min(1).max(20_000),
  assistantText: z.string().max(20_000),
  interrupted: z.boolean(),
  startedAt: z.iso.datetime(),
  provider: z.string().min(1).max(100),
  model: z.string().min(1).max(255),
});
const tokenCount = z.number().int().min(0);
const voiceCallUsageSchema = z.object({
  userId: z.string().min(1),
  sessionId: z.uuid().nullish(),
  attribution: z.unknown().optional(),
  provider: z.string().min(1).max(100),
  model: z.string().min(1).max(255),
  usage: z.object({ inputText: tokenCount, inputAudio: tokenCount, inputCached: tokenCount, outputText: tokenCount, outputAudio: tokenCount }),
  failed: z.boolean(),
});

const voiceCallCaller = async (c: Context, userId: string) => {
  const caller = await resolveInternalCaller(userId, c.req.header(VOICE_CALL_TOKEN_HEADER));
  if (!caller) throw new VoiceCallError(401, "App session ended");
  return caller;
};

const voiceCallFailure = (c: Context, error: unknown) => {
  if (error instanceof VoiceCallError) return c.json({ message: error.message }, error.status);
  throw error;
};

// POST /internal/spaces/:spaceId/voice-call
router.post("/:spaceId/voice-call", async (c) => {
  const forbidden = ensureInternalRequest(c);
  if (forbidden) return forbidden;
  const spaceId = c.req.param("spaceId");
  if (!requireValidId(spaceId)) return c.json({ message: "space not found" }, 404);
  const body = voiceCallOpenSchema.safeParse(await c.req.json().catch(() => null));
  if (!body.success) return c.json({ message: "invalid voice call" }, 400);
  try {
    const caller = await voiceCallCaller(c, body.data.userId);
    return c.json(await openVoiceCall({ spaceId, sessionId: body.data.sessionId ?? null, caller }));
  } catch (error) {
    return voiceCallFailure(c, error);
  }
});

// POST /internal/spaces/:spaceId/voice-call/usage
router.post("/:spaceId/voice-call/usage", async (c) => {
  const forbidden = ensureInternalRequest(c);
  if (forbidden) return forbidden;
  const spaceId = c.req.param("spaceId");
  if (!requireValidId(spaceId)) return c.json({ message: "space not found" }, 404);
  const body = voiceCallUsageSchema.safeParse(await c.req.json().catch(() => null));
  if (!body.success) return c.json({ message: "invalid voice call usage" }, 400);
  recordVoiceCallUsage({ ...body.data, spaceId, sessionId: body.data.sessionId ?? null, attribution: normalizeUsageAttribution(body.data.attribution) });
  return c.json({ ok: true });
});

// POST /internal/spaces/:spaceId/sessions/:sessionId/voice-call/turns
router.post("/:spaceId/sessions/:sessionId/voice-call/turns", async (c) => {
  const forbidden = ensureInternalRequest(c);
  if (forbidden) return forbidden;
  const spaceId = c.req.param("spaceId");
  const sessionId = c.req.param("sessionId");
  if (!requireValidId(spaceId) || !requireValidId(sessionId)) return c.json({ message: "session not found" }, 404);
  const body = voiceCallTurnSchema.safeParse(await c.req.json().catch(() => null));
  if (!body.success) return c.json({ message: "invalid voice call turn" }, 400);
  try {
    const { userId, ...turn } = body.data;
    const caller = await voiceCallCaller(c, userId);
    return c.json(await recordVoiceCallTurn({ ...turn, spaceId, sessionId, caller, startedAt: new Date(turn.startedAt) }));
  } catch (error) {
    return voiceCallFailure(c, error);
  }
});

// GET /internal/spaces/:spaceId/sessions/:sessionId/voice-call/turns/:turnId?userId=
router.get("/:spaceId/sessions/:sessionId/voice-call/turns/:turnId", async (c) => {
  const forbidden = ensureInternalRequest(c);
  if (forbidden) return forbidden;
  const { spaceId, sessionId, turnId } = c.req.param();
  if (!requireValidId(spaceId) || !requireValidId(sessionId) || !requireValidId(turnId)) return c.json({ message: "turn not found" }, 404);
  const userId = c.req.query("userId");
  if (!userId) return c.json({ message: "userId is required" }, 400);
  try {
    const caller = await voiceCallCaller(c, userId);
    return c.json(await readVoiceCallTurn({ spaceId, sessionId, turnId, caller }));
  } catch (error) {
    return voiceCallFailure(c, error);
  }
});

// POST /internal/spaces/:spaceId/sessions/:sessionId/turns/:turnId/interrupt
router.post("/:spaceId/sessions/:sessionId/turns/:turnId/interrupt", async (c) => {
  const forbidden = ensureInternalRequest(c);
  if (forbidden) return forbidden;

  const spaceId = c.req.param("spaceId");
  const sessionId = c.req.param("sessionId");
  const turnId = c.req.param("turnId");
  if (!requireValidId(spaceId) || !requireValidId(sessionId) || !requireValidId(turnId)) return c.json({ message: "turn not found" }, 404);

  const session = await getSpaceSessionById(sessionId);
  if (!session || session.spaceId !== spaceId) return c.json({ message: "session not found" }, 404);

  const body = await c.req.json<{ continuedByTurnId?: string | null; interruptedByTurnId?: string | null }>().catch(() => null);
  const continuedByTurnId = body?.continuedByTurnId?.trim() || body?.interruptedByTurnId?.trim();
  if (!continuedByTurnId || !requireValidId(continuedByTurnId)) return c.json({ message: "continuedByTurnId is required" }, 400);

  const result = await interruptSessionTurn({ spaceId, sessionId, turnId, continuedByTurnId });
  if (result.turn?.id && result.changed) {
    if (result.finalized) await dispatchTurnFinalized({ spaceId, sessionId, turn: result.turn }).catch((error) => logger.warn("[SessionTurn] failed to dispatch interrupted turn", error));
    else await dispatchTurnUpdated({ spaceId, sessionId, turn: result.turn }).catch((error) => logger.warn("[SessionTurn] failed to dispatch updated interrupted turn", error));
  }
  return c.json({ ok: true, turn: result.turn });
});

// POST /internal/spaces/:spaceId/sessions/:sessionId/turns/:turnId/abort
router.post("/:spaceId/sessions/:sessionId/turns/:turnId/abort", async (c) => {
  const forbidden = ensureInternalRequest(c);
  if (forbidden) return forbidden;

  const spaceId = c.req.param("spaceId");
  const sessionId = c.req.param("sessionId");
  const turnId = c.req.param("turnId");
  if (!requireValidId(spaceId) || !requireValidId(sessionId) || !requireValidId(turnId)) return c.json({ message: "turn not found" }, 404);

  const session = await getSpaceSessionById(sessionId);
  if (!session || session.spaceId !== spaceId) return c.json({ message: "session not found" }, 404);

  const body = await c.req.json<{ actorUserId?: string | null }>().catch(() => null);
  const result = await abortSessionTurn({
    spaceId,
    sessionId,
    turnId,
    actorUserId: body?.actorUserId ?? null,
  });
  if (result.turn?.id && result.changed) {
    if (result.finalized) await dispatchTurnFinalized({ spaceId, sessionId, turn: result.turn }).catch((error) => logger.warn("[SessionTurn] failed to dispatch aborted turn", error));
    else await dispatchTurnUpdated({ spaceId, sessionId, turn: result.turn }).catch((error) => logger.warn("[SessionTurn] failed to dispatch updated aborted turn", error));
  }
  return c.json({ ok: true, turn: result.turn });
});

// POST /internal/spaces/:spaceId/sessions/:sessionId/turns/:turnId/fail
router.post("/:spaceId/sessions/:sessionId/turns/:turnId/fail", async (c) => {
  const forbidden = ensureInternalRequest(c);
  if (forbidden) return forbidden;

  const spaceId = c.req.param("spaceId");
  const sessionId = c.req.param("sessionId");
  const turnId = c.req.param("turnId");
  if (!requireValidId(spaceId) || !requireValidId(sessionId) || !requireValidId(turnId)) return c.json({ message: "turn not found" }, 404);

  const session = await getSpaceSessionById(sessionId);
  if (!session || session.spaceId !== spaceId) return c.json({ message: "session not found" }, 404);

  const body = await c.req.json<{ errorMessage?: string | null }>().catch(() => null);
  const errorMessage = body?.errorMessage?.trim() || "Agent turn failed.";
  const turn = await failSessionTurn({ sessionId, turnId, errorMessage });
  if (turn) await dispatchTurnFinalized({ spaceId, sessionId, turn }).catch((error) => logger.warn("[SessionTurn] failed to dispatch failed turn", error));
  return c.json({ ok: true, turn });
});

// POST /internal/spaces/:spaceId/sessions/:sessionId/prompt
router.post("/:spaceId/sessions/:sessionId/prompt", async (c) => {
  const forbidden = ensureInternalRequest(c);
  if (forbidden) return forbidden;

  const spaceId = c.req.param("spaceId");
  const sessionId = c.req.param("sessionId");
  if (!requireValidId(spaceId) || !requireValidId(sessionId)) return c.json({ message: "session not found" }, 404);

  const session = await getSpaceSessionById(sessionId);
  if (!session || session.spaceId !== spaceId) return c.json({ message: "session not found" }, 404);

  const body = await c
    .req.json<{
      content: ContentBlock[];
      userId?: string | null;
      authToken?: string | null;
      clientMessageId?: string | null;
      source?: string | null;
      model?: string | null;
      provider?: string | null;
      harness?: HarnessKind | null;
      thinkingLevel?: string | null;
      approvalMode?: ApprovalMode | null;
      serviceTier?: string | null;
      accessMode?: PromptAccessMode | null;
      env?: unknown;
      context?: SubmitSessionPromptContext | null;
    }>()
    .catch(() => null);
  if (!body || !Array.isArray(body.content) || body.content.length === 0) {
    return c.json({ message: "content is required" }, 400);
  }
  const userId = body.userId?.trim();
  if (!userId) return c.json({ message: "userId is required" }, 400);
  if (await isAccountDeactivated(userId)) return c.json({ code: "account_deactivated", message: "This account has been deactivated." }, 403);
  const accessMode = body.accessMode ?? "full_access";
  if (accessMode !== "read_only" && accessMode !== "full_access") {
    return c.json({ message: "accessMode must be one of: read_only, full_access" }, 400);
  }
  const promptThinkingLevel = typeof body.thinkingLevel === "string" && isModelThinkingLevel(body.thinkingLevel.trim()) ? body.thinkingLevel.trim() : body.thinkingLevel === undefined || body.thinkingLevel === null ? undefined : null;
  if (promptThinkingLevel === null) return c.json({ message: `thinkingLevel must be one of: ${MODEL_THINKING_LEVELS.join(", ")}` }, 400);
  const promptPermission = accessMode === "read_only" ? "session.prompt.readonly" : "session.prompt.fullaccess";
  const caller = await resolveInternalCaller(userId, body.authToken);
  if (!caller) return c.json({ message: "App session ended" }, 401);
  const promptAuth = caller.appSession ? await promptAuthContextFromAppSession(caller.appSession, spaceId) : null;
  if (!(await hasPermission(caller.subject, promptPermission, { spaceId, sessionId }))) {
    return c.json({ message: "forbidden" }, 403);
  }
  const clientMessageId = body.clientMessageId?.trim();
  if (!clientMessageId) return c.json({ message: "clientMessageId is required" }, 400);

  let promptEnv: Record<string, string> | null = null;
  try {
    promptEnv = parsePromptEnv(body.env);
  } catch (error) {
    if (error instanceof PromptEnvValidationError) return c.json({ message: error.message }, 400);
    throw error;
  }

  let content: ContentBlock[];
  try {
    content = normalizeContentBlocks(body.content);
  } catch (error) {
    return c.json({ message: error instanceof Error ? error.message : String(error) }, 400);
  }

  try {
    const result = await submitSessionPrompt({
      spaceId,
      sessionId,
      userId,
      clientMessageId,
      content: await hostPromptImages(content, { userUuid: userId, spaceId, sessionId }),
      source: body.source?.trim() || "scheduled_task",
      model: body.model ?? null,
      provider: body.provider ?? null,
      harness: body.harness ?? null,
      thinkingLevel: promptThinkingLevel ?? null,
      approvalMode: body.approvalMode ?? null,
      serviceTier: body.serviceTier ?? null,
      accessMode,
      env: promptEnv,
      context: mergePromptContextAuth(body.context ?? null, promptAuth),
    });
    return c.json({ ok: true, ...result });
  } catch (error) {
    if (error instanceof HarnessUnavailableError) return c.json({ code: error.code, message: error.message }, 503);
    if (error instanceof ModelUnavailableError) {
      return c.json({ code: error.code, message: error.message }, 422);
    }
    if (error instanceof SandboxNotReadyError) return c.json({ message: "sandbox is not ready" }, 503);
    if (error instanceof BillingAccessBlockedError) return c.json(serializeBillingBlocked(error), 402);
    if (error instanceof InvalidPromptError) return c.json({ message: error.message }, 400);
    if (error instanceof PromptBlockedError) return c.json(error.toJSON(), 422);
    if (error instanceof PromptHeldError) return c.json({ mode: "held", askId: error.ask.id, sessionId: error.ask.sessionId, ask: error.ask }, 202);
    throw error as Error;
  }
});

export default router;
