import { randomUUID, timingSafeEqual } from "node:crypto";
import type { IncomingMessage } from "node:http";
import type { WebSocket } from "ws";
import { createLogger } from "@cohub/infra/logging";
import { isUuid, RUNTIME_CONTROL_FEATURES, RUNTIME_HANDOFF_GRACE_MS, RUNTIME_NOT_FORWARDED_CLOSE, type RuntimeChatImport, type RuntimeCatalogRefresh, type RuntimeApprovalDecision, type RuntimeAskSettled, type RuntimeTurnSettled, type RuntimeNativeTaskStop, RUNTIME_MAX_FRAME_BYTES, runtimeClientFrameSchema, runtimeCommandSchema, type RuntimePendingExecution, type RuntimeRegistration, type RuntimeTraceContext } from "@cohub/protocol";

const logger = createLogger({ serviceName: "cohub-gateway" });

const traceMeta = (traceContext?: RuntimeTraceContext) => ({
  ...(traceContext?.requestId ? { runtime_request_id: traceContext.requestId } : {}),
  ...(traceContext?.traceId ? { runtime_trace_id: traceContext.traceId } : {}),
  ...(traceContext?.spanId ? { runtime_span_id: traceContext.spanId } : {}),
  ...(traceContext?.traceparent ? { runtime_traceparent: traceContext.traceparent } : {}),
});

export type RuntimeRelayDependencies = {
  secret: string;
  endpoint: (spaceId: string, connectionId: string) => string;
  authorize: (token: string, spaceId: string) => Promise<{ ok: true; userId: string } | { ok: false; status: number }>;
  claim: (spaceId: string, record: RuntimeRegistration) => Promise<boolean>;
  renew: (spaceId: string, record: RuntimeRegistration) => Promise<boolean>;
  /** Replaces the registration only while `previous` still holds the lease; without it, Runtimes reconnect to change it. */
  update?: (spaceId: string, previous: RuntimeRegistration, next: RuntimeRegistration) => Promise<boolean>;
  release: (spaceId: string, record: RuntimeRegistration) => Promise<void>;
  handoff?: (spaceId: string, record: RuntimeRegistration) => Promise<void>;
  handoffGraceMs?: number;
  heartbeatMs?: number;
  recover?: (spaceId: string, ownerUserId: string, execution: RuntimePendingExecution) => Promise<unknown>;
  nativeEvent?: (spaceId: string, ownerUserId: string, requestId: string, event: import("@cohub/protocol").NativeRuntimeEvent) => Promise<unknown>;
};
export function createRuntimeRecoveryLifecycle(input: { enqueue: (spaceId: string, ownerUserId: string, execution: RuntimePendingExecution) => Promise<unknown>; close: () => Promise<unknown> }) {
  const pending = new Set<Promise<unknown>>();
  let closing: Promise<void> | null = null;
  const recover = (spaceId: string, ownerUserId: string, execution: RuntimePendingExecution) => {
    if (closing) return Promise.resolve();
    const task = input.enqueue(spaceId, ownerUserId, execution).finally(() => pending.delete(task));
    pending.add(task);
    return task;
  };
  const close = () => closing ??= (async () => {
    await Promise.allSettled([...pending]);
    await input.close();
  })();
  return { recover, close };
}

const header = (request: IncomingMessage | undefined, name: string) => {
  const value = request?.headers[name];
  return (Array.isArray(value) ? value[0] : value)?.split(",")[0]?.trim() || undefined;
};
/** Edge identity for correlating client drops with Cloudflare and ISP/proxy paths. */
const clientMeta = (request?: IncomingMessage) => ({
  clientIp: header(request, "cf-connecting-ip") ?? header(request, "x-forwarded-for") ?? request?.socket.remoteAddress,
  cfRay: header(request, "cf-ray"),
});

const secretsEqual = (left: unknown, right: string) => typeof left === "string" && right.length > 0 && Buffer.byteLength(left) === Buffer.byteLength(right) && timingSafeEqual(Buffer.from(left), Buffer.from(right));

/** Closes with 4400; any other error is a server fault and closes with a retryable 1011. */
class RuntimeProtocolError extends Error {
  constructor(message: string, readonly issues?: string) { super(issues ? `${message}: ${issues}` : message); this.name = "RuntimeProtocolError"; }
}

const parseFrame = (data: string): unknown => {
  try { return JSON.parse(data); } catch { throw new RuntimeProtocolError("Malformed JSON"); }
};

const summarizeIssues = (issues: readonly { path: readonly PropertyKey[]; message: string }[]) =>
  issues.slice(0, 3).map((issue) => `${issue.path.map(String).join(".") || "(root)"} ${issue.message}`).join("; ");

const nativeRequestId = (raw: unknown) => {
  const frame = raw as { type?: unknown; requestId?: unknown } | null;
  return frame?.type === "runtime.native" && isUuid(frame.requestId) ? frame.requestId : null;
};

export function createRuntimeRelay(deps: RuntimeRelayDependencies) {
  const registrations = new Map<string, { socket: WebSocket; record: RuntimeRegistration; peers: Map<string, WebSocket>; handingOff?: boolean }>();
  const send = (socket: WebSocket, frame: unknown) => {
    const data = JSON.stringify(frame);
    if (socket.readyState !== socket.OPEN || Buffer.byteLength(data) + socket.bufferedAmount > RUNTIME_MAX_FRAME_BYTES) throw new Error("Runtime backpressure limit exceeded");
    socket.send(data);
  };
  function control(socket: WebSocket, request?: IncomingMessage) {
    const peers = new Map<string, WebSocket>();
    let current: { spaceId: string; record: RuntimeRegistration } | null = null;
    const advertisedRuntimeIdValue = new URL(request?.url ?? "/", "http://localhost").searchParams.get("runtimeId")?.trim() || "";
    const advertisedRuntimeId = isUuid(advertisedRuntimeIdValue) ? advertisedRuntimeIdValue : undefined;
    const connectedAt = Date.now();
    const client = clientMeta(request);
    let registeredAt = 0;
    logger.debug("runtime.control.connected", { runtimeId: advertisedRuntimeId, ...client });
    let token = "";
    let authorizedAt = 0;
    let lastHeartbeat = Date.now();
    let receivedBytes = 0;
    let ticking = false;
    let closed = false;
    let queuedBytes = 0;
    let chain = Promise.resolve();
    let updating: Promise<boolean> | null = null;
    let pendingUpdate: Partial<Pick<RuntimeRegistration, "capabilities" | "limits" | "chatSync">> | null = null;
    let draining = false;
    let handingOff = false;
    const release = (spaceId: string, record: RuntimeRegistration) => {
      const run = () => void deps.release(spaceId, record).catch(() => undefined);
      if (handingOff) setTimeout(run, deps.handoffGraceMs ?? RUNTIME_HANDOFF_GRACE_MS).unref();
      else run();
    };
    // Off the frame chain, so heartbeats and execution events keep flowing while Redis answers. The
    // record is swapped before anything awaiting `updating` resumes, so a racing renew sees it.
    async function drainUpdates(update: NonNullable<RuntimeRelayDependencies["update"]>): Promise<boolean> {
      try {
        while (pendingUpdate && current && !closed) {
          const { spaceId, record: previous } = current;
          const next: RuntimeRegistration = { ...previous, ...pendingUpdate };
          const fields = Object.keys(pendingUpdate);
          pendingUpdate = null;
          if (!await update(spaceId, previous, next)) return false;
          // The close released the record it saw, which this update had already replaced.
          if (closed) { release(spaceId, next); return true; }
          current.record = next;
          const registration = registrations.get(spaceId);
          if (registration?.socket === socket) registration.record = next;
          if (fields.includes("capabilities")) logger.info("runtime.control.capabilities_updated", { spaceId, runtimeId: next.runtimeId, harnesses: next.capabilities.harnesses, modelCount: next.capabilities.models.length });
        }
        return true;
      } finally { draining = false; }
    }
    const deny = (status: number) => socket.close(status === 401 ? 4401 : status >= 500 ? 1011 : 4403, "Runtime authorization failed");
    const handshake = setTimeout(() => socket.close(4408, "Runtime handshake timed out"), 10_000);
    const interval = deps.heartbeatMs ?? 10_000;
    async function tick() {
      if (!current || closed || ticking) return;
      ticking = true;
      try {
        if (Date.now() - authorizedAt >= 60_000) {
          const auth = await deps.authorize(token, current.spaceId);
          if (!auth.ok) {
            logger.warn("runtime.control.reauthorization_failed", { spaceId: current.spaceId, status: auth.status, runtimeId: current.record.runtimeId });
            deny(auth.status);
            return;
          }
          if (auth.userId !== current.record.ownerUserId) {
            logger.warn("runtime.control.owner_changed", { spaceId: current.spaceId, runtimeId: current.record.runtimeId });
            deny(403);
            return;
          }
          authorizedAt = Date.now();
        }
        const record = current.record;
        if (!await deps.renew(current.spaceId, record)) {
          // A catalog update may have replaced the record (and its TTL) while this renew was in flight.
          await updating?.catch(() => undefined);
          if (current.record !== record) return;
          logger.warn("runtime.control.lease_lost", { spaceId: current.spaceId, runtimeId: current.record.runtimeId });
          socket.close(4409, "Runtime lease lost");
          return;
        }
      } finally { ticking = false; }
    }
    // Liveness is decoupled from lease I/O: heartbeats go out from their own loop, so a
    // slow authorize or Redis renew can never starve the client into a timeout. The
    // heartbeat-timeout check still guards against a dead transport.
    const heartbeat = setInterval(() => {
      if (!current || closed) return;
      // A large frame on a slow uplink holds back the heartbeats behind it; arriving bytes prove the link too.
      const { bytesRead = 0 } = request?.socket ?? {};
      if (bytesRead > receivedBytes) { receivedBytes = bytesRead; lastHeartbeat = Date.now(); }
      if (Date.now() - lastHeartbeat > interval * 3) {
        logger.warn("runtime.control.heartbeat_timeout", {
          spaceId: current.spaceId,
          runtimeId: current.record.runtimeId,
          connectionId: current.record.connectionId,
          heartbeatAgeMs: Date.now() - lastHeartbeat,
          bufferedBytes: socket.bufferedAmount,
          ...client,
        });
        socket.terminate();
        return;
      }
      try {
        send(socket, { type: "runtime.heartbeat" });
      } catch (error) {
        logger.warn("runtime.control.heartbeat_send_failed", { spaceId: current.spaceId, runtimeId: current.record.runtimeId, connectionId: current.record.connectionId, bufferedBytes: socket.bufferedAmount, error });
      }
    }, interval);
    const lease = setInterval(() => {
      void tick().catch((error) => {
        logger.error("runtime.control.lease_tick_failed", { spaceId: current?.spaceId, runtimeId: current?.record.runtimeId, error });
        socket.close(1011, "Runtime lease unavailable");
      });
    }, interval);
    socket.on("message", (data) => {
      lastHeartbeat = Date.now();
      const bytes = Buffer.byteLength(data as Buffer);
      queuedBytes += bytes;
      if (queuedBytes > RUNTIME_MAX_FRAME_BYTES * 2) { socket.terminate(); return; }
      chain = chain.then(async () => {
        if (closed) return;
        const raw = parseFrame(data.toString());
        const parsed = runtimeClientFrameSchema.safeParse(raw);
        if (!parsed.success) {
          const issues = summarizeIssues(parsed.error.issues);
          const requestId = current ? nativeRequestId(raw) : null;
          if (!requestId) throw new RuntimeProtocolError("Invalid Runtime frame", issues);
          // One bad native request fails alone; the connection stays.
          logger.warn("runtime.control.native_frame_rejected", { spaceId: current?.spaceId, runtimeId: current?.record.runtimeId, requestId, issues });
          send(socket, { type: "runtime.native.result", requestId, error: `Invalid runtime.native frame: ${issues}` });
          return;
        }
        const frame = parsed.data;
        if (frame.type === "runtime.hello") {
          if (current) throw new RuntimeProtocolError("Runtime already registered");
          const auth = await deps.authorize(frame.token, frame.spaceId);
          if (!auth.ok) {
            logger.warn("runtime.control.authorization_rejected", { spaceId: frame.spaceId, status: auth.status, runtimeId: advertisedRuntimeId });
            deny(auth.status);
            return;
          }
          if (closed) return;
          const connectionId = randomUUID();
          const record: RuntimeRegistration = { connectionId, runtimeId: advertisedRuntimeId, ownerUserId: auth.userId, capabilities: frame.capabilities, ...(frame.client ? { client: frame.client } : {}), endpoint: deps.endpoint(frame.spaceId, connectionId) };
          if (!await deps.claim(frame.spaceId, record)) {
            logger.warn("runtime.control.registration_conflict", { spaceId: frame.spaceId, runtimeId: advertisedRuntimeId, connectionId });
            socket.close(4409, "Space already has a Runtime");
            return;
          }
          if (closed || socket.readyState !== socket.OPEN) { await deps.release(frame.spaceId, record); return; }
          current = { spaceId: frame.spaceId, record };
          token = frame.token; authorizedAt = Date.now(); lastHeartbeat = Date.now(); registeredAt = Date.now();
          registrations.set(frame.spaceId, { socket, record, peers });
          clearTimeout(handshake);
          logger.info("runtime.control.registered", {
            spaceId: frame.spaceId,
            runtimeId: advertisedRuntimeId,
            connectionId,
            harnesses: frame.capabilities.harnesses,
            modelCount: frame.capabilities.models.length,
            runtimeClient: frame.client,
            handshakeMs: registeredAt - connectedAt,
            ...client,
          });
          send(socket, { type: "runtime.ready", connectionId, ...(deps.update ? { features: RUNTIME_CONTROL_FEATURES } : {}) });
        } else {
          if (!current) throw new RuntimeProtocolError("Runtime is not registered");
          if (frame.type === "runtime.auth") {
            const auth = await deps.authorize(frame.token, current.spaceId);
            if (!auth.ok) {
              logger.warn("runtime.control.auth_rejected", { spaceId: current.spaceId, runtimeId: current.record.runtimeId, status: auth.status });
              deny(auth.status);
              return;
            }
            if (auth.userId !== current.record.ownerUserId) {
              logger.warn("runtime.control.owner_changed", { spaceId: current.spaceId, runtimeId: current.record.runtimeId });
              deny(403);
              return;
            }
            token = frame.token;
            authorizedAt = Date.now();
            logger.debug("runtime.control.auth_refreshed", { spaceId: current.spaceId, runtimeId: current.record.runtimeId });
          } else if (frame.type === "runtime.heartbeat") return;
          else if (frame.type === "runtime.handoff") {
            await deps.handoff?.(current.spaceId, current.record);
            handingOff = true;
            const registration = registrations.get(current.spaceId);
            if (registration?.socket === socket) registration.handingOff = true;
            logger.info("runtime.control.handoff", { spaceId: current.spaceId, runtimeId: current.record.runtimeId, connectionId: current.record.connectionId });
            send(socket, { type: "runtime.handoff" });
          }
          else if (frame.type === "runtime.capabilities" || frame.type === "runtime.limits" || frame.type === "runtime.chat.sync") {
            const update = deps.update;
            if (!update) throw new RuntimeProtocolError("Runtime registration updates are unavailable");
            const { type: _, ...fields } = frame;
            pendingUpdate = { ...pendingUpdate, ...fields };
            if (!draining) {
              draining = true;
              const run = drainUpdates(update);
              updating = run;
              void run.then((updated) => {
                if (updating === run) updating = null;
                if (updated || closed) return;
                logger.warn("runtime.control.lease_lost", { spaceId: current?.spaceId, runtimeId: current?.record.runtimeId });
                socket.close(4409, "Runtime lease lost");
              }, (error) => {
                if (updating === run) updating = null;
                logger.error("runtime.control.capabilities_update_failed", { spaceId: current?.spaceId, runtimeId: current?.record.runtimeId, error });
                socket.close(1011, "Runtime relay unavailable");
              });
            }
          }
          else if (frame.type === "runtime.native") {
            try {
              if (!deps.nativeEvent) throw new Error("Native runtime events are unavailable");
              const result = await deps.nativeEvent(current.spaceId, current.record.ownerUserId, frame.requestId, frame.event);
              send(socket, { type: "runtime.native.result", requestId: frame.requestId, result });
            } catch (error) {
              send(socket, { type: "runtime.native.result", requestId: frame.requestId, error: error instanceof Error ? error.message : String(error) });
            }
          } else if (frame.type === "runtime.recovery") {
            logger.info("runtime.recovery_batch_received", { spaceId: current.spaceId, runtimeId: current.record.runtimeId, count: frame.executions.length });
            for (const execution of frame.executions) {
              const task = deps.recover?.(current.spaceId, current.record.ownerUserId, execution);
              if (task) void task.catch((error) => logger.warn("runtime.recovery_wakeup_failed", { spaceId: current?.spaceId, runtimeId: current?.record.runtimeId, execution, error }));
            }
          } else {
            const peer = peers.get(frame.requestId);
            if (!peer || peer.readyState !== peer.OPEN) return;
            try { send(peer, frame); }
            catch (error) {
              if (!current.record.client?.durableDelivery) throw error;
              logger.warn("runtime.peer.backpressure", { spaceId: current.spaceId, runtimeId: current.record.runtimeId, requestId: frame.requestId, bufferedBytes: peer.bufferedAmount });
              peer.close(1013, "Runtime peer is too slow");
            }
          }
        }
      }).catch((error) => {
        const context = { spaceId: current?.spaceId, runtimeId: current?.record.runtimeId };
        if (error instanceof RuntimeProtocolError) {
          logger.warn("runtime.control.protocol_error", { ...context, ...(error.issues ? { issues: error.issues } : {}), error });
          socket.close(4400, "Invalid Runtime frame");
          return;
        }
        logger.error("runtime.control.frame_failed", { ...context, error });
        socket.close(1011, "Runtime relay unavailable");
      }).finally(() => { queuedBytes -= bytes; });
    });
    socket.on("error", (error) => {
      logger.warn("runtime.control.socket_error", { spaceId: current?.spaceId, runtimeId: current?.record.runtimeId, connectionId: current?.record.connectionId, error });
      socket.terminate();
    });
    socket.once("close", (code, reason) => {
      closed = true; clearTimeout(handshake); clearInterval(heartbeat); clearInterval(lease);
      if (!current) {
        logger.debug("runtime.control.closed", { code, reason: reason.toString(), durationMs: Date.now() - connectedAt, runtimeId: advertisedRuntimeId, ...client });
        return;
      }
      const registration = registrations.get(current.spaceId);
      logger.info("runtime.control.closed", {
        spaceId: current.spaceId,
        runtimeId: current.record.runtimeId,
        connectionId: current.record.connectionId,
        durationMs: Date.now() - connectedAt,
        registeredMs: Date.now() - registeredAt,
        heartbeatAgeMs: Date.now() - lastHeartbeat,
        bufferedBytes: socket.bufferedAmount,
        activePeers: peers.size,
        code,
        reason: reason.toString(),
        handingOff,
        ...client,
      });
      if (registration?.socket === socket) registrations.delete(current.spaceId);
      for (const peer of peers.values()) peer.close(1011, "Runtime disconnected");
      release(current.spaceId, current.record);
    });
  }
  function peer(socket: WebSocket, request: IncomingMessage, spaceId: string) {
    if (!secretsEqual(request.headers["x-worker-secret"], deps.secret)) {
      logger.warn("runtime.peer.unauthorized", { spaceId });
      socket.close(4401, "unauthorized");
      return;
    }
    const registration = registrations.get(spaceId);
    const connection = new URL(request.url ?? "/", "http://localhost").searchParams.get("connection");
    if (!registration || registration.handingOff || registration.record.connectionId !== connection || registration.socket.readyState !== registration.socket.OPEN) {
      logger.debug("runtime.peer.unavailable", { spaceId, connectionId: connection, runtimeId: registration?.record.runtimeId });
      socket.close(4404, "Runtime unavailable");
      return;
    }
    logger.debug("runtime.peer.connected", { spaceId, connectionId: connection, runtimeId: registration.record.runtimeId });
    let requestId: string | null = null;
    let turnId: string | null = null;
    let startedExecution: RuntimePendingExecution | null = null;
    let acknowledged = false;
    const handshake = setTimeout(() => socket.close(4408, "Runtime request timed out"), 15_000);
    send(socket, { type: "runtime.ready", connectionId: connection });
    socket.on("message", (data) => {
      try {
        const command = runtimeCommandSchema.parse(JSON.parse(data.toString()));
        if (command.type === "turn.start" || command.type === "turn.recover") {
          if (registration.handingOff) { socket.close(RUNTIME_NOT_FORWARDED_CLOSE, "Runtime handing off"); return; }
          const execution = command.type === "turn.start" ? command.input : command.execution;
          if (requestId || execution.spaceId !== spaceId || registration.peers.has(command.requestId)) throw new Error("Invalid execution identity");
          if (registration.peers.size >= 8) {
            send(socket, { type: "runtime.event", requestId: command.requestId, event: { type: "turn.error", message: "Local Runtime is busy" } });
            return;
          }
          requestId = command.requestId; turnId = execution.turnId;
          if (command.type === "turn.start") {
            startedExecution = { sessionId: execution.sessionId, turnId: execution.turnId, harness: execution.harness };
            logger.info("runtime.peer.turn_start", {
              spaceId,
              runtimeId: registration.record.runtimeId,
              connectionId: registration.record.connectionId,
              requestId: command.requestId,
              sessionId: execution.sessionId,
              turnId: execution.turnId,
              harness: execution.harness,
              ...traceMeta(command.input.traceContext),
            });
          } else {
            logger.info("runtime.peer.turn_recover", {
              spaceId,
              runtimeId: registration.record.runtimeId,
              connectionId: registration.record.connectionId,
              requestId: command.requestId,
              sessionId: execution.sessionId,
              turnId: execution.turnId,
              harness: execution.harness,
              ...traceMeta(command.traceContext),
            });
          }
          registration.peers.set(requestId, socket); clearTimeout(handshake);
        } else if (!requestId || command.requestId !== requestId) throw new Error("Unknown execution");
        if (command.type === "turn.ack" && command.turnId !== turnId) throw new Error("Ack turn identity mismatch");
        send(registration.socket, command);
        if (command.type === "turn.ack") {
          acknowledged = true;
          logger.info("runtime.peer.turn_ack", { spaceId, runtimeId: registration.record.runtimeId, connectionId: registration.record.connectionId, requestId, turnId });
        }
      } catch (error) {
        logger.warn("runtime.peer.protocol_error", { spaceId, runtimeId: registration.record.runtimeId, connectionId: registration.record.connectionId, requestId, error });
        socket.close(4400, "Invalid Runtime request");
      }
    });
    socket.on("error", (error) => {
      logger.warn("runtime.peer.socket_error", { spaceId, runtimeId: registration.record.runtimeId, connectionId: registration.record.connectionId, requestId, error });
      socket.terminate();
    });
    socket.once("close", (code, reason) => {
      clearTimeout(handshake);
      logger.debug("runtime.peer.closed", { spaceId, runtimeId: registration.record.runtimeId, connectionId: registration.record.connectionId, requestId, turnId, acknowledged, code, reason: reason.toString() });
      if (!requestId) return;
      registration.peers.delete(requestId);
      if (!acknowledged) {
        try { send(registration.socket, { type: registration.record.client?.durableDelivery ? "turn.detach" : "turn.abort", requestId }); } catch { /* The control connection is gone too. */ }
        if (startedExecution) {
          const task = deps.recover?.(spaceId, registration.record.ownerUserId, startedExecution);
          if (task) void task.catch((error) => logger.warn("runtime.recovery_wakeup_failed", { spaceId, runtimeId: registration.record.runtimeId, execution: startedExecution, error }));
        }
      }
    });
  }
  /**
   * Forward a stop request to the Space's Runtime if it is connected here. The Runtime ignores Turns it
   * is not watching, so every stop can be forwarded without knowing which Turns are native.
   */
  function stop(input: { spaceId: string; sessionId: string; turnId: string }): boolean {
    const registration = registrations.get(input.spaceId);
    if (!registration) return false;
    try { send(registration.socket, { type: "runtime.native.stop", ...input }); return true; }
    catch (error) {
      logger.warn("runtime.native.stop_failed", { spaceId: input.spaceId, turnId: input.turnId, error });
      return false;
    }
  }
  function stopTask(input: Omit<RuntimeNativeTaskStop, "type">): boolean {
    const registration = registrations.get(input.spaceId);
    if (!registration?.record.client?.taskStop) return false;
    try { send(registration.socket, { type: "runtime.native.task.stop", ...input }); return true; }
    catch (error) {
      logger.warn("runtime.native.task_stop_failed", { spaceId: input.spaceId, taskId: input.taskId, error });
      return false;
    }
  }
  /** Forward a person's approval decision or answer to the Space's Runtime if it is connected here. */
  function decide(input: RuntimeApprovalDecision | RuntimeAskSettled | RuntimeTurnSettled): boolean {
    const registration = registrations.get(input.spaceId);
    if (!registration) return false;
    try { send(registration.socket, input); return true; }
    catch (error) {
      logger.warn("runtime.decision_failed", { type: input.type, spaceId: input.spaceId, turnId: input.turnId, error });
      return false;
    }
  }
  function settle(input: RuntimeTurnSettled): boolean {
    const client = registrations.get(input.spaceId)?.record.client;
    if (client?.durableDelivery) return decide(input);
    return input.resolved && stop({ spaceId: input.spaceId, sessionId: input.sessionId, turnId: input.turnId });
  }
  /** Tell every Runtime this pod is going away, so its logs name the cause and it reconnects at once. */
  async function closeAll() {
    await Promise.allSettled([...registrations].map(async ([spaceId, registration]) => {
      registrations.delete(spaceId);
      for (const peer of registration.peers.values()) peer.close(1012, "Gateway restarting");
      registration.socket.close(1012, "Gateway restarting");
      await deps.release(spaceId, registration.record);
    }));
  }
  function refreshCatalog(frame: RuntimeCatalogRefresh) {
    const registration = registrations.get(frame.spaceId);
    if (registration?.record.connectionId === frame.connectionId && registration.record.client?.catalogRefresh) send(registration.socket, frame);
  }
  function importChats(frame: RuntimeChatImport) {
    const registration = registrations.get(frame.spaceId);
    if (registration?.record.connectionId === frame.connectionId && registration.record.chatSync) send(registration.socket, frame);
  }
  return { control, peer, stop, stopTask, decide, settle, refreshCatalog, importChats, closeAll };
}
