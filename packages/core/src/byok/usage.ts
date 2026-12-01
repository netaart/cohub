import { sql } from "drizzle-orm";
import type { PgDatabase, PgQueryResultHKT } from "drizzle-orm/pg-core";
import { byokProviderUsageDaily } from "@cohub/db";
import type { Usage } from "@cohub/protocol/core";

// biome-ignore lint/suspicious/noExplicitAny: any Postgres driver, including transactions.
type Executor = PgDatabase<PgQueryResultHKT, any, any>;

const count = (value: unknown) => typeof value === "number" && Number.isFinite(value) && value > 0 ? Math.round(value) : 0;

/** Add one call's requests and tokens to the provider's daily totals for the user who made it. */
export async function recordByokUsage(db: Executor, input: {
  providerId: string;
  userId: string;
  at: Date;
  requests: number;
  errors: number;
  usage: Partial<Usage> | null;
}): Promise<void> {
  const tokens = {
    inputTokens: count(input.usage?.input),
    outputTokens: count(input.usage?.output),
    cacheReadTokens: count(input.usage?.cacheRead),
    totalTokens: count(input.usage?.totalTokens),
  };
  const t = byokProviderUsageDaily;
  await db.insert(t).values({
    providerId: input.providerId,
    userId: input.userId,
    day: input.at.toISOString().slice(0, 10),
    requestCount: input.requests,
    errorCount: input.errors,
    ...tokens,
  }).onConflictDoUpdate({
    target: [t.providerId, t.day, t.userId],
    set: {
      requestCount: sql`${t.requestCount} + ${input.requests}`,
      errorCount: sql`${t.errorCount} + ${input.errors}`,
      inputTokens: sql`${t.inputTokens} + ${tokens.inputTokens}`,
      outputTokens: sql`${t.outputTokens} + ${tokens.outputTokens}`,
      cacheReadTokens: sql`${t.cacheReadTokens} + ${tokens.cacheReadTokens}`,
      totalTokens: sql`${t.totalTokens} + ${tokens.totalTokens}`,
    },
  });
}
