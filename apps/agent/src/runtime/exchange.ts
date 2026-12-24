import { randomUUID } from "node:crypto";
import { setTimeout as delay } from "node:timers/promises";
import WebSocket from "ws";
import { RUNTIME_MAX_FRAME_BYTES, RUNTIME_NOT_FORWARDED_CLOSE, runtimeEventSchema, runtimeReadySchema, type RuntimeCommand, type RuntimeExecutionEvent, type RuntimeTurnInput } from "@cohub/protocol";

export class RuntimeExecutionUncertainError extends Error {}
export class RuntimeResultUnavailableError extends RuntimeExecutionUncertainError {}
export class RuntimeNotStartedError extends Error {}
export type RuntimeExchangeOptions = {
  input: RuntimeTurnInput;
  endpoint: () => Promise<string>;
  headers?: Record<string, string>;
  signal: AbortSignal;
  event: (event: RuntimeExecutionEvent, send: (command: RuntimeCommand) => void, requestId: string) => Promise<void>;
  requestId?: string;
  recovery?: boolean;
  persisted?: () => number[] | undefined;
  /** The Runtime reported a recovered Turn as still running; the exchange now waits for its result. */
  onRunning?: () => Promise<void>;
  onAcknowledgementError?: (error: unknown) => void;
  handshakeMs?: number;
  heartbeatMs?: number;
  ackMs?: number;
  reconnectMs?: number;
  dispatchRetryMs?: number;
};

const RECONNECT_MS = 60_000;

/** A reconnect can only observe/replay a known execution, never restart model or tool work. */
export async function exchangeRuntimeTurn(options: RuntimeExchangeOptions): Promise<void> {
  const requestId = options.requestId ?? randomUUID();
  const handshakeMs = options.handshakeMs ?? 15_000;
  const heartbeatMs = options.heartbeatMs ?? 10_000;
  const ackMs = options.ackMs ?? 15_000;
  let started = false;
  let completed = false;
  let reconnectMs = options.reconnectMs ?? RECONNECT_MS;
  let disconnectedAt: number | null = null;
  let undispatchedSince: number | null = null;
  let finalError: unknown = null;
  const received = new Set<number>();
  for (;;) {
    let acknowledged = false;
    let socket: WebSocket | null = null;
    let chain = Promise.resolve();
    let settled = false;
    let pingTimer: ReturnType<typeof setInterval> | undefined;
    let phaseTimer: ReturnType<typeof setTimeout> | undefined;
    let abortTimer: ReturnType<typeof setTimeout> | undefined;
    let onAbort = () => {};
    let unreachable = false;
    let notForwarded = false;
    const startedBefore: boolean = started;
    try {
      if (!started) options.signal.throwIfAborted();
      const endpoint = await options.endpoint();
      socket = new WebSocket(endpoint, { headers: options.headers, maxPayload: RUNTIME_MAX_FRAME_BYTES, handshakeTimeout: handshakeMs });
      const connection = socket;
      const expectedConnectionId = new URL(endpoint).searchParams.get("connection");
      let ready = false;
      let running = false;
      await new Promise<void>((resolve, reject) => {
        const finish = (error?: unknown) => {
          if (settled) return;
          settled = true;
          if (error) reject(error); else resolve();
        };
        const send = (command: RuntimeCommand) => {
          if (command.type === "turn.ack") completed = true;
          if (settled || connection.readyState !== WebSocket.OPEN) throw new Error("Runtime transport closed");
          const data = JSON.stringify(command);
          if (Buffer.byteLength(data) + connection.bufferedAmount > RUNTIME_MAX_FRAME_BYTES) throw new Error("Runtime transfer limit exceeded");
          connection.send(data);
          if (command.type === "turn.ack") {
            clearTimeout(phaseTimer);
            phaseTimer = setTimeout(() => finish(new Error("Runtime acknowledgement timed out")), ackMs);
          }
        };
        const awaitProgress = () => {
          if (!options.recovery || running || completed) return;
          clearTimeout(phaseTimer);
          phaseTimer = setTimeout(() => finish(new RuntimeExecutionUncertainError("Runtime result is not available yet")), ackMs);
        };
        const awaitCancellation = () => {
          clearTimeout(abortTimer);
          abortTimer = setTimeout(() => finish(new Error("Runtime cancellation acknowledgement timed out")), ackMs);
        };
        onAbort = () => {
          if (!started) { finish(new Error("Runtime execution cancelled before dispatch")); return; }
          if (connection.readyState === WebSocket.OPEN && !completed) {
            try { send({ type: "turn.abort", requestId }); } catch { /* Reconnect will send cancellation again. */ }
            awaitCancellation();
          }
        };
        options.signal.addEventListener("abort", onAbort, { once: true });
        phaseTimer = setTimeout(() => finish(new Error("Runtime handshake timed out")), handshakeMs);
        let alive = true;
        connection.on("pong", () => {
          alive = true;
          // Only a link that has held renews the budget; one that drops after every reconnect must still run out.
          if (ready && !options.recovery && !options.signal.aborted) disconnectedAt = null;
        });
        pingTimer = setInterval(() => {
          if (!alive) { connection.terminate(); return; }
          alive = false;
          if (connection.readyState === WebSocket.OPEN) connection.ping();
        }, heartbeatMs);
        connection.on("message", (data) => {
          chain = chain.then(async () => {
            if (settled) return;
            const frame = JSON.parse(data.toString()) as { type?: string; requestId?: string; event?: unknown };
            if (frame.type === "runtime.ready") {
              const hello = runtimeReadySchema.parse(frame);
              if (hello.connectionId !== expectedConnectionId) throw new Error("Runtime connection identity mismatch");
              if (ready) return;
              ready = true;
              clearTimeout(phaseTimer);
              const persistedOrdinals = options.persisted?.();
              if (options.recovery) {
                const { spaceId, sessionId, turnId, harness } = options.input;
                send({ type: "turn.recover", requestId, persistedOrdinals, execution: { spaceId, sessionId, turnId, harness }, traceContext: options.input.traceContext });
                awaitProgress();
              } else send({ type: "turn.start", requestId, persistedOrdinals, resumeOnly: started, input: options.input });
              started = true;
              if (options.signal.aborted) onAbort();
              return;
            }
            if (!ready) throw new Error("Runtime handshake is incomplete");
            if (frame.type !== "runtime.event" || frame.requestId !== requestId) throw new Error("Runtime event identity mismatch");
            const event = runtimeEventSchema.parse(frame.event);
            awaitProgress();
            if (event.type === "turn.error") {
              finalError = event.notStarted ? new RuntimeNotStartedError(event.message) : event.uncertain ? new RuntimeResultUnavailableError(event.message) : new Error(event.message);
              finish(finalError);
              return;
            }
            if (event.type === "turn.running") {
              if (!options.recovery) throw new Error("Unexpected Runtime recovery event");
              running = true;
              clearTimeout(phaseTimer);
              await options.onRunning?.();
              reconnectMs = RECONNECT_MS;
              disconnectedAt = null;
              return;
            }
            if (event.type === "turn.acknowledged") {
              if (!completed) throw new Error("Runtime acknowledged an unfinished turn");
              acknowledged = true; finish(); return;
            }
            await options.event(event, send, requestId);
            if (event.type === "turn.end") completed = true;
            else if (event.type === "message.commit") {
              if (!received.has(event.message.ordinal)) disconnectedAt = null;
              received.add(event.message.ordinal);
              if (abortTimer) awaitCancellation();
              awaitProgress();
            }
          }).catch((error) => finish(error));
        });
        connection.once("error", (error) => { unreachable ||= !ready; finish(error); });
        connection.once("close", (code) => {
          notForwarded = code === RUNTIME_NOT_FORWARDED_CLOSE;
          unreachable ||= !ready || notForwarded;
          void chain.then(() => finish(new Error("Runtime connection closed"))).catch(finish);
        });
        if (options.signal.aborted) onAbort();
      });
    } catch (error) {
      if (finalError) {
        if (completed) {
          options.onAcknowledgementError?.(finalError);
          return;
        }
        throw finalError;
      }
      if (options.recovery && options.signal.aborted) throw error;
      if (notForwarded) started = startedBefore;
      if (!started) {
        undispatchedSince ??= Date.now();
        if (!unreachable || options.signal.aborted || Date.now() - undispatchedSince >= (options.dispatchRetryMs ?? 10_000)) throw error;
      } else {
        disconnectedAt ??= Date.now();
        if (Date.now() - disconnectedAt >= reconnectMs) {
          if (completed) return; // Durable completion must not be downgraded because an ack was lost.
          throw new RuntimeExecutionUncertainError("Runtime disconnected; original execution is not replayed and requires reconciliation", { cause: error });
        }
      }
    } finally {
      settled = true;
      options.signal.removeEventListener("abort", onAbort);
      clearTimeout(phaseTimer); clearTimeout(abortTimer); clearInterval(pingTimer);
      socket?.terminate();
      await chain.catch(() => undefined);
    }
    if (acknowledged) return;
    await delay(Math.min(500, reconnectMs));
  }
}
