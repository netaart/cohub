import { and, desc, eq, inArray, isNotNull, isNull, lte, sql, TransactionRollbackError } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import type { PostgresJsDatabase } from "drizzle-orm/postgres-js";
import { sessionAsks } from "@cohub/db";
import type { AskAnswer } from "@cohub/protocol";

type Database = PostgresJsDatabase<Record<string, unknown>>;

export type GenerationPermitAsk = { id: string; answers: Record<string, AskAnswer>; answeredBy: string; data: unknown };

export async function findGenerationPermits(db: Pick<Database, "select">, input: { sessionId: string; digest: string }) {
  const rows = await db.select().from(sessionAsks)
    .where(and(eq(sessionAsks.sessionId, input.sessionId), eq(sessionAsks.subjectDigest, input.digest), isNull(sessionAsks.consumedAt), eq(sessionAsks.status, "answered")))
    .orderBy(desc(sessionAsks.answeredAt));
  const permits = new Map<string, { quoteUsd: number | null; ask: GenerationPermitAsk }>();
  for (const row of rows) {
    const path = (row.trigger as { path?: string } | null)?.path;
    if (!path || permits.has(path) || !row.answers || !row.answeredBy) continue;
    permits.set(path, {
      quoteUsd: row.subject?.quoteUsd ?? null,
      ask: { id: row.id, answers: row.answers, answeredBy: row.answeredBy, data: (row.heldResume as { data?: unknown } | null)?.data ?? null },
    });
  }
  return permits;
}

/** What one person answered hooks in a Session: the hook at `path` gets its own answers, latest first. */
export async function findHookAnswers(db: Pick<Database, "select">, input: { sessionId: string; userId: string }) {
  const rows = await db.select({ path: sql<string>`${sessionAsks.trigger}->>'path'`, answers: sessionAsks.answers }).from(sessionAsks)
    .where(and(eq(sessionAsks.sessionId, input.sessionId), eq(sessionAsks.answeredBy, input.userId), eq(sessionAsks.status, "answered"), isNotNull(sessionAsks.trigger)))
    .orderBy(desc(sessionAsks.answeredAt));
  return (path: string) => rows.flatMap((row) => row.path === path && row.answers ? [row.answers] : []);
}

export async function consumeGenerationPermits(db: Pick<Database, "transaction">, input: { askIds: string[]; by: string }) {
  return db.transaction(async (tx) => {
    const rows = await tx.update(sessionAsks).set({ consumedAt: new Date(), consumedBy: input.by, updatedAt: new Date() })
      .where(and(inArray(sessionAsks.id, input.askIds), isNull(sessionAsks.consumedAt))).returning({ id: sessionAsks.id });
    if (rows.length === input.askIds.length) return true;
    tx.rollback();
    return false;
  }).catch((error: unknown) => {
    if (error instanceof TransactionRollbackError) return false;
    throw error;
  });
}

export async function releaseGenerationPermits(db: Pick<Database, "update">, input: { askIds: string[]; by: string }) {
  await db.update(sessionAsks).set({ consumedAt: null, consumedBy: null, updatedAt: new Date() })
    .where(and(inArray(sessionAsks.id, input.askIds), eq(sessionAsks.consumedBy, input.by)));
}

export async function spendRefusedPermits(db: Pick<Database, "select" | "update">, input: { sessionId: string; digest: string; path: string; askId: string; by: string }) {
  const refused = alias(sessionAsks, "refused");
  await db.update(sessionAsks).set({ consumedAt: new Date(), consumedBy: input.by, updatedAt: new Date() })
    .where(and(
      eq(sessionAsks.sessionId, input.sessionId), eq(sessionAsks.subjectDigest, input.digest), eq(sessionAsks.status, "answered"), isNull(sessionAsks.consumedAt),
      sql`${sessionAsks.trigger}->>'path' = ${input.path}`,
      lte(sessionAsks.answeredAt, db.select({ answeredAt: refused.answeredAt }).from(refused).where(eq(refused.id, input.askId))),
    ));
}
