import type { Context } from "hono";
import { and, eq } from "drizzle-orm";
import { sessionTurns } from "@cohub/db";
import { readRuntimeRecovery, type PromptEnv } from "@cohub/core/sessions";
import { normalizeGenerationPolicy } from "@cohub/protocol/generation";
import { isOutsideSource } from "@cohub/protocol";
import { db } from "./db/index.js";
import { getExecutionPrincipal } from "./lib/middleware.js";
import { getRequestSource } from "./lib/request-source.js";
import { getSessionRuntimeTurn } from "./runtime.js";

const record = (value: unknown): Record<string, unknown> =>
  value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : {};

/** A Turn from a channel or acting through an App has nobody in Cohub to answer it. */
const reachable = (meta: Record<string, unknown>) =>
  !record(meta.context).auth && !isOutsideSource(typeof meta.source === "string" ? meta.source : "");

/** The Runtime a local Turn runs on belongs to this user; recorded at dispatch. */
export const runtimeOwner = (turn: { meta: unknown; userUuid: string | null }) => readRuntimeRecovery(turn.meta)?.ownerUserId ?? turn.userUuid;

/** Who a Turn's questions go to: the person who sent it, when they can answer. */
export function turnAnswerer(turn: { meta: unknown; userUuid: string | null }): string | null {
  const meta = record(turn.meta);
  const sender = typeof meta.userId === "string" && meta.userId ? meta.userId : turn.userUuid;
  return sender && reachable(meta) ? sender : null;
}

export async function readCallerTurn(c: Context, sessionId?: string) {
  const execution = getExecutionPrincipal(c);
  if (!execution?.turnId || !execution.sessionId || (sessionId && execution.sessionId !== sessionId)) return null;
  const [turn] = await db.select({ meta: sessionTurns.meta, status: sessionTurns.status }).from(sessionTurns)
    .where(and(eq(sessionTurns.id, execution.turnId), eq(sessionTurns.sessionId, execution.sessionId))).limit(1);
  if (!turn) return null;
  const meta = record(turn.meta);
  const source = getRequestSource(c);
  return {
    spaceId: execution.spaceId,
    sessionId: execution.sessionId,
    turnId: execution.turnId,
    toolCallId: turn.status === "running" && source?.turnId === execution.turnId ? source.toolCallId ?? null : null,
    reachable: reachable(meta),
    policy: normalizeGenerationPolicy(meta.generationPolicy),
    env: record(meta.env) as PromptEnv,
  };
}

/**
 * A local Harness's tools call as the Runtime's owner and name their Turn in the request source.
 * The Turn must be that Runtime's running local Turn; its questions go to whoever sent it.
 */
export async function readLocalCallerTurn(c: Context, spaceId: string, sessionId: string) {
  const source = getRequestSource(c);
  const principal = c.get("principal") as { type: string; user?: { uuid: string } } | null | undefined;
  if (getExecutionPrincipal(c) || principal?.type !== "user" || !principal.user || !source?.turnId) return null;
  const turn = await getSessionRuntimeTurn(spaceId, sessionId);
  if (!turn || turn.id !== source.turnId || turn.status !== "running" || runtimeOwner(turn) !== principal.user.uuid) return null;
  return { turnId: turn.id, answererId: turnAnswerer(turn) };
}
