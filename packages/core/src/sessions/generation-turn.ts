import { and, eq, inArray, ne, sql } from "drizzle-orm";
import type { PostgresJsDatabase } from "drizzle-orm/postgres-js";
import { sessionMessages, sessionTurns, spaceSessions } from "@cohub/db";
import type { ContentBlock, Usage } from "@cohub/protocol/core";
import type { GenerationReceipt } from "@cohub/protocol/model";
import {
  buildGenerationResultMessage,
  type GenerationContentBlock,
  type GenerationUsageBilling,
} from "@cohub/protocol/generation";
import { sanitizeContentBlocksForPostgresJson } from "../content/sanitize.js";

type Database = PostgresJsDatabase<Record<string, unknown>>;
type Transaction = Parameters<Parameters<Database["transaction"]>[0]>[0];
type TurnRow = typeof sessionTurns.$inferSelect;

export type GenerationTaskFacts = {
  requestId?: string;
  officialCostUsd?: number;
  billing?: GenerationUsageBilling;
};

export type GenerationTaskOutcome = {
  taskRunId: string;
  model: string;
  provider?: string | null;
  parameters?: Record<string, unknown>;
} & (
  | { status: "completed"; output: GenerationContentBlock[]; facts: GenerationTaskFacts }
  | { status: "failed"; error: string }
);

export const generationResultMessageKey = (taskRunId: string) => `generation:${taskRunId}:result`;

const TERMINAL = new Set(["completed", "failed"]);

function record(value: unknown): Record<string, unknown> | null {
  return value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : null;
}

export function generationTurnTaskIds(meta: unknown, fallback?: string): string[] {
  const value = record(meta);
  const ids = Array.isArray(value?.generationTaskIds)
    ? value.generationTaskIds.filter((id): id is string => typeof id === "string" && id.length > 0)
    : [];
  if (ids.length > 0) return ids;
  if (typeof value?.generationTaskId === "string") return [value.generationTaskId];
  return fallback ? [fallback] : [];
}

function textFromContent(content: ContentBlock[]) {
  return content
    .flatMap((block) => (block.type === "text" && typeof block.text === "string" ? [block.text] : []))
    .join("\n")
    .trim() || null;
}

const sum = (values: number[]) => values.reduce((total, value) => total + value, 0);
const isCharged = (billing: GenerationUsageBilling) => billing.status === "recorded" || billing.status === "overage";

function mergeBilling(list: GenerationUsageBilling[]): GenerationUsageBilling {
  const [first] = list as [GenerationUsageBilling, ...GenerationUsageBilling[]];
  if (list.length === 1) return first;
  const charged = list.filter(isCharged);
  const pending = list.filter((billing) => billing.status === "skipped" && billing.reason === "record_failed");
  const quotas = list.flatMap((billing) => (billing.quota ? [billing.quota] : []));
  const costs = list.flatMap((billing) => (typeof billing.officialCostUsd === "number" ? [billing.officialCostUsd] : []));
  const multipliers = new Set(list.map((billing) => billing.discountMultiplier));
  const reasons = new Set(list.map((billing) => billing.reason ?? null));
  const status = pending.length > 0
    ? { status: "skipped" as const, reason: "record_failed", amountUsd: sum([...charged, ...pending].map((billing) => billing.amountUsd)) }
    : charged.length > 0
      ? { status: charged.some((billing) => billing.status === "overage") ? "overage" as const : "recorded" as const, amountUsd: sum(charged.map((billing) => billing.amountUsd)) }
      : { status: "skipped" as const, reason: reasons.size === 1 ? first.reason ?? null : null, amountUsd: sum(list.map((billing) => billing.amountUsd)) };
  return {
    usageType: first.usageType,
    ...status,
    ...(costs.length > 0 ? { officialCostUsd: sum(costs) } : {}),
    ...(multipliers.size === 1 && first.discountMultiplier !== undefined ? { discountMultiplier: first.discountMultiplier } : {}),
    ...(quotas[0]
      ? { quota: { tokenType: quotas[0].tokenType, requested: sum(quotas.map((quota) => quota.requested)), covered: sum(quotas.map((quota) => quota.covered)) } }
      : {}),
  };
}

export function mergeGenerationTaskFacts(list: GenerationTaskFacts[]): GenerationTaskFacts | null {
  if (list.length <= 1) return list[0] ?? null;
  const costs = list.flatMap((facts) => (typeof facts.officialCostUsd === "number" ? [facts.officialCostUsd] : []));
  const billings = list.flatMap((facts) => (facts.billing ? [facts.billing] : []));
  return {
    ...(costs.length > 0 ? { officialCostUsd: sum(costs) } : {}),
    ...(billings.length > 0 ? { billing: mergeBilling(billings) } : {}),
  };
}

function usageOf(facts: GenerationTaskFacts[]): Usage | null {
  const charged = facts.flatMap((item) => (item.billing && isCharged(item.billing) ? [item.billing.amountUsd] : []));
  return charged.length > 0 ? { cost: { total: sum(charged) } } as Usage : null;
}

function factsOf(meta: unknown): GenerationTaskFacts | null {
  return record(record(meta)?.generation) as GenerationTaskFacts | null;
}

async function readTaskResults(tx: Transaction, sessionId: string, taskIds: string[]) {
  const rows = await tx.select({ key: sessionMessages.idempotencyKey, content: sessionMessages.content, meta: sessionMessages.meta })
    .from(sessionMessages)
    .where(and(eq(sessionMessages.sessionId, sessionId), inArray(sessionMessages.idempotencyKey, taskIds.map(generationResultMessageKey))));
  const byKey = new Map(rows.map((row) => [row.key, row]));
  const results = taskIds.map((id) => byKey.get(generationResultMessageKey(id)));
  const statuses = results.map((row) => record(row?.meta)?.generationStatus);
  const facts = results.flatMap((row) => {
    const value = factsOf(row?.meta);
    return value ? [value] : [];
  });
  const content = results.flatMap((row) => row?.content ?? []);
  const lastCompleted = [...results].reverse().find((row) => record(row?.meta)?.generationStatus === "completed");
  return {
    content,
    text: textFromContent(content),
    previewText: lastCompleted ? textFromContent(lastCompleted.content) : null,
    settled: statuses.every((status) => TERMINAL.has(String(status))),
    completed: statuses.some((status) => status === "completed"),
    usage: usageOf(facts),
    generation: mergeGenerationTaskFacts(facts),
  };
}

async function upsertResultMessage(tx: Transaction, input: {
  sessionId: string;
  turnId: string;
  taskRunId: string;
  content: ContentBlock[];
  text: string | null;
  model: string;
  meta: Record<string, unknown>;
  completedAt: Date;
}) {
  const key = generationResultMessageKey(input.taskRunId);
  const values = { content: input.content, text: input.text, model: input.model, meta: input.meta, completedAt: input.completedAt };
  const [updated] = await tx.update(sessionMessages).set(values)
    .where(and(eq(sessionMessages.sessionId, input.sessionId), eq(sessionMessages.idempotencyKey, key)))
    .returning({ id: sessionMessages.id });
  if (updated) return;
  const [sequence] = await tx.select({ max: sql<number>`coalesce(max(${sessionMessages.sequence}), 0)::int` })
    .from(sessionMessages).where(eq(sessionMessages.sessionId, input.sessionId));
  await tx.insert(sessionMessages).values({
    ...values,
    sessionId: input.sessionId,
    turnId: input.turnId,
    role: "assistant",
    sequence: (sequence?.max ?? 0) + 1,
    idempotencyKey: key,
  });
}

/** Sibling tasks finish concurrently: the turn row stays locked while its view is rebuilt, and it settles once every task has. */
export async function settleGenerationTurnTask(db: Database, input: {
  sessionId: string;
  turnId: string;
  outcome: GenerationTaskOutcome;
}): Promise<{ turn: TurnRow; settled: boolean } | null> {
  const { sessionId, turnId, outcome } = input;
  return db.transaction(async (tx) => {
    const [turn] = await tx.select().from(sessionTurns).where(and(
      eq(sessionTurns.id, turnId),
      eq(sessionTurns.sessionId, sessionId),
      eq(sessionTurns.executionKind, "direct_generation"),
      inArray(sessionTurns.status, ["queued", "running"]),
    )).for("update");
    if (!turn) return null;

    const message = buildGenerationResultMessage({
      taskId: outcome.taskRunId,
      model: outcome.model,
      provider: outcome.provider ?? null,
      parameters: outcome.parameters,
      ...(outcome.status === "completed"
        ? { status: "completed" as const, result: outcome.output }
        : { status: "failed" as const, error: { message: outcome.error } }),
    });
    const content = sanitizeContentBlocksForPostgresJson(message.content);
    const completedAt = new Date();
    const facts = outcome.status === "completed" && Object.keys(outcome.facts).length > 0 ? outcome.facts : null;
    await upsertResultMessage(tx, {
      sessionId,
      turnId,
      taskRunId: outcome.taskRunId,
      content,
      text: textFromContent(content),
      model: outcome.model,
      meta: {
        ...message.meta,
        messageKind: "generation_result",
        turnId,
        generationTaskId: outcome.taskRunId,
        generationStatus: outcome.status,
        ...(facts ? { generation: facts } : {}),
      },
      completedAt,
    });

    const view = await readTaskResults(tx, sessionId, generationTurnTaskIds(turn.meta, outcome.taskRunId));
    const status = view.completed ? "completed" : "failed";
    const completedAtIso = completedAt.toISOString();
    const [updated] = await tx.update(sessionTurns).set({
      assistantContent: view.content,
      assistantText: view.text,
      model: outcome.model,
      ...(outcome.provider !== undefined ? { provider: outcome.provider } : {}),
      finalUsage: view.usage,
      totalUsage: view.usage,
      ...(view.generation ? { meta: sql`coalesce(${sessionTurns.meta}, '{}'::jsonb) || ${JSON.stringify({ generation: view.generation })}::jsonb` } : {}),
      ...(view.settled
        ? {
            status,
            errorMessage: status === "failed" && outcome.status === "failed" ? outcome.error : null,
            summary: { text: view.text, finishReason: status },
            completedAt,
            durationMs: sql<number>`greatest(0, floor(extract(epoch from (${completedAtIso}::timestamptz - ${sessionTurns.startedAt})) * 1000)::int)`,
          }
        : {}),
      updatedAt: completedAt,
    }).where(eq(sessionTurns.id, turn.id)).returning();
    if (!updated) return null;
    if (view.settled) {
      await tx.update(spaceSessions).set({ latestMessageText: view.previewText ?? textFromContent(content), lastMessageAt: completedAt, updatedAt: completedAt })
        .where(eq(spaceSessions.id, sessionId));
    }
    return { turn: updated, settled: view.settled };
  });
}

export async function recordGenerationTurnTaskBilling(db: Database, input: {
  sessionId: string;
  turnId: string;
  taskRunId: string;
  billing: GenerationUsageBilling;
}): Promise<TurnRow | null> {
  const { sessionId, turnId, taskRunId, billing } = input;
  return db.transaction(async (tx) => {
    const [turn] = await tx.select().from(sessionTurns).where(and(
      eq(sessionTurns.id, turnId),
      eq(sessionTurns.sessionId, sessionId),
      eq(sessionTurns.executionKind, "direct_generation"),
    )).for("update");
    if (!turn) return null;
    const taskIds = generationTurnTaskIds(turn.meta, taskRunId);
    const key = generationResultMessageKey(taskRunId);
    const [message] = await tx.select({ id: sessionMessages.id, meta: sessionMessages.meta }).from(sessionMessages)
      .where(and(eq(sessionMessages.sessionId, sessionId), eq(sessionMessages.idempotencyKey, key))).limit(1);
    if (message) {
      const facts = factsOf(message.meta) ?? (taskIds.length === 1 ? factsOf(turn.meta) : null) ?? {};
      await tx.update(sessionMessages).set({ meta: { ...record(message.meta), generation: { ...facts, billing } } })
        .where(eq(sessionMessages.id, message.id));
    }
    const view = await readTaskResults(tx, sessionId, taskIds);
    const [updated] = await tx.update(sessionTurns).set({
      finalUsage: view.usage,
      totalUsage: view.usage,
      ...(view.generation ? { meta: sql`coalesce(${sessionTurns.meta}, '{}'::jsonb) || ${JSON.stringify({ generation: view.generation })}::jsonb` } : {}),
      updatedAt: new Date(),
    }).where(eq(sessionTurns.id, turn.id)).returning();
    return updated ?? null;
  });
}

const objectOr = (value: ReturnType<typeof sql>) => sql`case when jsonb_typeof(${value}) = 'object' then ${value} else '{}'::jsonb end`;

export async function recordTurnGenerationReceipts(db: Database, input: {
  sessionId: string;
  turnId: string;
  receipts: Record<string, GenerationReceipt>;
}): Promise<TurnRow | null> {
  const metrics = objectOr(sql`${sessionTurns.meta}->'metrics'`);
  const generations = objectOr(sql`${sessionTurns.meta}->'metrics'->'generations'`);
  const [turn] = await db.update(sessionTurns).set({
    meta: sql`coalesce(${sessionTurns.meta}, '{}'::jsonb) || jsonb_build_object('metrics', '{"version":1}'::jsonb || ${metrics} || jsonb_build_object('generations', ${generations} || ${JSON.stringify(input.receipts)}::jsonb))`,
    updatedAt: new Date(),
  }).where(and(
    eq(sessionTurns.id, input.turnId),
    eq(sessionTurns.sessionId, input.sessionId),
    ne(sessionTurns.executionKind, "direct_generation"),
  )).returning();
  return turn ?? null;
}
