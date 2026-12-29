import * as z from "zod";
import type { ContentBlock } from "../core/content.js";
import type { Usage } from "../core/usage.js";
import type { DisplayInfo } from "../display/index.js";
import { contentBlockSchema } from "../core/content-schema.js";
import { harnessArchiveSchema, type HarnessArchive } from "./archive.js";
import { nativeRuntimeEventSchema } from "./native.js";
import { isLocalHarness, LOCAL_HARNESSES, localHarnessSchema, type LocalHarness } from "./harnesses.js";
import { clampThinkingLevel, isModelThinkingLevel, modelThinkingLevelSchema, type ModelThinkingLevel } from "../model/thinking.js";
import { turnRequestsSchema, type RequestMetric } from "../model/metrics.js";
import { usageLimitsSchema } from "../usage-limits.js";
export * from "./archive.js";
export * from "./credential.js";
export * from "./harnesses.js";
export * from "./native.js";
export { TURN_MAX_REQUESTS, type RequestMetric } from "../model/metrics.js";
export {
  fingerprintProjectionTurns,
  isProjectionCompaction,
  isProjectionPendingGeneration,
  projectNativeMessageMeta,
  projectNativeSession,
  serializeProjection,
  trimProjectionTurnsToCompaction,
  projectionContextMessage,
  serializeProjectionRecords,
  type CanonicalProjectionMessage,
  type CanonicalProjectionTurn,
  type NativeProjection,
  type ProjectionCursor,
  type ProjectionInput,
  type ProjectionRecord,
  type ProjectionTarget,
  type ProjectionWarning,
} from "./projection.js";
export { compactionRetainedAnchor, contextToPiMessages, findLatestCompactionIndex, selectRuntimeContextMessages, type ContextProjectionOptions } from "./context.js";

export const RUNTIME_PROTOCOL_VERSION = 1 as const;
export const RUNTIME_MAX_FRAME_BYTES = 32 * 1024 * 1024;
/** One Runtime execution carries at most this many merged inputs and this many input bytes. */
export const RUNTIME_MAX_BATCH_MESSAGES = 64;
export const RUNTIME_MAX_BATCH_INPUT_BYTES = 2 * 1024 * 1024;
export const RUNTIME_RECOVERY_BATCH_SIZE = 64;
export const RUNTIME_CATALOG_REFRESH_CHANNEL = "pubsub:runtime:catalog_refresh";
export const runtimeCatalogRefreshSchema = z.object({ type: z.literal("runtime.catalog.refresh"), spaceId: z.string().uuid(), connectionId: z.string().uuid(), harness: localHarnessSchema });
export type RuntimeCatalogRefresh = z.infer<typeof runtimeCatalogRefreshSchema>;
export const RUNTIME_CHAT_IMPORT_CHANNEL = "pubsub:runtime:chat_import";
export const chatImportFilterSchema = z.object({
  harness: localHarnessSchema.optional(), nativeSessionId: z.string().trim().min(1).max(512).optional(),
}).strict();
export type ChatImportFilter = z.infer<typeof chatImportFilterSchema>;
export const runtimeChatImportSchema = z.object({
  type: z.literal("runtime.chat.import"), spaceId: z.string().uuid(), connectionId: z.string().uuid(), filter: chatImportFilterSchema,
});
export type RuntimeChatImport = z.infer<typeof runtimeChatImportSchema>;
export const chatSyncSchema = z.object({
  harnesses: z.array(localHarnessSchema).max(LOCAL_HARNESSES.length),
  state: z.enum(["scanning", "importing", "watching", "degraded", "unavailable"]),
  files: z.int().nonnegative(), done: z.int().nonnegative(), failed: z.int().nonnegative(),
}).strict();
export type ChatSync = z.infer<typeof chatSyncSchema>;
export const runtimeRegistrationKey = (spaceId: string) => `runtime:space:${spaceId}`;
export const runtimeWorkspaceKey = (spaceId: string) => `runtime:workspace:${spaceId}`;
export const runtimeDisplaysKey = (spaceId: string) => `runtime:displays:${spaceId}`;
export const runtimeHandoffKey = (spaceId: string) => `runtime:handoff:${spaceId}`;
export const RUNTIME_HANDOFF_GRACE_MS = 30_000;
/** A Gateway closes a Turn request it did not forward with this code; it may be sent again as new. */
export const RUNTIME_NOT_FORWARDED_CLOSE = 4425;
export const runtimeWorkspaceSchema = z.object({
  runtimeId: z.string().uuid(),
  connectionId: z.string().uuid(),
  observedAt: z.iso.datetime(),
});
export function runtimeWorkspaceStatus(runtimeId: string | null | undefined, raw: string | null, now = Date.now()): { online: boolean; observedAt: string | null } {
  if (!runtimeId || !raw) return { online: false, observedAt: null };
  try {
    const parsed = runtimeWorkspaceSchema.safeParse(JSON.parse(raw));
    if (parsed.success && parsed.data.runtimeId === runtimeId) {
      const age = now - Date.parse(parsed.data.observedAt);
      return { online: age >= -5000 && age < 60_000, observedAt: parsed.data.observedAt };
    }
  } catch { /* Untrusted telemetry must fail closed. */ }
  return { online: false, observedAt: null };
}

export type RuntimeContextMessage = {
  id: string;
  turnId: string;
  role: "user" | "assistant" | "system";
  content: ContentBlock[];
  provider?: string | null;
  model?: string | null;
  usage?: Usage | null;
  stopReason?: string | null;
  errorMessage?: string | null;
  meta?: Record<string, unknown> | null;
};

export type RuntimeContext = {
  complete?: boolean;
  revision: string;
  throughTurnId: string | null;
  messages: RuntimeContextMessage[];
  archive?: HarnessArchive | null;
  resolvedTurnIds?: string[];
  settledTurnIds?: string[];
};

/** Trace identifiers carried to a local Runtime without carrying credentials. */
export type RuntimeTraceContext = {
  requestId?: string;
  traceId?: string | null;
  spanId?: string | null;
  traceparent?: string | null;
};

export const RUNTIME_MAX_SERVICE_TIERS = 20;
export const runtimeServiceTierIdSchema = z.string().min(1).max(100);
export const runtimeServiceTierSchema = z.object({
  id: runtimeServiceTierIdSchema,
  name: z.string().max(255),
  description: z.string().max(2000).optional(),
});

/**
 * How far a local Turn may act without asking. Absent leaves the Harness's own settings untouched;
 * `inherit` explicitly restores them. Interactive approval is never offered: an unattended Turn refuses.
 */
export const APPROVAL_MODES = ["inherit", "auto", "full_access", "read_only"] as const;
export type ApprovalMode = typeof APPROVAL_MODES[number];
export const approvalModeSchema = z.enum(APPROVAL_MODES);
export const isApprovalMode = (value: unknown): value is ApprovalMode => (APPROVAL_MODES as readonly unknown[]).includes(value);

const perHarness = <T extends z.ZodType>(value: T) => z.record(z.string().max(32), value)
  .refine((map) => Object.keys(map).length <= 16, "Too many Harnesses")
  .transform((map) => Object.fromEntries(Object.entries(map).filter(([harness]) => isLocalHarness(harness))) as Partial<Record<LocalHarness, z.output<T>>>);

export const harnessCommandSchema = z.object({
  name: z.string().min(1).max(100),
  insert: z.string().min(1).max(101),
  description: z.string().max(300).optional(),
  argumentHint: z.string().max(200).optional(),
  source: z.enum(["builtin", "custom", "skill"]),
});
export type HarnessCommand = z.infer<typeof harnessCommandSchema>;
export const harnessCommandsSchema = z.object({
  listed: z.array(harnessCommandSchema).max(500),
  unsupported: z.array(z.string().min(1).max(100)).max(500),
});
export type HarnessCommands = z.infer<typeof harnessCommandsSchema>;

export function leadingCommand(text: string): string | null {
  return /^\s*\/([\w:.-]+)(?=\s|$)/.exec(text)?.[1] ?? null;
}

export const runtimeLimitsSchema = perHarness(z.array(usageLimitsSchema).max(8));
export type RuntimeLimits = z.infer<typeof runtimeLimitsSchema>;

export const runtimeCapabilitiesSchema = z.object({
  harnesses: z.array(localHarnessSchema).max(LOCAL_HARNESSES.length),
  /** Approval modes each Harness enforces. Unknown Harnesses and modes are dropped, not rejected. */
  approvalModes: perHarness(z.array(z.string().max(32)).max(16).transform((modes) => [...new Set(modes.filter(isApprovalMode))]))
    .optional().catch(undefined),
  commands: perHarness(harnessCommandsSchema).optional().catch(undefined),
  models: z.array(z.object({
    harness: localHarnessSchema,
    provider: z.string().max(100),
    id: z.string().min(1).max(255),
    name: z.string().max(255),
    /** The model the Harness runs when none is requested; at most one per Harness. */
    isDefault: z.boolean().optional(),
    reasoning: z.boolean().optional(),
    // Levels this build does not know are dropped rather than rejecting the Runtime that names them.
    defaultThinkingLevel: modelThinkingLevelSchema.optional().catch(undefined),
    thinkingLevelMap: z.record(z.string().max(32), z.string().max(100).nullable())
      .refine((map) => Object.keys(map).length <= 32, "Too many thinking levels")
      .transform((map) => Object.fromEntries(Object.entries(map).filter(([level]) => isModelThinkingLevel(level))) as Partial<Record<ModelThinkingLevel, string | null>>)
      .optional(),
    /** Selectable service (speed) tiers; `id` is the Harness's own request value. */
    serviceTiers: z.array(runtimeServiceTierSchema).max(RUNTIME_MAX_SERVICE_TIERS).optional(),
    defaultServiceTier: runtimeServiceTierIdSchema.optional(),
  })).max(2000),
});
export type RuntimeCapabilities = z.infer<typeof runtimeCapabilitiesSchema>;
export type RuntimeModel = RuntimeCapabilities["models"][number];

/** Levels every Gateway accepts in `runtime.hello`; later levels reach the registration through `runtime.capabilities`. */
const RUNTIME_HELLO_THINKING_LEVELS: ReadonlySet<string> = new Set(["off", "minimal", "low", "medium", "high", "xhigh", "max"]);

export function runtimeHelloCapabilities(capabilities: RuntimeCapabilities): RuntimeCapabilities {
  return {
    ...capabilities,
    models: capabilities.models.map(({ defaultThinkingLevel, thinkingLevelMap, ...model }) => ({
      ...model,
      ...(defaultThinkingLevel && RUNTIME_HELLO_THINKING_LEVELS.has(defaultThinkingLevel) ? { defaultThinkingLevel } : {}),
      ...(thinkingLevelMap ? { thinkingLevelMap: Object.fromEntries(Object.entries(thinkingLevelMap).filter(([level]) => RUNTIME_HELLO_THINKING_LEVELS.has(level))) } : {}),
    })),
  };
}

/** Like Cloud, a model that declares its reasoning runs the nearest level it supports; otherwise the Harness decides. */
export function resolveRuntimeThinkingLevel(model: RuntimeModel | undefined, requested: string | null | undefined): string | null | undefined {
  const declared = model && (model.reasoning !== undefined || model.thinkingLevelMap !== undefined);
  return declared && isModelThinkingLevel(requested) ? clampThinkingLevel(model, requested) : requested;
}

export const supportsApprovalMode = (capabilities: RuntimeCapabilities | null | undefined, harness: LocalHarness, mode: ApprovalMode) =>
  capabilities?.approvalModes?.[harness]?.includes(mode) === true;

/** Explicitly the standard tier, overriding a default (such as Codex `service_tier`) that is faster. */
export const STANDARD_SERVICE_TIER = "default";

/** A tier the model does not declare is dropped: the Harness then runs its own default. */
export function resolveRuntimeServiceTier(model: RuntimeModel | undefined, requested: string | null | undefined): string | undefined {
  if (!requested || !model?.serviceTiers?.length) return undefined;
  return requested === STANDARD_SERVICE_TIER || model.serviceTiers.some((tier) => tier.id === requested) ? requested : undefined;
}

/** The requested model, or the Harness default when none is requested. */
export function findRuntimeModel(capabilities: RuntimeCapabilities, input: { harness: LocalHarness; model?: string | null; provider?: string | null }): RuntimeModel | undefined {
  return capabilities.models.find((model) => model.harness === input.harness && (input.model
    ? model.id === input.model && (!input.provider || model.provider === input.provider)
    : model.isDefault === true));
}
export const runtimePendingExecutionSchema = z.object({
  sessionId: z.string().uuid(),
  turnId: z.string().uuid(),
  harness: localHarnessSchema,
}).strict();
export type RuntimePendingExecution = z.infer<typeof runtimePendingExecutionSchema>;
export const runtimeClientSchema = z.object({
  name: z.string().min(1).max(32),
  version: z.string().min(1).max(64),
  catalogRefresh: z.literal(true).optional(),
  taskStop: z.literal(true).optional(),
  /** Resumes a Turn from what the server persisted, and understands `turn.committed`, `turn.detach` and `runtime.turn.settled`. */
  durableDelivery: z.literal(true).optional(),
});
export type RuntimeClient = z.infer<typeof runtimeClientSchema>;

export const runtimeRegistrationSchema = z.object({
  connectionId: z.string().uuid(),
  runtimeId: z.string().uuid().optional(),
  endpoint: z.url({ protocol: /^wss?$/ }),
  ownerUserId: z.string().min(1),
  capabilities: runtimeCapabilitiesSchema,
  client: runtimeClientSchema.optional(),
  limits: runtimeLimitsSchema.optional().catch(undefined),
  chatSync: chatSyncSchema.optional().catch(undefined),
});
export type RuntimeRegistration = z.infer<typeof runtimeRegistrationSchema>;

export function parseRuntimeRegistration(raw: string): RuntimeRegistration | null {
  try { return runtimeRegistrationSchema.parse(JSON.parse(raw)); }
  catch { return null; }
}

/** Control frames a Gateway accepts beyond the base protocol; older Gateways omit the list. */
export const RUNTIME_CONTROL_FEATURES = ["capabilities", "approvals", "approvalScopes", "nativeMessages", "handoff", "limits", "nativeTriggers", "nativeTasks", "nativeRequests", "asks", "turnRunning", "chatSync"] as const;
export const runtimeReadySchema = z.object({ type: z.literal("runtime.ready"), connectionId: z.string().uuid(), features: z.array(z.string()).optional() });

export type RuntimeExecutionIdentity = { spaceId: string; sessionId: string; turnId: string; harness: LocalHarness };

const runtimeTraceContextSchema = z.object({
  requestId: z.string().regex(/^[a-zA-Z0-9._:-]{1,128}$/).optional(),
  traceId: z.string().regex(/^[0-9a-f]{32}$/i).nullable().optional(),
  spanId: z.string().regex(/^[0-9a-f]{16}$/i).nullable().optional(),
  traceparent: z.string().regex(/^[0-9a-f]{2}-[0-9a-f]{32}-[0-9a-f]{16}-[0-9a-f]{2}$/i).nullable().optional(),
}).strict();

export type RuntimeRecoveryState = { state: "executing" | "attention" | "confirmed_stopped"; ownerUserId?: string | null; resolvedBy?: string; resolvedAt?: string; reason?: string; detectedAt?: string };
export const fileWatcherStatusSchema = z.object({
  backend: z.enum(["fsevents", "readdcw", "fsnotify", "scan", "none"]),
  state: z.enum(["running", "degraded", "unavailable"]),
  reason: z.enum(["polling", "watch_error", "start_failed", "coverage_incomplete", "root_changed"]).optional(),
  observedAt: z.iso.datetime(),
});
export type RuntimeStatus = {
  kind: "cloud" | "local"; online: boolean; runtimeId?: string | null; capabilities: RuntimeCapabilities | null;
  client?: RuntimeClient | null;
  fileWatcher: z.infer<typeof fileWatcherStatusSchema> | null;
  displays?: DisplayInfo[] | null;
  limits?: RuntimeLimits | null;
  /** Authoritative file-bridge lease; absent on older servers. */
  workspace?: { online: boolean; observedAt: string | null };
  /** Set when a paired machine serves the Space. Its name and folder are in `machines.list()`. */
  machine?: { os: string; online: boolean; chatSync?: ChatSync };
  observedAt?: string;
};
export type RuntimeSessionRecoveryStatus = {
  pending: boolean;
  revision: string;
  turnId: string | null;
  harness: LocalHarness | null;
  canManage: boolean;
};
export const runtimeStopConfirmationSchema = z.object({ expectedTurnId: z.string().uuid(), revision: z.string().min(1), confirmed: z.literal(true) }).strict();
export type RuntimeStopConfirmation = z.infer<typeof runtimeStopConfirmationSchema>;
/** Error code of a stop the user must confirm instead: Cohub cannot reach the run. */
export const NATIVE_STOP_CONFIRMATION_REQUIRED = "native_stop_confirmation_required";

export type RuntimeTurnUserMessage = {
  turnId: string;
  userMessageId: string;
  userId: string | null;
  content: ContentBlock[];
};

export type RuntimeTurnInput = {
  spaceId: string;
  sessionId: string;
  turnId: string;
  userMessageId: string;
  harness: LocalHarness;
  /** Ordered claim inputs. The final message owns execution, streaming and archival. */
  messages: RuntimeTurnUserMessage[];
  context: RuntimeContext;
  provider?: string | null;
  model?: string | null;
  thinkingLevel?: string | null;
  approvalMode?: ApprovalMode;
  /** Service tier for this Turn only; absent runs the Harness default. */
  serviceTier?: string | null;
  requestId?: string | null;
  traceContext?: RuntimeTraceContext;
  accessMode: "read_only" | "full_access";
};

export type RuntimeMessage = {
  ordinal: number;
  content: ContentBlock[];
  provider?: string | null;
  host?: string | null;
  model?: string | null;
  usage?: Usage | null;
  stopReason?: string | null;
  errorMessage?: string | null;
  /** The harness refused the Turn for its account's usage or rate limit; `resetAt` when it said. */
  usageLimit?: { resetAt: string | null } | null;
};

export type RuntimeExecutionEvent =
  | { type: "message.start"; ordinal: number }
  | { type: "text.delta"; ordinal: number; index: number; kind: "text" | "thinking"; delta: string }
  | { type: "content.replace"; ordinal: number; content: ContentBlock[] }
  | { type: "message.commit"; message: RuntimeMessage }
  | { type: "turn.end"; message: RuntimeMessage; archive?: HarnessArchive | null; resume: "native" | "restored" | "handoff" | "new"; requests?: RequestMetric[] }
  | { type: "context.required"; pendingTurnIds?: string[] }
  | { type: "turn.acknowledged" }
  /** Answers `turn.recover` while the Turn still runs; its result follows. Sent only to a Gateway with `turnRunning`. */
  | { type: "turn.running" }
  | { type: "turn.error"; message: string; uncertain?: boolean; notStarted?: boolean };

const id = z.string().uuid();
const ordinal = z.number().int().min(0).max(100_000);
const content = z.array(contentBlockSchema).max(100_000);
const count = z.number().finite().nonnegative().optional();
const usageSchema = z.object({ input: count, output: count, cacheRead: count, cacheWrite: count, totalTokens: count, contextTokens: count, contextWindow: count,
  cost: z.object({ input: count, output: count, cacheRead: count, cacheWrite: count, total: count }).nullable().optional(),
});
const runtimeMessageSchema = z.object({
  ordinal,
  content,
  provider: z.string().nullable().optional(),
  host: z.string().max(255).nullable().optional(),
  model: z.string().nullable().optional(),
  usage: usageSchema.nullable().optional(),
  stopReason: z.string().max(64).nullable().optional(),
  errorMessage: z.string().max(16_384).nullable().optional(),
  usageLimit: z.object({ resetAt: z.string().datetime().nullable() }).nullable().optional(),
});
export const runtimeEventSchema = z.discriminatedUnion("type", [
  z.object({ type: z.literal("message.start"), ordinal }),
  z.object({ type: z.literal("text.delta"), ordinal, index: ordinal, kind: z.enum(["text", "thinking"]), delta: z.string() }),
  z.object({ type: z.literal("content.replace"), ordinal, content }),
  z.object({ type: z.literal("message.commit"), message: runtimeMessageSchema }),
  z.object({ type: z.literal("turn.end"), message: runtimeMessageSchema, archive: harnessArchiveSchema.nullable().optional(), resume: z.enum(["native", "restored", "handoff", "new"]), requests: turnRequestsSchema }),
  z.object({ type: z.literal("context.required"), pendingTurnIds: z.array(id).max(LOCAL_HARNESSES.length).optional() }),
  z.object({ type: z.literal("turn.acknowledged") }),
  z.object({ type: z.literal("turn.running") }),
  z.object({ type: z.literal("turn.error"), message: z.string().max(16_384), uncertain: z.boolean().optional(), notStarted: z.boolean().optional() }),
]);
export const runtimeClientFrameSchema = z.discriminatedUnion("type", [
  z.object({ type: z.literal("runtime.hello"), version: z.literal(RUNTIME_PROTOCOL_VERSION), spaceId: id, token: z.string().min(1).max(16_384), capabilities: runtimeCapabilitiesSchema, client: runtimeClientSchema.optional() }).strict(),
  /** A changed catalog replaces the registered one without reconnecting. */
  z.object({ type: z.literal("runtime.capabilities"), capabilities: runtimeCapabilitiesSchema }).strict(),
  z.object({ type: z.literal("runtime.chat.sync"), chatSync: chatSyncSchema }).strict(),
  z.object({ type: z.literal("runtime.limits"), limits: runtimeLimitsSchema }).strict(),
  z.object({ type: z.literal("runtime.recovery"), executions: z.array(runtimePendingExecutionSchema).min(1).max(RUNTIME_RECOVERY_BATCH_SIZE) }).strict(),
  z.object({ type: z.literal("runtime.heartbeat") }),
  z.object({ type: z.literal("runtime.handoff") }).strict(),
  z.object({ type: z.literal("runtime.auth"), token: z.string().min(1).max(16_384) }),
  z.object({ type: z.literal("runtime.event"), requestId: id, event: runtimeEventSchema }),
  z.object({ type: z.literal("runtime.native"), requestId: id, event: nativeRuntimeEventSchema }),
]);
export type RuntimeClientFrame = z.infer<typeof runtimeClientFrameSchema>;
export const runtimeNativeResultSchema = z.object({ type: z.literal("runtime.native.result"), requestId: id, result: z.unknown(), error: z.string().optional() }).strict();

const runtimeContextSchema = z.object({ complete: z.boolean().optional(), revision: z.string(), throughTurnId: id.nullable(), messages: z.array(z.object({
  id: z.string(), turnId: id, role: z.enum(["user", "assistant", "system"]), content,
  provider: z.string().nullable().optional(), model: z.string().nullable().optional(), usage: usageSchema.nullable().optional(),
  stopReason: z.string().nullable().optional(), errorMessage: z.string().nullable().optional(), meta: z.record(z.string(), z.unknown()).nullable().optional(),
})), archive: harnessArchiveSchema.nullable().optional(), resolvedTurnIds: z.array(id).max(LOCAL_HARNESSES.length).optional(), settledTurnIds: z.array(id).max(LOCAL_HARNESSES.length).optional() });

/** Ordinals of the Turn's messages the server already holds. Present only when it also confirms each later one with `turn.committed`. */
const persistedOrdinals = z.array(ordinal).max(100_000).optional();

export const runtimeCommandSchema = z.discriminatedUnion("type", [
  z.object({ type: z.literal("turn.recover"), requestId: id, persistedOrdinals, execution: z.object({ spaceId: id, sessionId: id, turnId: id, harness: localHarnessSchema }), traceContext: runtimeTraceContextSchema.optional() }),
  z.object({ type: z.literal("turn.start"), requestId: id, resumeOnly: z.boolean().optional(), persistedOrdinals, input: z.object({
    spaceId: id, sessionId: id, turnId: id, userMessageId: id, harness: localHarnessSchema,
    messages: z.array(z.object({ turnId: id, userMessageId: id, userId: z.string().nullable(), content })).min(1).max(RUNTIME_MAX_BATCH_MESSAGES),
    context: runtimeContextSchema,
    provider: z.string().nullable().optional(), model: z.string().nullable().optional(), thinkingLevel: z.string().nullable().optional(),
    approvalMode: approvalModeSchema.optional(), serviceTier: runtimeServiceTierIdSchema.nullable().optional(),
    requestId: z.string().regex(/^[a-zA-Z0-9._:-]{1,128}$/).nullable().optional(),
    traceContext: runtimeTraceContextSchema.optional(),
    accessMode: z.enum(["read_only", "full_access"]),
  }).refine((input) => {
    const owner = input.messages.at(-1);
    return owner?.turnId === input.turnId && owner.userMessageId === input.userMessageId
      && new Set(input.messages.map((message) => message.turnId)).size === input.messages.length
      && new Set(input.messages.map((message) => message.userMessageId)).size === input.messages.length;
  }, "Runtime batch owner or message identity mismatch") }),
  z.object({ type: z.literal("session.context"), requestId: id, context: runtimeContextSchema }),
  z.object({ type: z.literal("turn.abort"), requestId: id }),
  z.object({ type: z.literal("turn.detach"), requestId: id }),
  z.object({ type: z.literal("turn.committed"), requestId: id, ordinal }),
  z.object({ type: z.literal("turn.ack"), requestId: id, revision: z.string(), turnId: id }),
]);
export type RuntimeCommand = z.infer<typeof runtimeCommandSchema>;
