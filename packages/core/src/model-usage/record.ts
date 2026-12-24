import { modelUsageStatsHourly } from "@cohub/db";
import type { Usage } from "@cohub/protocol/core";
import type { ModelCategory, ModelUsageOperation, UsageAttribution } from "@cohub/protocol/model-usage";
import { stripControlChars } from "@cohub/protocol/provenance";
import type { UsageCredential } from "@cohub/protocol/runtime";
import { and, eq, sql } from "drizzle-orm";
import type { PgDatabase, PgQueryResultHKT } from "drizzle-orm/pg-core";

// biome-ignore lint/suspicious/noExplicitAny: any Postgres driver, including transactions.
type Executor = PgDatabase<PgQueryResultHKT, any, any>;

export const MODEL_USAGE_NO_SESSION = "00000000-0000-4000-8000-000000000000";

export type ModelUsageRecord = {
  at: Date;
  userId: string | null;
  spaceId: string;
  sessionId?: string | null;
  operation: ModelUsageOperation;
  modelCategory: ModelCategory;
  harness?: string | null;
  credential: UsageCredential;
  provider?: string | null;
  host?: string | null;
  model?: string | null;
  attribution?: UsageAttribution | null;
  requests?: number;
  succeeded: number;
  failed: number;
  usage?: Usage | null;
  costUsd?: number;
  mediaCount?: number;
  charged?: { personalUsd: number; walletUsd: number } | null;
};

type Row = typeof modelUsageStatsHourly.$inferInsert;

export function chargedBy(result: { status: string; payer: "personal" | "space_wallet"; amountUsd: number }): ModelUsageRecord["charged"] {
  if (result.status !== "recorded" && result.status !== "overage") return null;
  return result.payer === "space_wallet"
    ? { personalUsd: 0, walletUsd: result.amountUsd }
    : { personalUsd: result.amountUsd, walletUsd: 0 };
}

const finite = (value: unknown) => typeof value === "number" && Number.isFinite(value) ? value : 0;
const count = (value: unknown) => Math.max(0, Math.trunc(finite(value)));
const usd = (value: unknown) => Number(Math.max(0, finite(value)).toFixed(8));
const dim = (value: string | null | undefined, max: number) => stripControlChars(value ?? "").trim().slice(0, max);

export function toUtcHour(date: Date): Date {
  const bucket = new Date(date);
  bucket.setUTCMinutes(0, 0, 0);
  return bucket;
}

function toRow(record: ModelUsageRecord, chargesKnown: boolean): Row {
  const { usage } = record;
  const cost = usage?.cost;
  return {
    bucketStartAt: toUtcHour(record.at),
    userId: dim(record.userId, 255),
    spaceId: record.spaceId,
    sessionId: record.sessionId || MODEL_USAGE_NO_SESSION,
    operation: record.operation,
    modelCategory: record.modelCategory,
    harness: dim(record.harness, 32),
    credential: record.credential,
    provider: dim(record.provider, 100),
    host: dim(record.host, 255),
    model: dim(record.model, 255),
    attributionKind: record.attribution?.kind ?? "none",
    attributionId: record.attribution?.id ?? "",
    attributionVersionId: record.attribution?.versionId ?? "",
    requestCount: count(record.requests ?? record.succeeded + record.failed),
    successCount: count(record.succeeded),
    errorCount: count(record.failed),
    inputTokens: count(usage?.input),
    outputTokens: count(usage?.output),
    cacheReadTokens: count(usage?.cacheRead),
    cacheWriteTokens: count(usage?.cacheWrite),
    totalTokens: count(usage?.totalTokens),
    mediaCount: count(record.mediaCount),
    costInputUsd: String(usd(cost?.input)),
    costOutputUsd: String(usd(cost?.output)),
    costCacheReadUsd: String(usd(cost?.cacheRead)),
    costCacheWriteUsd: String(usd(cost?.cacheWrite)),
    costTotalUsd: String(usd(record.costUsd ?? cost?.total)),
    chargedPersonalUsd: chargesKnown ? String(usd(record.charged?.personalUsd)) : null,
    chargedWalletUsd: chargesKnown ? String(usd(record.charged?.walletUsd)) : null,
  };
}

const DIMENSIONS = [
  "bucketStartAt", "userId", "spaceId", "sessionId", "operation", "modelCategory", "harness",
  "credential", "provider", "host", "model", "attributionKind", "attributionId", "attributionVersionId",
] as const satisfies ReadonlyArray<keyof Row>;
const INTEGER_METRICS = [
  "requestCount", "successCount", "errorCount", "inputTokens", "outputTokens",
  "cacheReadTokens", "cacheWriteTokens", "totalTokens", "mediaCount",
] as const satisfies ReadonlyArray<keyof Row>;
const COST_METRICS = ["costInputUsd", "costOutputUsd", "costCacheReadUsd", "costCacheWriteUsd", "costTotalUsd"] as const satisfies ReadonlyArray<keyof Row>;
const CHARGE_METRICS = ["chargedPersonalUsd", "chargedWalletUsd"] as const satisfies ReadonlyArray<keyof Row>;
const INSERT_BATCH_ROWS = 1_000;
const addUsd = (a: string | null | undefined, b: string | null | undefined) => a == null || b == null ? null : String(usd(Number(a) + Number(b)));

const dimensionKey = (row: Row) => JSON.stringify(DIMENSIONS.map((key) => {
  const value = row[key];
  return value instanceof Date ? value.getTime() : value;
}));

function mergeRows(records: ModelUsageRecord[], chargesKnown: boolean): Row[] {
  const rows = new Map<string, Row>();
  for (const record of records) {
    const row = toRow(record, chargesKnown);
    const key = dimensionKey(row);
    const existing = rows.get(key);
    if (!existing) {
      rows.set(key, row);
      continue;
    }
    for (const metric of INTEGER_METRICS) existing[metric] = (existing[metric] ?? 0) + (row[metric] ?? 0);
    for (const metric of COST_METRICS) existing[metric] = addUsd(existing[metric], row[metric]) ?? "0";
    for (const metric of CHARGE_METRICS) existing[metric] = addUsd(existing[metric], row[metric]);
  }
  return [...rows.values()];
}

/** Not idempotent: record each call once, inside the claim that marks it counted. */
export async function recordModelUsage(
  db: Executor,
  records: ModelUsageRecord | ModelUsageRecord[],
  options: { chargesKnown?: boolean } = {},
): Promise<void> {
  const rows = mergeRows(Array.isArray(records) ? records : [records], options.chargesKnown ?? true);
  if (rows.length === 0) return;
  const t = modelUsageStatsHourly;
  const add = (column: (typeof t)[(typeof INTEGER_METRICS)[number] | (typeof COST_METRICS)[number] | (typeof CHARGE_METRICS)[number]]) =>
    sql`${column} + excluded.${sql.identifier(column.name)}`;
  const set = {
    ...Object.fromEntries([...INTEGER_METRICS, ...COST_METRICS, ...CHARGE_METRICS].map((metric) => [metric, add(t[metric])])),
    updatedAt: sql`now()`,
  };
  for (let start = 0; start < rows.length; start += INSERT_BATCH_ROWS) {
    await db.insert(t).values(rows.slice(start, start + INSERT_BATCH_ROWS)).onConflictDoUpdate({ target: [t.bucketStartAt, t.dimsKey], set });
  }
}

const COST_KEYS = { costInputUsd: "input", costOutputUsd: "output", costCacheReadUsd: "cacheRead", costCacheWriteUsd: "cacheWrite", costTotalUsd: "total" } as const;

/**
 * Moves a counted record's cost from `before` to `after` within its hourly row; counts and charges stay.
 * False when no row has the record's dimensions, and then nothing changed.
 */
export async function adjustModelUsageCost(db: Executor, record: ModelUsageRecord, before: Usage["cost"], after: Usage["cost"]): Promise<boolean> {
  const row = toRow(record, true);
  const t = modelUsageStatsHourly;
  const shift = (metric: keyof typeof COST_KEYS) => {
    const key = COST_KEYS[metric];
    const delta = Number((finite(after?.[key]) - finite(before?.[key])).toFixed(8));
    return sql`greatest(0, ${t[metric]} + ${String(delta)}::numeric)`;
  };
  const updated = await db.update(t)
    .set({ ...Object.fromEntries(COST_METRICS.map((metric) => [metric, shift(metric)])), updatedAt: sql`now()` })
    .where(and(...DIMENSIONS.map((key) => eq(t[key], row[key] as never))))
    .returning({ bucketStartAt: t.bucketStartAt });
  return updated.length > 0;
}
