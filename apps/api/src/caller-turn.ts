import type { Context } from "hono";
import { and, eq } from "drizzle-orm";
import { sessionTurns } from "@cohub/db";
import { isOutsideSource } from "@cohub/protocol";
import { db } from "./db/index.js";
import { getExecutionPrincipal } from "./lib/middleware.js";
import { getRequestSource } from "./lib/request-source.js";

const record = (value: unknown): Record<string, unknown> =>
  value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : {};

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
    reachable: !record(meta.context).auth && !isOutsideSource(typeof meta.source === "string" ? meta.source : ""),
  };
}
