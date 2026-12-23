import { and, eq, sql } from "drizzle-orm";
import { sessionTurns, spaceSessions } from "@cohub/db";
import { readRuntimeRecovery, runtimeRecoveryActive } from "@cohub/core/sessions";
import { AGENT_TURN_ABORT_CHANNEL, RUNTIME_TURN_SETTLED_CHANNEL, SETTLED_TURN_STATUSES, resolveHarness, type LocalHarness, type RuntimeRecoveryState, type RuntimeTurnSettled } from "@cohub/protocol";
import type { AgentRuntimeRecoveryJobData } from "@cohub/infra/agent-queue";
import { getAbortEvent } from "../abort.js";
import { db } from "../db.js";
import { redis } from "../redis.js";
import { acquireSessionLock, type SessionLock } from "../session-lock.js";
import { failSessionTurn, persistAssistantMessage, persistBatchUserMessages, publishSessionTurnsUpdated } from "../persistence.js";
import { enqueueAgentTurnJob } from "../queue.js";
import { loadClaimedTurnBatch } from "../batch.js";
import { logger } from "../logger.js";
import { RuntimeNotStartedError, RuntimeResultUnavailableError } from "./exchange.js";
import { executeRemoteHarnessTurn, markRuntimeRecovery } from "./remote-runtime.js";

const turnMeta = (turn: { meta: unknown }) => turn.meta as Record<string, unknown> | null;
const turnUserMessageId = (turn: { id: string; meta: unknown }) => {
  const meta = turnMeta(turn);
  return String(meta?.userMessageId ?? meta?.messageId ?? turn.id);
};

async function announceSettled(input: Omit<RuntimeTurnSettled, "type">) {
  await redis.publish(RUNTIME_TURN_SETTLED_CHANNEL, JSON.stringify({ type: "runtime.turn.settled", ...input } satisfies RuntimeTurnSettled))
    .catch((error: unknown) => logger.warn("[Runtime] failed to announce a settled Turn", error));
}

/** A confirmed stop is terminal: record the resolution and never read late native results. */
async function recordConfirmedStop(input: { spaceId: string; turn: typeof sessionTurns.$inferSelect; harness: LocalHarness; recovery: RuntimeRecoveryState | null; confirmedBy?: string; lock: SessionLock }): Promise<boolean> {
  const { turn, lock } = input;
  lock.signal.throwIfAborted();
  const resolution = input.recovery?.state === "confirmed_stopped"
    ? input.recovery
    : { ...input.recovery, state: "confirmed_stopped" as const, resolvedBy: input.confirmedBy, resolvedAt: new Date().toISOString() };
  const [confirmed] = await db.update(sessionTurns).set({ meta: sql`coalesce(${sessionTurns.meta}, '{}'::jsonb) || ${JSON.stringify({ runtimeRecovery: resolution })}::jsonb` })
    // A Turn that reported in since it was read is running after all, and is not settled.
    .where(and(eq(sessionTurns.id, turn.id), runtimeRecoveryActive, sql`${sessionTurns.meta}->'runtimeRecovery'->>'state' = ${input.recovery?.state ?? null}`)).returning({ id: sessionTurns.id });
  if (!confirmed) return false;
  const userMessageId = turnUserMessageId(turn);
  const batch = await loadClaimedTurnBatch({ ...turn, intent: turn.intent ?? "followup" });
  await persistBatchUserMessages({ spaceId: input.spaceId, sessionId: turn.sessionId, batch });
  lock.signal.throwIfAborted();
  await persistAssistantMessage({ spaceId: input.spaceId, spaceSessionId: turn.sessionId, turnId: turn.id, userMessageId, userId: turn.userUuid,
    idempotencyKey: `runtime-resolution:${turn.id}`, messageOrdinal: 100_000,
    event: { message: { role: "assistant", content: [{ type: "system_note", note_type: "info", text: "Runtime stopped by confirmation; prior effects remain unknown. Do not replay." }], stopReason: "aborted", meta: { runtime: "local", harness: input.harness, runtimeResolution: true, messageKind: "assistant_final" } } },
  });
  await announceSettled({ spaceId: input.spaceId, sessionId: turn.sessionId, turnId: turn.id, resolved: true });
  return true;
}

/** Reconnect a disconnected host: `turn.recover` only waits for or replays a result, never new work. */
async function recoverOrphanTurn(input: { spaceId: string; turn: typeof sessionTurns.$inferSelect; harness: LocalHarness; lock: SessionLock }): Promise<"recovered" | "attention" | "retry"> {
  const { turn, lock } = input;
  const recovery = readRuntimeRecovery(turn.meta);
  let running = false;
  const markRecovery = async (state: "executing" | "attention") => {
    await markRuntimeRecovery(turn.id, { state, ownerUserId: recovery?.ownerUserId });
    await publishSessionTurnsUpdated({ sessionId: turn.sessionId, turnIds: [turn.id] });
  };
  const onRunning = async () => {
    lock.signal.throwIfAborted();
    running = true;
    await markRecovery("executing");
    // A stop asked for while the Runtime was away never reached it.
    const stop = await getAbortEvent(turn.id);
    if (stop) await redis.publish(AGENT_TURN_ABORT_CHANNEL, JSON.stringify(stop));
  };
  try {
    const batch = await loadClaimedTurnBatch({ ...turn, intent: turn.intent ?? "followup" });
    const meta = turnMeta(turn);
    const context = meta?.context && typeof meta.context === "object" && !Array.isArray(meta.context)
      ? meta.context as Record<string, unknown>
      : null;
    const requestId = typeof context?.requestId === "string" ? context.requestId : null;
    await executeRemoteHarnessTurn({ spaceId: input.spaceId, sessionId: turn.sessionId, batch, actorUserId: turn.userUuid, harness: input.harness, accessMode: "read_only", recovery: true, onRunning, requestId, abortSignal: lock.signal, leaseSignal: lock.signal });
    return "recovered";
  } catch (error) {
    if (error instanceof RuntimeNotStartedError) {
      lock.signal.throwIfAborted();
      await failSessionTurn({ spaceId: input.spaceId, sessionId: turn.sessionId, turnId: turn.id, errorMessage: error.message });
      return "recovered";
    }
    // Nothing waits for the Turn once this returns, so it must not be left looking alive.
    if (!lock.signal.aborted && (running || recovery?.state !== "attention")) await markRecovery("attention");
    logger.debug("[Runtime] automatic reconciliation will retry", { spaceId: input.spaceId, turnId: turn.id, error });
    return error instanceof RuntimeResultUnavailableError || (running && !lock.signal.aborted) ? "attention" : "retry";
  }
}

/** Reconcile one Session as a unit; the turn identity only fences the original execution. */
export async function recoverRuntime(input: AgentRuntimeRecoveryJobData) {
  const [session] = await db.select({ id: spaceSessions.id }).from(spaceSessions)
    .where(and(eq(spaceSessions.id, input.sessionId), eq(spaceSessions.spaceId, input.spaceId))).limit(1);
  if (!session) throw new Error("Runtime recovery Session does not belong to Space");

  // Needs no lock: a settled Turn stays settled, and the Session may already be running its next one.
  const [reported] = await db.select({ status: sessionTurns.status, meta: sessionTurns.meta }).from(sessionTurns)
    .where(and(eq(sessionTurns.id, input.expectedTurnId), eq(sessionTurns.sessionId, input.sessionId))).limit(1);
  if (reported && (SETTLED_TURN_STATUSES as readonly string[]).includes(reported.status)) {
    const recovery = readRuntimeRecovery(reported.meta);
    if (recovery?.ownerUserId === input.expectedOwnerUserId) {
      await announceSettled({ spaceId: input.spaceId, sessionId: input.sessionId, turnId: input.expectedTurnId, resolved: recovery.state === "confirmed_stopped" });
    }
    return { recovered: 0, attention: 0 };
  }

  const lock = await acquireSessionLock(input.sessionId);
  if (!lock) throw new Error("Runtime recovery is waiting for the Session lock");
  let drain = false;
  try {
    const [turn] = await db.select().from(sessionTurns).where(and(
      eq(sessionTurns.id, input.expectedTurnId),
      eq(sessionTurns.sessionId, input.sessionId),
      runtimeRecoveryActive,
    )).limit(1);
    if (!turn) return { recovered: 0, attention: 0 };

    const harness = resolveHarness(turn.meta);
    const recovery = readRuntimeRecovery(turn.meta);
    if (harness !== input.expectedHarness || recovery?.ownerUserId !== input.expectedOwnerUserId) {
      throw new Error("Runtime recovery execution identity changed");
    }

    // The Turn reported in after the confirmation was asked for: it is running, not orphaned.
    if (input.confirmation && recovery.state === "executing") return { recovered: 0, attention: 0 };
    const confirmedBy = input.confirmation && recovery.state === "attention" ? input.confirmation.actorUserId : undefined;
    if (confirmedBy || recovery.state === "confirmed_stopped") {
      if (await recordConfirmedStop({ spaceId: input.spaceId, turn, harness, recovery, confirmedBy, lock })) drain = true;
      return { recovered: drain ? 1 : 0, attention: 0 };
    }

    const outcome = await recoverOrphanTurn({ spaceId: input.spaceId, turn, harness, lock });
    if (outcome === "retry") throw new Error("Runtime recovery transport is unavailable");
    if (outcome === "recovered") drain = true;
    return { recovered: outcome === "recovered" ? 1 : 0, attention: outcome === "attention" ? 1 : 0 };
  } finally {
    await lock.release();
    if (drain) await enqueueAgentTurnJob({ spaceId: input.spaceId, sessionId: input.sessionId, reason: "drain" });
  }
}
