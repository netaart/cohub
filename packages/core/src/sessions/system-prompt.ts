import { and, desc, eq, gte, lte } from "drizzle-orm";
import type { PostgresJsDatabase } from "drizzle-orm/postgres-js";
import { sessionTurnSegments, sessionTurns } from "@cohub/db";
import { readSystemPrompt, type SystemPrompt } from "@cohub/protocol/model";

type Database = Pick<PostgresJsDatabase<Record<string, unknown>>, "select">;

export async function readSessionSystemPrompt(db: Database, sessionId: string): Promise<(SystemPrompt & { turnId: string }) | null> {
  const segments = await db.select({
    sourceSessionId: sessionTurnSegments.sourceSessionId,
    fromSequence: sessionTurnSegments.fromSequence,
    toSequence: sessionTurnSegments.toSequence,
  }).from(sessionTurnSegments).where(eq(sessionTurnSegments.sessionId, sessionId)).orderBy(desc(sessionTurnSegments.ordinal));
  const ranges = segments.length ? segments : [{ sourceSessionId: sessionId, fromSequence: 1, toSequence: null }];
  for (const range of ranges) {
    const [row] = await db.select({ id: sessionTurns.id, userContent: sessionTurns.userContent, meta: sessionTurns.meta }).from(sessionTurns)
      .where(and(
        eq(sessionTurns.sessionId, range.sourceSessionId),
        eq(sessionTurns.executionKind, "system_prompt"),
        gte(sessionTurns.sequence, range.fromSequence),
        range.toSequence == null ? undefined : lte(sessionTurns.sequence, range.toSequence),
      ))
      .orderBy(desc(sessionTurns.sequence)).limit(1);
    const prompt = row ? readSystemPrompt(row.userContent, row.meta) : null;
    if (row) return prompt ? { ...prompt, turnId: row.id } : null;
  }
  return null;
}

export async function readSystemPromptTurn(db: Database, turnId: string): Promise<SystemPrompt | null> {
  const [row] = await db.select({ userContent: sessionTurns.userContent, meta: sessionTurns.meta }).from(sessionTurns)
    .where(and(eq(sessionTurns.id, turnId), eq(sessionTurns.executionKind, "system_prompt"))).limit(1);
  return row ? readSystemPrompt(row.userContent, row.meta) : null;
}
