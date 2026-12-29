import { randomUUID } from "node:crypto";
import { setTimeout as delay } from "node:timers/promises";
import { isDeepStrictEqual } from "node:util";
import {
  RUNTIME_MAX_FRAME_BYTES,
  RUNTIME_PROTOCOL_VERSION,
  runtimeChatImportSchema,
  runtimeCatalogRefreshSchema,
  runtimeCapabilitiesSchema,
  runtimeCommandSchema,
  runtimeHelloCapabilities,
  runtimeReadySchema,
  runtimeNativeStopSchema,
  runtimeNativeTaskStopSchema,
  runtimeApprovalDecisionSchema,
  runtimeAskSettledSchema,
  runtimeTurnSettledSchema,
  type RuntimeNativeStop,
  type RuntimeNativeTaskStop,
  type RuntimeApprovalDecision,
  type RuntimeAskSettled,
  type RuntimeCapabilities,
  type RuntimeLimits,
  type RuntimeContext,
  type RuntimeExecutionEvent,
  type LocalHarness,
  type NativeRuntimeEvent,
} from "@neta-art/cohub";
import { describeError } from "../network-error.js";
import { CLI_VERSION } from "../version.js";
import { LiveMessages, TurnDelivery } from "./delivery.js";
import { executeTurn, type Executor, type HarnessResult } from "./native/execution.js";
import type { TurnJournal } from "./native/journal.js";
import { ContextRequiredError, NOT_STARTED, type RecoveredResult } from "./native/results.js";
import { SizeLimitError } from "./native/transcript.js";
import { record } from "./json-rpc.js";
import { array } from "./harnesses/process.js";
import { ProcessCleanupUncertainError } from "./process-group.js";
import {
  serializeDiagnosticError,
  type RuntimeDiagnosticContext,
  type RuntimeDiagnostics,
} from "./diagnostics.js";

const LIMITS_PUBLISH_DELAY_MS = 2_000;
type TurnError = Extract<RuntimeExecutionEvent, { type: "turn.error" }>;
const NOT_STARTED_ERROR: TurnError = { type: "turn.error", notStarted: true, message: "The local harness never received this message; nothing ran" };
const UNAVAILABLE_ERROR: TurnError = { type: "turn.error", uncertain: true, message: "Result unavailable; files retained" };
class ContextUnavailableError extends Error {}

export type Execution = {
  controller: AbortController;
  promise: Promise<void>;
  sessionId: string;
  turnId: string;
  harness: LocalHarness;
  requestId?: string | null;
  traceContext?: RuntimeDiagnosticContext["traceContext"];
  journal: TurnJournal;
  live: LiveMessages;
  delivery: TurnDelivery | null;
  result?: HarnessResult;
  failure?: TurnError;
};

export type RuntimeConnectionOptions = {
  machine?: boolean;
  spaceId: string;
  cwd: string;
  url: string;
  capabilities: RuntimeCapabilities;
  /** Rediscovers the catalog; a change is published to the registration without restarting. */
  refreshCapabilities?: (current: RuntimeCapabilities, harness?: LocalHarness) => Promise<RuntimeCapabilities>;
  capabilitiesRefreshMs?: number;
  token: (forceRefresh?: boolean) => Promise<string>;
  signal: AbortSignal;
  executor: Executor;
  onReady: () => void;
  onDisconnected?: () => void;
  runtimeId?: string;
  diagnostics?: RuntimeDiagnostics;
  leaseConflictTimeoutMs?: number;
  onNativeChannel?: (send: (event: NativeRuntimeEvent) => Promise<unknown>, features: { approvals: boolean; approvalScopes: boolean; asks: boolean; nativeMessages: boolean; nativeTriggers: boolean; nativeTasks: boolean; nativeRequests: boolean }) => void;
  /** The web asked to stop a Turn; one running in a native client is stopped there. */
  onNativeStop?: (stop: RuntimeNativeStop) => void;
  onNativeTaskStop?: (stop: RuntimeNativeTaskStop) => void;
  onApprovalDecision?: (decision: RuntimeApprovalDecision) => void;
  onAskSettled?: (settled: RuntimeAskSettled) => void;
  executions?: Map<string, Execution>;
  handoff?: { prepare: ((commit: () => boolean) => Promise<boolean>) | null };
};

export async function serveRuntime(options: RuntimeConnectionOptions) {
  const runtimeId = options.runtimeId ?? options.diagnostics?.runtimeId ?? randomUUID();
  let backoff = 500;
  let attempt = 0;
  let conflictSince: number | null = null;
  // Executions outlive a single transport so a dropped socket reconnects immediately
  // instead of waiting for in-flight turns to finish.
  const executions = options.executions ?? new Map<string, Execution>();
  const seen = new Set<string>();
  const unstarted = new Map<string, AbortController>();
  const announce: Announce = { current: null };
  const catalog: Catalog = { current: options.capabilities, publish: null };
  const uploads = new AbortController();
  const uploadSignal = AbortSignal.any([options.signal, uploads.signal]);
  const log = (
    level: "debug" | "info" | "warn" | "error",
    event: string,
    data?: Record<string, unknown>,
    context?: RuntimeDiagnosticContext,
  ) => options.diagnostics?.log(level, event, data, context);
  const flush = () => options.executor.archives.flush(uploadSignal).catch((error) => {
    if (!uploadSignal.aborted) {
      log("warn", "archive.flush_failed", { error: serializeDiagnosticError(error) });
      // The diagnostic sink handles terminal presentation and throttling.
    }
  });
  const timer = setInterval(() => {
    void flush();
  }, 10_000);
  let refreshQueue = Promise.resolve();
  const scheduled = new Set<LocalHarness | undefined>();
  const refreshCatalog = (harness?: LocalHarness) => {
    const discover = options.refreshCapabilities;
    if (!discover || scheduled.has(harness) || options.signal.aborted) return;
    scheduled.add(harness);
    refreshQueue = refreshQueue.then(async () => {
      if (options.signal.aborted) return;
      const next = await discover(catalog.current, harness);
      // The Gateway closes a Runtime that sends an invalid frame; an invalid catalog stays local.
      runtimeCapabilitiesSchema.parse(next);
      if (options.signal.aborted || isDeepStrictEqual(next, catalog.current)) return;
      catalog.current = next;
      log("info", "runtime.catalog_changed", { harnesses: next.harnesses, modelCount: next.models.length });
      catalog.publish?.();
    }).catch((error) => {
      log("warn", "runtime.catalog_refresh_failed", { error: serializeDiagnosticError(error) });
    }).finally(() => { scheduled.delete(harness); });
  };
  const catalogTimer = options.refreshCapabilities ? setInterval(() => { void refreshCatalog(); }, options.capabilitiesRefreshMs ?? 60 * 60_000) : undefined;
  void flush();
  log("info", "runtime.started", {
    runtimeId,
    workspace: options.cwd,
    harnesses: options.capabilities.harnesses,
  });

  try {
    while (!options.signal.aborted) {
      attempt += 1;
      let readyAt = 0;
      const connectStartedAt = Date.now();
      let outcome: ConnectOutcome;
      try {
        outcome = await connect({
          ...options,
          runtimeId,
          attempt,
          executions,
          seen,
          unstarted,
          announce,
          catalog,
          refreshCatalog,
          onReady: () => {
            readyAt = Date.now();
            conflictSince = null;
            options.onReady();
            void flush();
          },
        });
      } catch (error) {
        if (options.signal.aborted) return;
        log("warn", "runtime.connection_failed", { error: serializeDiagnosticError(error) });
        outcome = { kind: "retry" };
      }
      options.onDisconnected?.();
      if (options.signal.aborted) return;
      if (outcome.kind === "fatal") throw new Error(`Runtime connection rejected (${[outcome.code, outcome.reason].filter(Boolean).join(" ")}); ${outcome.code === 4403 ? "check Space permissions" : "upgrade the CLI"}`);
      if (readyAt && Date.now() - readyAt >= 60_000) { backoff = 500; attempt = 0; }
      if (outcome.kind === "conflict") {
        conflictSince ??= Date.now();
        if (Date.now() - conflictSince >= (options.leaseConflictTimeoutMs ?? 90_000)) {
          throw new Error("Space is already connected to another Runtime");
        }
      }
      log("debug", "runtime.reconnect_scheduled", {
        attempt: attempt || 1,
        delayMs: backoff,
        outcome: outcome.kind,
        connectedMs: Date.now() - connectStartedAt,
        readyMs: readyAt ? Date.now() - readyAt : null,
        activeExecutions: executions.size,
      });
      await delay(backoff / 2 + Math.random() * backoff / 2, undefined, { signal: options.signal }).catch(() => undefined);
      backoff = Math.min(30_000, backoff * 2);
    }
  } finally {
    clearInterval(catalogTimer);
    for (const execution of executions.values()) execution.controller.abort();
    await Promise.allSettled([...executions.values()].map((entry) => entry.promise));
    clearInterval(timer);
    uploads.abort();
    await flush();
    log("info", "runtime.stopped", { runtimeId });
  }
}

type ConnectOptions = RuntimeConnectionOptions & {
  runtimeId: string;
  attempt: number;
  executions: Map<string, Execution>;
  seen: Set<string>;
  unstarted: Map<string, AbortController>;
  /** Reports a detached execution's saved result on whichever connection is ready when it settles. */
  announce: Announce;
  /** The latest catalog; `publish` brings the ready connection's registration up to date. */
  catalog: Catalog;
  refreshCatalog: (harness: LocalHarness) => void;
};

type Catalog = { current: RuntimeCapabilities; publish: (() => void) | null };

type PendingExecution = { sessionId: string; turnId: string; harness: LocalHarness };
type Announce = { current: ((execution: PendingExecution) => void) | null };
type Attached = PendingExecution & { delivery: TurnDelivery; execution: Execution | null; recovery: boolean };

function withoutReceipts(frame: unknown): unknown {
  const value = record(frame), event = record(value.event);
  if (event.type !== "ingest") return frame;
  const input = record(event.input);
  const turns = array(input.turns).map((turn) => { const entry = record(turn); return entry.result ? { ...entry, result: { ...record(entry.result), requests: undefined } } : turn; });
  return { ...value, event: { ...event, input: { ...input, turns } } };
}

function frameIdentity(frame: unknown) {
  const value = frame as { type?: unknown; requestId?: unknown; event?: { type?: unknown; sessionId?: unknown; turnId?: unknown; input?: { harness?: unknown; nativeSessionId?: unknown; turns?: Array<{ turnId?: unknown }>; sessionId?: unknown; turnId?: unknown } } };
  const event = value?.event;
  const pick = (input: unknown) => typeof input === "string" ? input : undefined;
  return {
    frameType: pick(value?.type),
    requestId: pick(value?.requestId),
    eventType: pick(event?.type),
    sessionId: pick(event?.sessionId) ?? pick(event?.input?.sessionId),
    turnId: pick(event?.turnId) ?? pick(event?.input?.turnId),
    harness: pick(event?.input?.harness),
    nativeSessionId: pick(event?.input?.nativeSessionId),
    turnCount: Array.isArray(event?.input?.turns) ? event.input.turns.length : undefined,
    turnIds: Array.isArray(event?.input?.turns) ? event.input.turns.slice(0, 10).map((turn) => pick(turn?.turnId)).filter(Boolean) : undefined,
  };
}

type ConnectOutcome =
  | { kind: "retry" }
  | { kind: "fatal"; code: number; reason: string }
  | { kind: "conflict" };

function executionContext(
  connectionId: string | null,
  input: {
    sessionId: string;
    turnId: string;
    harness: LocalHarness;
    requestId?: string | null;
    traceContext?: RuntimeDiagnosticContext["traceContext"];
  },
): RuntimeDiagnosticContext {
  return {
    connectionId,
    sessionId: input.sessionId,
    turnId: input.turnId,
    harness: input.harness,
    requestId: input.traceContext?.requestId ?? input.requestId ?? null,
    traceContext: input.traceContext,
  };
}

async function connect(options: ConnectOptions): Promise<ConnectOutcome> {
  const log = (
    level: "debug" | "info" | "warn" | "error",
    event: string,
    data?: Record<string, unknown>,
    context?: RuntimeDiagnosticContext,
  ) => options.diagnostics?.log(level, event, data, context);
  const connectedAt = Date.now();
  log("debug", "runtime.websocket.connecting", {
    attempt: options.attempt,
    url: options.url,
  });

  let currentToken: string;
  try {
    currentToken = await options.token();
  } catch (error) {
    log("warn", error instanceof Error && error.name === "AuthRequiredError" ? "runtime.auth_required" : "runtime.auth_token_failed", { error: serializeDiagnosticError(error) });
    throw error;
  }

  const runtimeUrl = new URL(options.url);
  runtimeUrl.searchParams.set("runtimeId", options.runtimeId);
  const socket = new WebSocket(runtimeUrl.toString());
  const { executions, seen, unstarted } = options;
  const deliveries = new Map<string, Attached>();
  const disconnected = new AbortController();
  const contexts = new Map<string, { ask: () => void; resolve: (context: RuntimeContext) => void }>();
  let lastHeartbeat = Date.now();
  let openedAt = 0;
  let readyAt = 0;
  let connectionId: string | null = null;
  let fatal = false;
  let fatalCode = 0;
  let fatalReason = "";
  let conflict = false;
  let unauthorized = false;
  let readyTimer: ReturnType<typeof setTimeout>;
  const nativePending = new Map<string, { resolve: (value: unknown) => void; reject: (error: Error) => void; timer: ReturnType<typeof setTimeout> }>();
  let nativeChannelReady = false;
  let handoffPending: { resolve: () => void; reject: (error: Error) => void; timer: ReturnType<typeof setTimeout> } | null = null;

  const transmit = (data: string) => {
    if (socket.readyState !== WebSocket.OPEN || socket.bufferedAmount > RUNTIME_MAX_FRAME_BYTES) {
      log("warn", "runtime.frame_send_unavailable", {
        readyState: socket.readyState,
        bufferedBytes: socket.bufferedAmount,
      }, { connectionId });
      throw new Error("Runtime connection unavailable");
    }
    socket.send(data);
  };
  const send = (frame: unknown) => {
    let data = JSON.stringify(frame);
    let bytes = Buffer.byteLength(data);
    if (bytes > RUNTIME_MAX_FRAME_BYTES) {
      data = JSON.stringify(withoutReceipts(frame));
      bytes = Buffer.byteLength(data);
    }
    if (bytes > RUNTIME_MAX_FRAME_BYTES) {
      const identity = frameIdentity(frame);
      log("error", "runtime.frame_too_large", { bytes, maxBytes: RUNTIME_MAX_FRAME_BYTES, ...identity }, { connectionId });
      throw new SizeLimitError("Runtime frame exceeds transfer limit");
    }
    transmit(data);
  };
  const closeTransport = () => socket.close();
  const retire = async (execution: Execution) => {
    execution.controller.abort();
    await execution.promise;
    executions.delete(execution.turnId);
  };
  /** What the Gateway holds for this connection. */
  let registered: RuntimeCapabilities | null = null;
  let capabilitiesFrame = false;
  // A Gateway without the update frame learns a changed catalog from the next hello.
  const publishCatalog = () => {
    const current = options.catalog.current;
    if (!connectionId || isDeepStrictEqual(registered, capabilitiesFrame ? current : runtimeHelloCapabilities(current))) return;
    if (!capabilitiesFrame) {
      log("info", "runtime.catalog_reconnect", undefined, { connectionId });
      closeTransport();
      return;
    }
    try {
      send({ type: "runtime.capabilities", capabilities: current });
      registered = current;
      log("info", "runtime.catalog_published", { modelCount: current.models.length }, { connectionId });
    } catch (error) {
      log("warn", "runtime.catalog_publish_failed", { error: serializeDiagnosticError(error) }, { connectionId });
      closeTransport();
    }
  };
  let limitsFrame = false;
  let turnRunningFrame = false;
  let sentLimits: RuntimeLimits = {};
  let limitsTimer: ReturnType<typeof setTimeout> | undefined;
  const publishLimits = () => {
    clearTimeout(limitsTimer);
    const current = options.executor.limits.current;
    if (!connectionId || !limitsFrame || isDeepStrictEqual(current, sentLimits)) return;
    try { send({ type: "runtime.limits", limits: current }); sentLimits = current; }
    catch (error) { log("warn", "runtime.limits_publish_failed", { error: serializeDiagnosticError(error) }, { connectionId }); }
  };
  const offLimits = options.executor.limits.onChange(() => {
    clearTimeout(limitsTimer);
    limitsTimer = setTimeout(publishLimits, LIMITS_PUBLISH_DELAY_MS);
  });
  const ingest = options.executor.ingest;
  let syncTimer: ReturnType<typeof setTimeout> | undefined;
  let lastSync: ReturnType<typeof ingest.chatSync> | undefined;
  const publishSync = () => {
    syncTimer = undefined;
    const chatSync = ingest.chatSync();
    if (isDeepStrictEqual(lastSync, chatSync)) return;
    try { send({ type: "runtime.chat.sync", chatSync }); lastSync = chatSync; }
    catch (error) { log("warn", "runtime.chat_sync_failed", { error: serializeDiagnosticError(error) }, { connectionId }); }
  };
  const scheduleSync = () => { syncTimer ??= setTimeout(publishSync, 2_000); };
  const shutdown = () => {
    for (const execution of executions.values()) execution.controller.abort();
    closeTransport();
  };
  const sendNative = (event: NativeRuntimeEvent) => new Promise<unknown>((resolve, reject) => {
    if (!nativeChannelReady || !connectionId) { reject(new Error("Runtime native channel is unavailable")); return; }
    const requestId = randomUUID();
    // Ingest and staged messages write durably; everything else answers from memory or one row.
    const timer = setTimeout(() => { nativePending.delete(requestId); reject(new Error("Native Runtime event timed out")); }, event.type === "ingest" || event.type === "messages" ? 120_000 : 30_000);
    nativePending.set(requestId, { resolve, reject, timer });
    try { send({ type: "runtime.native", requestId, event }); }
    catch (error) { clearTimeout(timer); nativePending.delete(requestId); reject(error instanceof Error ? error : new Error(String(error))); }
  });
  const handoffHere = (commit: () => boolean) => new Promise<boolean>((resolve, reject) => {
    if (handoffPending) { reject(new Error("Runtime handoff already pending")); return; }
    const timer = setTimeout(() => { handoffPending = null; closeTransport(); reject(new Error("Gateway did not confirm the handoff")); }, 5_000);
    handoffPending = { resolve: () => {
      clearTimeout(timer); handoffPending = null;
      const committed = commit();
      if (!committed) closeTransport();
      resolve(committed);
    }, reject, timer };
    try { send({ type: "runtime.handoff" }); }
    catch (error) { clearTimeout(timer); handoffPending = null; reject(error instanceof Error ? error : new Error(String(error))); }
  });
  options.signal.addEventListener("abort", shutdown, { once: true });

  const heartbeat = setInterval(() => {
    const heartbeatAgeMs = Date.now() - lastHeartbeat;
    if (heartbeatAgeMs > 30_000) {
      log("error", "runtime.heartbeat_timeout", {
        ageMs: heartbeatAgeMs,
        activeExecutions: executions.size,
        readyState: socket.readyState,
        bufferedBytes: socket.bufferedAmount,
      }, { connectionId });
      closeTransport();
      // A half-open TCP path may never deliver the close event; stop waiting so reconnect can start.
      if (heartbeatAgeMs > 45_000) handleClose({ code: 1006, reason: "Runtime heartbeat timed out", wasClean: false }, true);
    } else if (connectionId) {
      try {
        if (socket.bufferedAmount <= RUNTIME_MAX_FRAME_BYTES) send({ type: "runtime.heartbeat" });
      } catch (error) {
        log("warn", "runtime.heartbeat_send_failed", {
          error: serializeDiagnosticError(error),
        }, { connectionId });
        closeTransport();
      }
      void options.token().then((next) => {
        if (next !== currentToken) {
          try {
            send({ type: "runtime.auth", token: next });
            currentToken = next;
            log("debug", "runtime.auth_refreshed", undefined, { connectionId });
          } catch (error) {
            log("warn", "runtime.auth_refresh_send_failed", {
              error: serializeDiagnosticError(error),
            }, { connectionId });
            closeTransport();
          }
        }
      }).catch((error) => {
        log("warn", "runtime.auth_refresh_failed", { error: serializeDiagnosticError(error) }, { connectionId });
        closeTransport();
      });
    }
  }, 10_000);

  const announceHere = (execution: PendingExecution) => {
    try {
      send({ type: "runtime.recovery", executions: [execution] });
      log("info", "runtime.detached_result_announced", undefined, executionContext(connectionId, execution));
    } catch {
      // The next ready connection reports every pending receipt.
    }
  };
  const detach = (requestId: string) => {
    const attached = deliveries.get(requestId);
    if (!attached) return;
    deliveries.delete(requestId);
    attached.delivery.stop();
    const { execution } = attached;
    if (execution?.delivery !== attached.delivery) return;
    execution.delivery = null;
    if (execution.failure) executions.delete(execution.turnId);
  };
  const deliver = async (requestId: string, source: { identity: PendingExecution; execution?: Execution; journal: TurnJournal; persisted?: number[]; recovery?: boolean }, context: RuntimeDiagnosticContext) => {
    const { identity: { sessionId, turnId, harness }, execution = null, journal, persisted, recovery = false } = source;
    for (const [id, other] of deliveries) if (other.turnId === turnId) detach(id);
    const live = persisted || !recovery ? execution?.live : undefined;
    const delivery = new TurnDelivery({ requestId, journal, live, persisted, signal: disconnected.signal, send: transmit, backlog: () => socket.bufferedAmount });
    deliveries.set(requestId, { sessionId, turnId, harness, delivery, execution, recovery });
    if (execution) execution.delivery = delivery;
    let failure: TurnError;
    try {
      if (await delivery.run()) return;
      await execution?.promise;
      failure = execution?.failure ?? UNAVAILABLE_ERROR;
    } catch (error) {
      if (deliveries.get(requestId)?.delivery !== delivery || disconnected.signal.aborted) return;
      log("error", "runtime.delivery_failed", { error: serializeDiagnosticError(error) }, context);
      failure = { type: "turn.error", uncertain: true, message: describeError(error) };
    }
    if (deliveries.get(requestId)?.delivery !== delivery) return;
    detach(requestId);
    send({ type: "runtime.event", requestId, event: failure });
    if (execution?.failure && !failure.uncertain) await options.executor.results.undispatch({ sessionId, turnId }).catch(() => undefined);
  };
  const deliverSaved = async (requestId: string, identity: PendingExecution, saved: RecoveredResult | typeof NOT_STARTED | null, request: { persisted?: number[]; recovery?: boolean }, context: RuntimeDiagnosticContext) => {
    if (!saved) send({ type: "runtime.event", requestId, event: UNAVAILABLE_ERROR });
    else if (saved === NOT_STARTED) send({ type: "runtime.event", requestId, event: NOT_STARTED_ERROR });
    else await deliver(requestId, { identity, journal: saved.journal, ...request }, context);
  };
  let closeHandled = false;
  let resolveClosed = () => {};
  const closed = new Promise<void>((resolve) => { resolveClosed = resolve; });
  const handleClose = (event: { code: number; reason: string; wasClean: boolean }, forced = false) => {
    if (closeHandled) return;
    closeHandled = true;
    unauthorized = event.code === 4401;
    fatal = [4400, 4403].includes(event.code);
    if (fatal) { fatalCode = event.code; fatalReason = event.reason; }
    conflict = event.code === 4409;
    disconnected.abort();
    const now = Date.now();
    log(options.signal.aborted ? "debug" : fatal || conflict ? "error" : "warn", fatal ? "runtime.websocket.rejected" : "runtime.websocket.closed", {
      code: event.code,
      reason: event.reason,
      wasClean: event.wasClean,
      forced,
      durationMs: now - connectedAt,
      openMs: openedAt ? now - openedAt : null,
      readyMs: readyAt ? now - readyAt : null,
      lastInboundAgeMs: now - lastHeartbeat,
      bufferedBytes: socket.bufferedAmount,
      activeExecutions: executions.size,
      fatal,
      conflict,
    }, { connectionId });
    nativeChannelReady = false;
    for (const pending of nativePending.values()) { clearTimeout(pending.timer); pending.reject(new Error("Runtime native channel disconnected")); }
    nativePending.clear();
    if (handoffPending) { clearTimeout(handoffPending.timer); handoffPending.reject(new Error("Runtime connection closed")); handoffPending = null; }
    if (options.handoff?.prepare === handoffHere) options.handoff.prepare = null;
    options.onDisconnected?.();
    const executionMustStop = options.signal.aborted || fatal || conflict;
    if (options.announce.current === announceHere) options.announce.current = null;
    if (options.catalog.publish === publishCatalog) options.catalog.publish = null;
    if (ingest?.onChatSyncChange === scheduleSync) ingest.onChatSyncChange = undefined;
    clearTimeout(syncTimer);
    offLimits();
    clearTimeout(limitsTimer);
    for (const requestId of [...deliveries.keys()]) detach(requestId);
    for (const execution of executions.values()) {
      const context = executionContext(connectionId, execution);
      if (executionMustStop) {
        log("error", "runtime.execution_transport_invalidated", { code: event.code, reason: event.reason }, context);
        execution.controller.abort();
      } else if (!execution.result) log("warn", "runtime.execution_transport_detached", { code: event.code, reason: event.reason }, context);
    }
    resolveClosed();
  };
  socket.addEventListener("close", (event) => handleClose(event), { once: true });

  socket.addEventListener("error", (event) => {
    const detail = event as Event & { error?: unknown; message?: unknown };
    log("warn", "runtime.websocket.error", {
      type: event.type,
      message: typeof detail.message === "string" && detail.message ? detail.message : undefined,
      readyState: socket.readyState,
      opened: openedAt > 0,
      ready: readyAt > 0,
      lastInboundAgeMs: Date.now() - lastHeartbeat,
      error: serializeDiagnosticError(detail.error ?? new Error("WebSocket error")),
    }, { connectionId });
    socket.close();
  });
  socket.addEventListener("open", () => {
    openedAt = Date.now();
    try {
      log("info", "runtime.websocket.open", {
        attempt: options.attempt,
        durationMs: Date.now() - connectedAt,
      });
      registered = runtimeHelloCapabilities(options.catalog.current);
      send({
        type: "runtime.hello",
        version: RUNTIME_PROTOCOL_VERSION,
        spaceId: options.spaceId,
        token: currentToken,
        capabilities: registered,
        client: { name: "cli", version: CLI_VERSION, ...(options.refreshCapabilities ? { catalogRefresh: true } : {}), ...(options.onNativeTaskStop ? { taskStop: true } : {}), durableDelivery: true },
      });
    } catch (error) {
      log("error", "runtime.hello_failed", { error: serializeDiagnosticError(error) });
      closeTransport();
    }
  });
  socket.addEventListener("message", (event) => {
    void (async () => {
      let raw: { type?: string };
      try {
        raw = JSON.parse(String(event.data)) as { type?: string };
      } catch (error) {
        log("error", "runtime.protocol.invalid_json", { error: serializeDiagnosticError(error) }, { connectionId });
        throw error;
      }
      // Any inbound frame proves the transport is live; heartbeat frames are one case.
      lastHeartbeat = Date.now();


      if (raw.type === "runtime.ready") {
        const frame = runtimeReadySchema.parse(raw);
        if (connectionId === frame.connectionId) return;
        if (connectionId) throw new Error("Runtime connection identity changed");
        connectionId = frame.connectionId;
        readyAt = Date.now();
        clearTimeout(readyTimer);
        log("info", "runtime.ready", {
          connectionId,
          durationMs: readyAt - connectedAt,
          detachedExecutions: executions.size,
        }, { connectionId });
        nativeChannelReady = true;
        capabilitiesFrame = frame.features?.includes("capabilities") === true;
        options.onNativeChannel?.(sendNative, { approvals: frame.features?.includes("approvals") === true, approvalScopes: frame.features?.includes("approvalScopes") === true, asks: frame.features?.includes("asks") === true, nativeMessages: frame.features?.includes("nativeMessages") === true, nativeTriggers: frame.features?.includes("nativeTriggers") === true, nativeTasks: frame.features?.includes("nativeTasks") === true, nativeRequests: frame.features?.includes("nativeRequests") === true });
        if (options.machine && frame.features?.includes("chatSync")) {
          ingest.onChatSyncChange = scheduleSync;
          publishSync();
        }
        options.onReady();
        options.announce.current = announceHere;
        options.catalog.publish = publishCatalog;
        if (options.handoff) options.handoff.prepare = frame.features?.includes("handoff") ? handoffHere : null;
        publishCatalog();
        limitsFrame = frame.features?.includes("limits") === true;
        turnRunningFrame = frame.features?.includes("turnRunning") === true;
        publishLimits();
        let recoveryBatch = 0;
        for await (const pending of options.executor.results.pendingBatches()) {
          recoveryBatch += 1;
          log("info", "runtime.recovery_batch_sent", {
            batch: recoveryBatch,
            count: pending.length,
          }, { connectionId });
          send({ type: "runtime.recovery", executions: pending });
        }
        return;
      }
      if (!connectionId) throw new Error("Runtime handshake is incomplete");
      if (raw.type === "runtime.heartbeat") {
        return;
      }
      if (raw.type === "runtime.handoff") {
        if (handoffPending) handoffPending.resolve();
        else closeTransport();
        return;
      }
      if (raw.type === "runtime.chat.import") {
        const frame = runtimeChatImportSchema.parse(raw);
        if (options.machine && frame.connectionId === connectionId && frame.spaceId === options.spaceId) {
          const { harness, nativeSessionId } = frame.filter;
          void ingest.importChats({ harnesses: harness ? [harness] : undefined, nativeSessionId })
            .catch((error) => log("warn", "native.import_failed", { error: serializeDiagnosticError(error) }));
        }
        return;
      }
      if (raw.type === "runtime.catalog.refresh") {
        const frame = runtimeCatalogRefreshSchema.parse(raw);
        if (frame.connectionId === connectionId && frame.spaceId === options.spaceId && options.catalog.current.harnesses.includes(frame.harness)) options.refreshCatalog(frame.harness);
        return;
      }
      if (raw.type === "runtime.native.stop") {
        const stop = runtimeNativeStopSchema.safeParse(raw);
        if (!stop.success) { log("warn", "runtime.protocol.invalid_native_stop", { error: stop.error.message }, { connectionId }); return; }
        if (stop.data.spaceId !== options.spaceId) return;
        const execution = executions.get(stop.data.turnId);
        if (execution?.sessionId === stop.data.sessionId) execution.controller.abort();
        options.onNativeStop?.(stop.data);
        return;
      }
      if (raw.type === "runtime.native.task.stop") {
        const stop = runtimeNativeTaskStopSchema.safeParse(raw);
        if (!stop.success) { log("warn", "runtime.protocol.invalid_task_stop", { error: stop.error.message }, { connectionId }); return; }
        if (stop.data.spaceId === options.spaceId) options.onNativeTaskStop?.(stop.data);
        return;
      }
      if (raw.type === "runtime.approval.decision") {
        const decision = runtimeApprovalDecisionSchema.safeParse(raw);
        if (!decision.success) { log("warn", "runtime.protocol.invalid_approval_decision", { error: decision.error.message }, { connectionId }); return; }
        if (decision.data.spaceId === options.spaceId) options.onApprovalDecision?.(decision.data);
        return;
      }
      if (raw.type === "runtime.ask.settled") {
        const settled = runtimeAskSettledSchema.safeParse(raw);
        if (!settled.success) { log("warn", "runtime.protocol.invalid_ask_settled", { error: settled.error.message }, { connectionId }); return; }
        if (settled.data.spaceId === options.spaceId) options.onAskSettled?.(settled.data);
        return;
      }
      if (raw.type === "runtime.turn.settled") {
        const settled = runtimeTurnSettledSchema.safeParse(raw);
        if (!settled.success) { log("warn", "runtime.protocol.invalid_turn_settled", { error: settled.error.message }, { connectionId }); return; }
        const { spaceId, sessionId, turnId, resolved } = settled.data;
        if (spaceId !== options.spaceId) return;
        const execution = executions.get(turnId);
        if (execution && !execution.result && !resolved) return;
        try {
          if (execution) await retire(execution);
          await options.executor.results.settle(sessionId, turnId, resolved);
          log("info", "runtime.turn_settled", { resolved }, { connectionId, sessionId, turnId });
        } catch (error) {
          log("warn", "runtime.turn_settle_failed", { error: serializeDiagnosticError(error) }, { connectionId, sessionId, turnId });
        }
        return;
      }
      if (raw.type === "runtime.native.result") {
        const result = raw as { requestId?: string; result?: unknown; error?: string };
        const pending = result.requestId ? nativePending.get(result.requestId) : null;
        if (!pending) return;
        clearTimeout(pending.timer); nativePending.delete(result.requestId ?? "");
        if (result.error) pending.reject(new Error(result.error)); else pending.resolve(result.result);
        return;
      }

      const frame = runtimeCommandSchema.parse(raw);
      if (frame.type === "session.context") {
        log("debug", "runtime.context_received", {
          messageCount: frame.context.messages.length,
        }, { connectionId });
        contexts.get(frame.requestId)?.resolve(frame.context);
        contexts.delete(frame.requestId);
        return;
      }
      if (frame.type === "turn.abort") {
        log("info", "runtime.turn_abort_received", undefined, { connectionId, requestId: frame.requestId });
        const attached = deliveries.get(frame.requestId);
        if (attached?.recovery) detach(frame.requestId);
        else (attached?.execution?.controller ?? unstarted.get(frame.requestId))?.abort();
        return;
      }
      if (frame.type === "turn.detach") { detach(frame.requestId); return; }
      if (frame.type === "turn.committed") { deliveries.get(frame.requestId)?.delivery.committed(frame.ordinal); return; }
      if (frame.type === "turn.ack") {
        const attached = deliveries.get(frame.requestId);
        if (!attached) return;
        const context = executionContext(connectionId, attached.execution ?? attached);
        let answer: RuntimeExecutionEvent = { type: "turn.acknowledged" };
        try {
          await attached.execution?.promise;
          await options.executor.results.acknowledge(attached.sessionId, frame.turnId);
          log("info", "runtime.turn_acknowledged", { revision: frame.revision }, context);
        } catch (error) {
          // Keep the receipt; the next reconciliation can retry acknowledgement.
          log("error", "runtime.turn_ack_failed", { revision: frame.revision, error: serializeDiagnosticError(error) }, context);
          answer = { type: "turn.error", message: "Local acknowledgement failed; result retained" };
        }
        detach(frame.requestId);
        executions.delete(attached.turnId);
        send({ type: "runtime.event", requestId: frame.requestId, event: answer });
        return;
      }
      if (frame.type === "turn.recover") {
        const { requestId, execution: identity, persistedOrdinals: persisted } = frame;
        if (identity.spaceId !== options.spaceId) throw new Error("Invalid Runtime target");
        const context = executionContext(connectionId, { ...identity, requestId: frame.traceContext?.requestId, traceContext: frame.traceContext });
        const execution = executions.get(identity.turnId);
        log("info", "runtime.recovery_requested", { running: Boolean(execution && !execution.result), persisted: persisted?.length }, context);
        if (execution && !execution.result && execution.sessionId === identity.sessionId && execution.harness === identity.harness) {
          if (turnRunningFrame) send({ type: "runtime.event", requestId, event: { type: "turn.running" } });
          await deliver(requestId, { identity, execution, journal: execution.journal, persisted, recovery: true }, context);
          return;
        }
        const saved = await options.executor.results.recover(identity).catch((error: unknown) => {
          // Original files and receipts remain available for reconciliation.
          log("error", "runtime.recovery_failed", { error: serializeDiagnosticError(error) }, context);
          return null;
        });
        await deliverSaved(requestId, identity, saved, { persisted, recovery: true }, context);
        return;
      }

      if (frame.input.spaceId !== options.spaceId || !options.catalog.current.harnesses.includes(frame.input.harness)) throw new Error("Invalid Runtime target");
      const context = executionContext(connectionId, frame.input);
      log("info", "runtime.turn_received", {
        requestId: frame.requestId,
        resumeOnly: frame.resumeOnly === true,
      }, context);
      const { requestId, persistedOrdinals: persisted } = frame;
      const known = executions.get(frame.input.turnId);
      const waiting = contexts.get(requestId);
      waiting?.ask();
      if (waiting && !known) return;
      if (known) {
        if (known.sessionId !== frame.input.sessionId || known.harness !== frame.input.harness) throw new Error("Runtime execution identity changed");
        log("info", "runtime.execution_resumed", { settled: Boolean(known.result), persisted: persisted?.length }, context);
        if (!known.result) {
          await deliver(requestId, { identity: frame.input, execution: known, journal: known.journal, persisted }, context);
          return;
        }
      }
      // Only a request that provably ran nothing may run now; any other is answered from what was saved.
      const fresh = !known && (unstarted.has(requestId) || (!frame.resumeOnly && !seen.has(requestId)));
      const controller = unstarted.get(requestId) ?? new AbortController();
      if (fresh) unstarted.set(requestId, controller);
      seen.add(requestId);
      if (seen.size > 4096) {
        const oldest = seen.values().next().value;
        if (oldest) seen.delete(oldest);
      }
      let saved: RecoveredResult | typeof NOT_STARTED | null;
      try { saved = await options.executor.results.recover(frame.input, requestId); }
      catch (error) {
        log("error", "runtime.recovery_failed", { error: serializeDiagnosticError(error) }, context);
        unstarted.delete(requestId);
        send({ type: "runtime.event", requestId, event: UNAVAILABLE_ERROR });
        return;
      }
      if (!fresh || (saved && saved !== NOT_STARTED)) {
        unstarted.delete(requestId);
        await deliverSaved(requestId, frame.input, saved, { persisted }, context);
        return;
      }
      const requestContext = async (executionSignal: AbortSignal) => {
        const signal = AbortSignal.any([executionSignal, disconnected.signal]);
        signal.throwIfAborted();
        const pendingTurnIds = await options.executor.results.pendingTurnIds(frame.input.sessionId);
        log("debug", "runtime.context_requested", { pendingTurnCount: pendingTurnIds.length }, context);
        return new Promise<RuntimeContext>((resolve, reject) => {
          const abort = () => {
            clearTimeout(timeout);
            contexts.delete(frame.requestId);
            signal.removeEventListener("abort", abort);
            reject(new ContextUnavailableError("Runtime context request aborted"));
          };
          const timeout = setTimeout(abort, 60_000);
          signal.addEventListener("abort", abort, { once: true });
          const ask = () => {
            try { send({ type: "runtime.event", requestId: frame.requestId, event: { type: "context.required", pendingTurnIds } }); }
            catch { abort(); }
          };
          contexts.set(frame.requestId, { ask, resolve: (nextContext) => {
            clearTimeout(timeout);
            signal.removeEventListener("abort", abort);
            resolve(nextContext);
          } });
          ask();
          if (signal.aborted) abort();
        });
      };
      const sameSession = () => [...executions.values()].filter((entry) => entry.sessionId === frame.input.sessionId);
      if (sameSession().length && !frame.input.context.complete) {
        try { frame.input.context = await requestContext(controller.signal); }
        catch (error) {
          if (disconnected.signal.aborted) return;
          if (!controller.signal.aborted) throw error;
        }
      }
      for (const entry of sameSession()) {
        const { resolvedTurnIds, settledTurnIds } = frame.input.context;
        if (resolvedTurnIds?.includes(entry.turnId) || (entry.result && settledTurnIds?.includes(entry.turnId))) await retire(entry);
      }
      if (disconnected.signal.aborted) return;
      // The same request may have been sent again while this one prepared; only one of them starts the Turn.
      const started = executions.get(frame.input.turnId);
      if (started) {
        await deliver(requestId, { identity: started, execution: started, journal: started.journal, persisted }, context);
        return;
      }
      if (!unstarted.delete(requestId)) return;
      if (controller.signal.aborted) {
        send({ type: "runtime.event", requestId, event: { type: "turn.error", message: "Stopped before the local harness received this message" } });
        return;
      }
      if (sameSession().length || executions.size >= 8) {
        log("warn", "runtime.turn_rejected_busy", { activeExecutions: executions.size }, context);
        send({ type: "runtime.event", requestId, event: { type: "turn.error", message: "Local Runtime is busy" } });
        return;
      }
      const { sessionId, turnId, harness } = frame.input;
      const { results } = options.executor;
      const execution: Execution = {
        controller, sessionId, turnId, harness,
        requestId: frame.input.requestId,
        traceContext: frame.input.traceContext,
        journal: results.journal(turnId),
        live: new LiveMessages(),
        delivery: null,
        promise: Promise.resolve(),
      };
      executions.set(turnId, execution);
      const emit = (event: RuntimeExecutionEvent) => {
        execution.live.apply(event);
        if (event.type === "message.commit") void execution.journal.append(event);
        else execution.delivery?.stream(event);
      };
      execution.promise = (async () => {
        let result: HarnessResult | undefined;
        try {
          // Preparation can request context, then fall back once from native archive to DB.
          // These retries precede started(), so they never replay model or tool work.
          for (let retry = 0; !result; retry += 1) {
            try { result = await executeTurn(options.executor, frame.input, emit, controller.signal, requestId, context); }
            catch (error) {
              if (!(error instanceof ContextRequiredError) || retry >= 2) throw error;
              frame.input.context = await requestContext(controller.signal);
            }
          }
          await results.record(result.session, frame.input, requestId, [result.event], result.uncertainCleanup);
          execution.result = result;
          if (result.uncertainCleanup) log("warn", "runtime.turn_cleanup_pending", { cleanup: result.uncertainCleanup.error }, context);
        } catch (error) {
          const uncertain = Boolean(result) || error instanceof ProcessCleanupUncertainError;
          if (error instanceof ContextUnavailableError && !controller.signal.aborted) unstarted.set(requestId, controller);
          log("error", "runtime.turn_failed", { uncertain, error: serializeDiagnosticError(error) }, context);
          execution.failure = { type: "turn.error", message: describeError(error), uncertain };
          await execution.journal.seal();
        }
        if (execution.delivery || executions.get(turnId) !== execution) return;
        if (execution.failure) executions.delete(turnId);
        else options.announce.current?.({ sessionId, turnId, harness });
      })();
      await deliver(requestId, { identity: execution, execution, journal: execution.journal, persisted }, context);
    })().catch((error) => {
      log("error", "runtime.protocol_error", { error: serializeDiagnosticError(error) }, { connectionId });
      closeTransport();
    });
  });

  readyTimer = setTimeout(() => {
    log("error", "runtime.handshake_timeout", { timeoutMs: 15_000 }, { connectionId });
    socket.close(4408, "Runtime handshake timed out");
  }, 15_000);
  if (options.signal.aborted) shutdown();
  try {
    await closed;
  } finally {
    clearTimeout(readyTimer);
    clearInterval(heartbeat);
    options.signal.removeEventListener("abort", shutdown);
  }
  if (unauthorized && !options.signal.aborted) await options.token(true);
  return fatal ? { kind: "fatal", code: fatalCode, reason: fatalReason } : conflict ? { kind: "conflict" } : { kind: "retry" };
}
