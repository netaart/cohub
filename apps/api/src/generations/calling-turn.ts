import { and, eq, inArray } from "drizzle-orm";
import { sessionTurns, taskRuns } from "@cohub/db";
import type { HookAudience, TurnSpend } from "@cohub/protocol";
import { GENERATION_TASK_TYPE, type GenerationTaskData, type GenerationTaskResult } from "@cohub/protocol/generation";
import { readTurnMetrics } from "@cohub/protocol/model";
import type { PostgresJsDatabase } from "drizzle-orm/postgres-js";

const sum = (amounts: number[]) => Number(amounts.reduce((total, amount) => total + amount, 0).toFixed(6));

/** What a hook sees of the Turn behind a generation. One is charged only once it succeeds, so unfinished ones count at their quotes. */
export async function readCallingTurn(db: Pick<PostgresJsDatabase<Record<string, unknown>>, "select">, turnId: string): Promise<{ spend: TurnSpend; env: HookAudience["env"] }> {
  const [[turn], runs] = await Promise.all([
    db.select({ meta: sessionTurns.meta }).from(sessionTurns).where(eq(sessionTurns.id, turnId)).limit(1),
    db.select({ status: taskRuns.status, payload: taskRuns.payload, result: taskRuns.result }).from(taskRuns)
      .where(and(eq(taskRuns.turnId, turnId), eq(taskRuns.taskType, GENERATION_TASK_TYPE), inArray(taskRuns.status, ["pending", "running", "completed"]))),
  ]);
  const quotes = runs.filter((run) => run.status !== "completed").map((run) => (run.payload.data as GenerationTaskData | undefined)?.quoteUsd ?? null);
  const spend = {
    modelUsd: sum(Object.values(readTurnMetrics(turn?.meta)?.requests ?? {}).map((request) => request.usage?.cost?.total ?? 0)),
    generationUsd: sum(runs.map((run) => (run.result as GenerationTaskResult | null)?.billing?.amountUsd ?? 0)),
    pendingUsd: quotes.some((quote) => quote === null) ? null : sum(quotes as number[]),
  };
  return { spend, env: (turn?.meta as { env?: HookAudience["env"] } | null)?.env ?? null };
}
