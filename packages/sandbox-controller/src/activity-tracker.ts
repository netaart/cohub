import type { RpcMethod } from "@cohub/protocol/sandbox";
import type { SandboxActivityReason } from "./index.js";

export const DEFAULT_SANDBOX_ACTIVITY_THROTTLE_MS = 30_000;
export const DEFAULT_SANDBOX_ACTIVITY_KEEPALIVE_MS = 30_000;
export const DEFAULT_SANDBOX_ACTIVITY_END_FLUSH_MIN_GAP_MS = 5_000;
export const DEFAULT_SANDBOX_ACTIVITY_TRAILING_DELAY_MS = 2_000;
export const DEFAULT_SANDBOX_ACTIVITY_MIN_TRAILING_GAP_MS = 1_000;

export type SandboxActivityWriteInput = {
  spaceId: string;
  reason: SandboxActivityReason;
  rpcMethod?: RpcMethod | string | null;
  at?: Date;
};

export type SandboxActivityTrackerOptions = {
  recordActivity: (input: SandboxActivityWriteInput) => Promise<unknown>;
  onError?: (error: unknown, input: SandboxActivityWriteInput) => void;
  throttleMs?: number;
  keepaliveIntervalMs?: number;
  endFlushMinGapMs?: number;
  trailingDelayMs?: number;
  minTrailingGapMs?: number;
  now?: () => number;
};

type PendingWrite = {
  reason: SandboxActivityReason;
  rpcMethod: RpcMethod | string | null;
  at: number;
};

type SpaceActivityEntry = {
  inFlight: number;
  lastAttemptAt: number;
  lastReason: SandboxActivityReason;
  lastRpcMethod: RpcMethod | string | null;
  pendingEndAt: number | null;
  keepaliveTimer: ReturnType<typeof setTimeout> | null;
  trailingTimer: ReturnType<typeof setTimeout> | null;
  evictTimer: ReturnType<typeof setTimeout> | null;
  writeInFlight: boolean;
  pendingWrite: PendingWrite | null;
};

function unrefTimer(timer: ReturnType<typeof setTimeout> | null) {
  (timer as { unref?: () => void } | null)?.unref?.();
}

export function createSandboxActivityTracker(options: SandboxActivityTrackerOptions) {
  const throttleMs = Math.max(0, options.throttleMs ?? DEFAULT_SANDBOX_ACTIVITY_THROTTLE_MS);
  const keepaliveIntervalMs = Math.max(1, options.keepaliveIntervalMs ?? DEFAULT_SANDBOX_ACTIVITY_KEEPALIVE_MS);
  const endFlushMinGapMs = Math.max(0, options.endFlushMinGapMs ?? DEFAULT_SANDBOX_ACTIVITY_END_FLUSH_MIN_GAP_MS);
  const trailingDelayMs = Math.max(0, options.trailingDelayMs ?? DEFAULT_SANDBOX_ACTIVITY_TRAILING_DELAY_MS);
  const minTrailingGapMs = Math.max(0, options.minTrailingGapMs ?? DEFAULT_SANDBOX_ACTIVITY_MIN_TRAILING_GAP_MS);
  const now = options.now ?? (() => Date.now());
  const evictAfterMs = Math.max(throttleMs, keepaliveIntervalMs, 1_000);

  const entries = new Map<string, SpaceActivityEntry>();
  let disposed = false;

  function clearKeepalive(entry: SpaceActivityEntry) {
    if (entry.keepaliveTimer) {
      clearTimeout(entry.keepaliveTimer);
      entry.keepaliveTimer = null;
    }
  }

  function clearTrailing(entry: SpaceActivityEntry) {
    if (entry.trailingTimer) {
      clearTimeout(entry.trailingTimer);
      entry.trailingTimer = null;
    }
  }

  function clearEvict(entry: SpaceActivityEntry) {
    if (entry.evictTimer) {
      clearTimeout(entry.evictTimer);
      entry.evictTimer = null;
    }
  }

  function scheduleEvict(spaceId: string, entry: SpaceActivityEntry) {
    clearEvict(entry);
    if (disposed || entry.inFlight > 0 || entry.trailingTimer || entry.writeInFlight) return;
    entry.evictTimer = setTimeout(() => {
      entry.evictTimer = null;
      if (entries.get(spaceId) !== entry) return;
      if (entry.inFlight > 0 || entry.trailingTimer || entry.writeInFlight) return;
      if (now() - entry.lastAttemptAt >= throttleMs) {
        entries.delete(spaceId);
      } else {
        scheduleEvict(spaceId, entry);
      }
    }, evictAfterMs);
    unrefTimer(entry.evictTimer);
  }

  function scheduleKeepalive(spaceId: string, entry: SpaceActivityEntry) {
    clearKeepalive(entry);
    if (disposed || entry.inFlight <= 0 || entry.writeInFlight || entries.get(spaceId) !== entry) return;

    const delayMs = entry.lastAttemptAt === 0
      ? keepaliveIntervalMs
      : Math.max(1, keepaliveIntervalMs - (now() - entry.lastAttemptAt));

    entry.keepaliveTimer = setTimeout(() => {
      entry.keepaliveTimer = null;
      if (disposed || entries.get(spaceId) !== entry || entry.inFlight <= 0 || entry.writeInFlight) return;
      const tickAt = now();
      if (entry.lastAttemptAt > 0 && tickAt - entry.lastAttemptAt < keepaliveIntervalMs) {
        scheduleKeepalive(spaceId, entry);
        return;
      }
      scheduleWrite(spaceId, entry, {
        reason: entry.lastReason,
        rpcMethod: entry.lastRpcMethod,
        at: tickAt,
      });
    }, delayMs);
    unrefTimer(entry.keepaliveTimer);
  }

  function scheduleWrite(spaceId: string, entry: SpaceActivityEntry, payload: PendingWrite) {
    if (disposed) return;
    if (entry.writeInFlight) {
      if (!entry.pendingWrite || payload.at >= entry.pendingWrite.at) {
        entry.pendingWrite = payload;
      }
      return;
    }

    clearKeepalive(entry);
    clearEvict(entry);
    entry.writeInFlight = true;
    const attemptedAt = payload.at;
    entry.lastAttemptAt = Math.max(entry.lastAttemptAt, attemptedAt);

    const writeInput: SandboxActivityWriteInput = {
      spaceId,
      reason: payload.reason,
      rpcMethod: payload.rpcMethod,
      at: new Date(attemptedAt),
    };

    let promise: Promise<unknown>;
    try {
      promise = Promise.resolve(options.recordActivity(writeInput));
    } catch (error) {
      promise = Promise.reject(error);
    }

    void promise
      .catch((error) => {
        entry.lastAttemptAt = Math.max(entry.lastAttemptAt, now());
        try {
          options.onError?.(error, writeInput);
        } catch {}
      })
      .finally(() => {
        entry.writeInFlight = false;
        if (disposed || entries.get(spaceId) !== entry) return;
        const next = entry.pendingWrite;
        entry.pendingWrite = null;
        if (next && next.at > entry.lastAttemptAt) {
          scheduleWrite(spaceId, entry, next);
          return;
        }
        if (entry.inFlight > 0) {
          scheduleKeepalive(spaceId, entry);
          return;
        }
        scheduleEvict(spaceId, entry);
      });
  }

  function getOrCreateEntry(spaceId: string, reason: SandboxActivityReason, rpcMethod: RpcMethod | string | null) {
    let entry = entries.get(spaceId);
    if (!entry) {
      entry = {
        inFlight: 0,
        lastAttemptAt: 0,
        lastReason: reason,
        lastRpcMethod: rpcMethod,
        pendingEndAt: null,
        keepaliveTimer: null,
        trailingTimer: null,
        evictTimer: null,
        writeInFlight: false,
        pendingWrite: null,
      };
      entries.set(spaceId, entry);
    }
    return entry;
  }

  function onStart(spaceId: string, reason: SandboxActivityReason, rpcMethod: RpcMethod | string | null) {
    const entry = getOrCreateEntry(spaceId, reason, rpcMethod);
    clearTrailing(entry);
    clearEvict(entry);
    entry.inFlight += 1;
    entry.lastReason = reason;
    entry.lastRpcMethod = rpcMethod;
    entry.pendingEndAt = null;

    const currentMs = now();
    if (entry.lastAttemptAt === 0 || currentMs - entry.lastAttemptAt >= throttleMs) {
      scheduleWrite(spaceId, entry, { reason, rpcMethod, at: currentMs });
    }

    scheduleKeepalive(spaceId, entry);
  }

  function onEnd(spaceId: string, reason: SandboxActivityReason, rpcMethod: RpcMethod | string | null) {
    const entry = entries.get(spaceId);
    if (!entry || disposed) return;

    entry.inFlight = Math.max(0, entry.inFlight - 1);
    entry.lastReason = reason;
    entry.lastRpcMethod = rpcMethod;

    const finishedAt = now();
    if (entry.inFlight > 0) {
      if (entry.lastAttemptAt === 0 || finishedAt - entry.lastAttemptAt >= throttleMs) {
        scheduleWrite(spaceId, entry, { reason, rpcMethod, at: finishedAt });
      }
      scheduleKeepalive(spaceId, entry);
      return;
    }

    clearKeepalive(entry);

    const gap = finishedAt - entry.lastAttemptAt;
    if (entry.lastAttemptAt === 0 || gap >= endFlushMinGapMs) {
      entry.pendingEndAt = null;
      scheduleWrite(spaceId, entry, { reason, rpcMethod, at: finishedAt });
      scheduleEvict(spaceId, entry);
      return;
    }

    if (gap >= minTrailingGapMs) {
      entry.pendingEndAt = finishedAt;
      clearTrailing(entry);
      entry.trailingTimer = setTimeout(() => {
        entry.trailingTimer = null;
        if (disposed || entries.get(spaceId) !== entry) return;
        const endAt = entry.pendingEndAt;
        entry.pendingEndAt = null;
        if (entry.inFlight === 0 && endAt !== null && endAt > entry.lastAttemptAt) {
          scheduleWrite(spaceId, entry, {
            reason: entry.lastReason,
            rpcMethod: entry.lastRpcMethod,
            at: endAt,
          });
        }
        scheduleEvict(spaceId, entry);
      }, trailingDelayMs);
      unrefTimer(entry.trailingTimer);
      return;
    }

    scheduleEvict(spaceId, entry);
  }

  async function track<T>(
    input: { spaceId: string; reason: SandboxActivityReason; rpcMethod?: RpcMethod | string | null },
    fn: () => Promise<T>,
  ): Promise<T> {
    if (disposed) return fn();
    const rpcMethod = input.rpcMethod ?? null;
    onStart(input.spaceId, input.reason, rpcMethod);
    try {
      return await fn();
    } finally {
      onEnd(input.spaceId, input.reason, rpcMethod);
    }
  }

  function dispose() {
    disposed = true;
    for (const entry of entries.values()) {
      clearKeepalive(entry);
      clearTrailing(entry);
      clearEvict(entry);
    }
    entries.clear();
  }

  return {
    track,
    dispose,
    get size() {
      return entries.size;
    },
  };
}
