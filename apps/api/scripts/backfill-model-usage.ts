/**
 * See docs/model-usage.md.
 *   pnpm --filter @cohub/api exec tsx scripts/backfill-model-usage.ts [--write] [--from ISO] [--to ISO]
 */
import { pathToFileURL } from "node:url";
import { recordModelUsage, toUtcHour, type ModelUsageRecord } from "@cohub/core/model-usage";
import { llmMessageUsageRecords, resolvePromptAttribution, resolveUsageActorUserId, type SubmitSessionPromptContext } from "@cohub/core/sessions";
import * as schema from "@cohub/db";
import { isLlmUsageMessage } from "@cohub/protocol";
import { modelCategoryFromDeclaration, normalizeUsageAttribution } from "@cohub/protocol/model-usage";
import { and, asc, eq, gte, inArray, isNotNull, lt, max, sql } from "drizzle-orm";
import type { PgDatabase, PgQueryResultHKT } from "drizzle-orm/pg-core";

const { generationUsageStatsHourly: generationLegacy, modelUsageBackfills: markers, modelUsageStatsHourly: usage, sessionMessages, sessionTurns, spaceSessions, tokenUsageStatsHourly: tokenLegacy } = schema;

// biome-ignore lint/suspicious/noExplicitAny: any Postgres driver, including transactions.
type Db = PgDatabase<PgQueryResultHKT, any, any>;
type Tx = Parameters<Parameters<Db["transaction"]>[0]>[0];
type Source = "token" | "generation";
type TokenRow = typeof tokenLegacy.$inferSelect;
type GenerationRow = typeof generationLegacy.$inferSelect;

const HOUR_MS = 3_600_000;
const QUIET_MS = 15 * 60_000;
const COST_TOLERANCE_USD = 1e-6;

class DryRun extends Error {}

function parseArgs(argv: string[]) {
  const values = new Map<string, string>();
  let write = false;
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (arg === "--write") write = true;
    else if (arg === "--from" || arg === "--to") {
      const value = argv[++index]?.trim();
      if (!value || Number.isNaN(Date.parse(value))) throw new Error(`${arg} needs an ISO date`);
      values.set(arg, value);
    } else throw new Error(`Unknown argument: ${arg}`);
  }
  const date = (key: string) => (values.has(key) ? new Date(values.get(key) as string) : null);
  return { write, from: date("--from"), to: date("--to") };
}

const number = (value: unknown) => {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : 0;
};

type Totals = { requests: number; succeeded: number; failed: number; input: number; output: number; cacheRead: number; cacheWrite: number; tokens: number; cost: number; costInput: number; costOutput: number; costCacheRead: number; costCacheWrite: number };

function recordTotals(records: ModelUsageRecord[]): Totals {
  const totals: Totals = { requests: 0, succeeded: 0, failed: 0, input: 0, output: 0, cacheRead: 0, cacheWrite: 0, tokens: 0, cost: 0, costInput: 0, costOutput: 0, costCacheRead: 0, costCacheWrite: 0 };
  for (const record of records) {
    totals.requests += record.requests ?? record.succeeded + record.failed;
    totals.succeeded += record.succeeded;
    totals.failed += record.failed;
    totals.input += Math.trunc(number(record.usage?.input));
    totals.output += Math.trunc(number(record.usage?.output));
    totals.cacheRead += Math.trunc(number(record.usage?.cacheRead));
    totals.cacheWrite += Math.trunc(number(record.usage?.cacheWrite));
    totals.tokens += Math.trunc(number(record.usage?.totalTokens));
    totals.cost += number(record.costUsd ?? record.usage?.cost?.total);
    totals.costInput += number(record.usage?.cost?.input);
    totals.costOutput += number(record.usage?.cost?.output);
    totals.costCacheRead += number(record.usage?.cost?.cacheRead);
    totals.costCacheWrite += number(record.usage?.cost?.cacheWrite);
  }
  return totals;
}

const sameTotals = (a: Totals, b: Totals) =>
  (["requests", "succeeded", "failed", "input", "output", "cacheRead", "cacheWrite", "tokens"] as const).every((key) => a[key] === b[key]) &&
  (["cost", "costInput", "costOutput", "costCacheRead", "costCacheWrite"] as const).every((key) => Math.abs(a[key] - b[key]) <= COST_TOLERANCE_USD);

function copyToken(row: TokenRow): ModelUsageRecord {
  return {
    at: row.bucketStartAt,
    userId: row.userId,
    spaceId: row.spaceId,
    sessionId: row.sessionId,
    operation: "unknown",
    modelCategory: "llm",
    harness: row.harness,
    credential: row.credential === "user" ? "user" : "platform",
    provider: row.provider,
    host: row.host,
    model: row.model,
    requests: row.requestCount,
    succeeded: row.successCount,
    failed: row.errorCount,
    usage: {
      input: row.inputTokens,
      output: row.outputTokens,
      cacheRead: row.cacheReadTokens,
      cacheWrite: row.cacheWriteTokens,
      totalTokens: row.totalTokens,
      cost: { input: number(row.costInput), output: number(row.costOutput), cacheRead: number(row.costCacheRead), cacheWrite: number(row.costCacheWrite), total: number(row.costTotal) },
    },
  };
}

const LEGACY_SENTINEL = "unknown";

function copyGeneration(row: GenerationRow): ModelUsageRecord {
  const category = row.usageType === "generation.music" ? "audio" : row.usageType.replace(/^generation\.?/, "");
  return {
    at: row.bucketStartAt,
    userId: row.userId === LEGACY_SENTINEL ? null : row.userId,
    spaceId: row.spaceId,
    sessionId: row.sessionId,
    operation: "unknown",
    modelCategory: modelCategoryFromDeclaration(category),
    credential: "platform",
    provider: row.provider === LEGACY_SENTINEL ? null : row.provider,
    model: row.model === LEGACY_SENTINEL ? null : row.model,
    requests: row.requestCount,
    succeeded: row.successCount,
    failed: row.errorCount,
    costUsd: number(row.costTotal),
  };
}

const groupBy = <T, K>(items: T[], key: (item: T) => K) => {
  const groups = new Map<K, T[]>();
  for (const item of items) groups.set(key(item), [...(groups.get(key(item)) ?? []), item]);
  return groups;
};

const groupKey = (record: ModelUsageRecord) =>
  [record.sessionId, record.userId, record.harness, record.credential, record.provider, record.host, record.model].map((value) => (value ?? "").trim()).join("\u001f");

async function rebuildHour(tx: Tx, hour: Date, sessionIds: string[]): Promise<Map<string, ModelUsageRecord[]>> {
  if (!sessionIds.length) return new Map();
  const rows = await tx
    .select({ message: sessionMessages, spaceId: spaceSessions.spaceId, turnMeta: sessionTurns.meta })
    .from(sessionMessages)
    .innerJoin(spaceSessions, eq(spaceSessions.id, sessionMessages.sessionId))
    .leftJoin(sessionTurns, eq(sessionTurns.id, sessionMessages.turnId))
    .where(and(
      inArray(sessionMessages.sessionId, sessionIds),
      gte(sessionMessages.createdAt, hour),
      lt(sessionMessages.createdAt, new Date(hour.getTime() + HOUR_MS)),
      isNotNull(sessionMessages.usageAggregatedAt),
    ));
  const records: ModelUsageRecord[] = [];
  for (const { message, spaceId, turnMeta } of rows) {
    if (!isLlmUsageMessage(message)) continue;
    const meta = (turnMeta ?? {}) as { context?: SubmitSessionPromptContext | null; attribution?: unknown };
    const attribution = resolvePromptAttribution({ spaceId, context: meta.context ?? null, attribution: normalizeUsageAttribution(meta.attribution) });
    const userId = await resolveUsageActorUserId(tx, message);
    records.push(...llmMessageUsageRecords(message, { spaceId, userId, attribution }));
  }
  return groupBy(records, groupKey);
}

async function planTokenHour(tx: Tx, hour: Date) {
  const legacy = await tx.select().from(tokenLegacy).where(eq(tokenLegacy.bucketStartAt, hour));
  const live = new Set((await tx.selectDistinct({ sessionId: usage.sessionId }).from(usage).where(eq(usage.bucketStartAt, hour))).map((row) => row.sessionId));
  const candidates = await rebuildHour(tx, hour, [...new Set(legacy.map((row) => row.sessionId))].filter((id) => !live.has(id)));
  const groups = groupBy(legacy.map(copyToken), groupKey);
  const records: ModelUsageRecord[] = [];
  let rebuilt = 0;
  for (const [key, copied] of groups) {
    const candidate = candidates.get(key);
    if (candidate && sameTotals(recordTotals(candidate), recordTotals(copied))) {
      records.push(...candidate);
      rebuilt += 1;
    } else records.push(...copied);
  }
  return { records, rebuilt, copied: groups.size - rebuilt };
}

async function planGenerationHour(tx: Tx, hour: Date) {
  const legacy = await tx.select().from(generationLegacy).where(eq(generationLegacy.bucketStartAt, hour));
  return { records: legacy.map(copyGeneration), rebuilt: 0, copied: legacy.length };
}

export async function backfillHour(db: Db, source: Source, hour: Date, write: boolean) {
  try {
    return await db.transaction(async (tx) => {
      const [claimed] = await tx.insert(markers).values({ source, bucketStartAt: hour, rebuiltGroups: 0, copiedGroups: 0 })
        .onConflictDoNothing().returning({ source: markers.source });
      if (!claimed) return null;
      const plan = source === "token" ? await planTokenHour(tx, hour) : await planGenerationHour(tx, hour);
      if (!write) throw Object.assign(new DryRun(), { plan });
      await recordModelUsage(tx, plan.records, { chargesKnown: false });
      await tx.update(markers).set({ rebuiltGroups: plan.rebuilt, copiedGroups: plan.copied })
        .where(and(eq(markers.source, source), eq(markers.bucketStartAt, hour)));
      return plan;
    });
  } catch (error) {
    if (error instanceof DryRun) return (error as DryRun & { plan: Awaited<ReturnType<typeof planTokenHour>> }).plan;
    throw error;
  }
}

export async function legacyHours(db: Db, source: Source, from: Date | null, to: Date | null) {
  const table = source === "token" ? tokenLegacy : generationLegacy;
  const rows = await db.selectDistinct({ hour: table.bucketStartAt }).from(table)
    .where(and(from ? gte(table.bucketStartAt, toUtcHour(from)) : undefined, to ? lt(table.bucketStartAt, to) : undefined))
    .orderBy(asc(table.bucketStartAt));
  const done = new Set((await db.select({ hour: markers.bucketStartAt }).from(markers).where(eq(markers.source, source))).map((row) => row.hour.getTime()));
  return rows.map((row) => row.hour).filter((hour) => !done.has(hour.getTime()));
}

async function assertLegacyQuiet(db: Db) {
  const [[token], [generation]] = await Promise.all([
    db.select({ at: max(tokenLegacy.updatedAt) }).from(tokenLegacy),
    db.select({ at: max(generationLegacy.updatedAt) }).from(generationLegacy),
  ]);
  const last = Math.max(token?.at?.getTime() ?? 0, generation?.at?.getTime() ?? 0);
  if (Date.now() - last < QUIET_MS) {
    throw new Error(`Legacy usage tables were written at ${new Date(last).toISOString()}; wait until no old writer remains (15 minutes quiet).`);
  }
}

async function main() {
  const args = parseArgs(process.argv.slice(2).filter((arg) => arg !== "--"));
  await import("dotenv/config");
  const { db } = await import("../src/db/index.js");
  console.log(`[backfill-model-usage] ${args.write ? "WRITE" : "DRY RUN"}`);
  await assertLegacyQuiet(db);
  for (const source of ["token", "generation"] as const) {
    const hours = await legacyHours(db, source, args.from, args.to);
    const sum = { hours: 0, rebuilt: 0, copied: 0 };
    for (const hour of hours) {
      const plan = await backfillHour(db, source, hour, args.write);
      if (!plan) continue;
      sum.hours += 1;
      sum.rebuilt += plan.rebuilt;
      sum.copied += plan.copied;
      if (sum.hours % 24 === 0) console.log(`  ${source} ${hour.toISOString()} hours=${sum.hours} rebuilt=${sum.rebuilt} copied=${sum.copied}`);
    }
    console.log(`[backfill-model-usage] ${source}: hours=${sum.hours} rebuilt=${sum.rebuilt} copied=${sum.copied}`);
  }
  const [check] = await db.select({ rows: sql<number>`count(*)::int` }).from(usage).where(eq(usage.operation, "unknown"));
  console.log(`[backfill-model-usage] rows labelled unknown: ${check?.rows ?? 0}`);
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  main().then(() => process.exit(0), (error: unknown) => {
    console.error(error);
    process.exit(1);
  });
}
