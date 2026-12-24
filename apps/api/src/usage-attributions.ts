import { apps, cronJobs, modelUsageStatsHourly, spaceChannels, userConnections } from "@cohub/db";
import {
  normalizeUsageAttribution,
  parseHookAttributionId,
  type AppModelUsageStats,
  type ModelCategory,
  type ModelUsageOperation,
  type ModelUsageTotals,
  type UsageAttribution,
  type UsageAttributionKind,
  type UsageAttributionRanking,
  type UsageAttributionSubject,
} from "@cohub/protocol/model-usage";
import { isUuidLike } from "@cohub/protocol";
import { and, desc, eq, gte, inArray, sql, type SQL } from "drizzle-orm";
import type { PgDatabase, PgQueryResultHKT } from "drizzle-orm/pg-core";
import { readUsageReason } from "@cohub/core/model-usage";
import type { AuthUserProfile } from "./auth.js";
import { hasPermission } from "./permissions.js";

// biome-ignore lint/suspicious/noExplicitAny: any Postgres driver.
type Executor = PgDatabase<PgQueryResultHKT, any, any>;

const usage = modelUsageStatsHourly;
const MAX_ATTRIBUTION_RANKINGS = 10;
const MAX_ATTRIBUTION_CANDIDATES = 200;
const DAY_MS = 86_400_000;

const TOTALS = {
  requestCount: sql<number>`coalesce(sum(${usage.requestCount}), 0)::float8`,
  successCount: sql<number>`coalesce(sum(${usage.successCount}), 0)::float8`,
  errorCount: sql<number>`coalesce(sum(${usage.errorCount}), 0)::float8`,
  totalTokens: sql<number>`coalesce(sum(${usage.totalTokens}), 0)::float8`,
  mediaCount: sql<number>`coalesce(sum(${usage.mediaCount}), 0)::float8`,
  costTotal: sql<number>`coalesce(sum(${usage.costTotalUsd}), 0)::float8`,
};

const round = (value: number) => Number(value.toFixed(8));
const totals = (row: ModelUsageTotals): ModelUsageTotals => ({
  requestCount: row.requestCount,
  successCount: row.successCount,
  errorCount: row.errorCount,
  totalTokens: row.totalTokens,
  mediaCount: row.mediaCount,
  costTotal: round(row.costTotal),
});
const emptyTotals = (): ModelUsageTotals => ({ requestCount: 0, successCount: 0, errorCount: 0, totalTokens: 0, mediaCount: 0, costTotal: 0 });
const addTotals = (target: ModelUsageTotals, row: ModelUsageTotals) => {
  target.requestCount += row.requestCount;
  target.successCount += row.successCount;
  target.errorCount += row.errorCount;
  target.totalTokens += row.totalTokens;
  target.mediaCount += row.mediaCount;
  target.costTotal = round(target.costTotal + row.costTotal);
};

export function appTitle(meta: unknown, slug: string): string {
  if (!meta || typeof meta !== "object" || Array.isArray(meta)) return slug;
  const value = meta as Record<string, unknown>;
  const extracted = value.extracted && typeof value.extracted === "object" && !Array.isArray(value.extracted)
    ? value.extracted as Record<string, unknown>
    : null;
  for (const candidate of [value.title, value.name, extracted?.title]) {
    if (typeof candidate === "string" && candidate.trim()) return candidate.trim();
  }
  return slug;
}

const GUARDED_KINDS = { schedule: "cronjob.view", hook: "file.view", channel: "channel.view" } as const;

export type SpaceAttributionView = { spaceId: string; hidden: ReadonlySet<UsageAttributionKind> };

export async function spaceAttributionView(user: AuthUserProfile | null, spaceId: string): Promise<SpaceAttributionView> {
  const checks = await Promise.all(Object.entries(GUARDED_KINDS).map(async ([kind, permission]) =>
    await hasPermission(user, permission, { spaceId }) ? null : kind as UsageAttributionKind));
  return { spaceId, hidden: new Set(checks.filter((kind) => kind !== null)) };
}

const NO_VIEW_HIDDEN: ReadonlySet<UsageAttributionKind> = new Set();

async function resolveSubjects(db: Executor, subjects: Array<{ kind: string; id: string }>, view?: SpaceAttributionView) {
  const hidden: ReadonlySet<string> = view?.hidden ?? NO_VIEW_HIDDEN;
  const ids = (kinds: string[]) => [...new Set(subjects.filter((item) => kinds.includes(item.kind) && !hidden.has(item.kind) && isUuidLike(item.id)).map((item) => item.id))];
  const appIds = ids(["app", "app_action"]);
  const cronIds = ids(["schedule"]);
  const channelIds = ids(["channel"]);
  const [appRows, cronRows, channelRows] = await Promise.all([
    appIds.length
      ? db.select({ id: apps.id, slug: apps.slug, meta: apps.meta, spaceId: apps.spaceId, status: apps.status, visibility: apps.visibility }).from(apps).where(inArray(apps.id, appIds))
      : [],
    cronIds.length ? db.select({ id: cronJobs.id, title: cronJobs.title, spaceId: cronJobs.spaceId }).from(cronJobs).where(inArray(cronJobs.id, cronIds)) : [],
    channelIds.length
      ? db.select({ id: spaceChannels.id, spaceId: spaceChannels.spaceId, name: userConnections.label, connector: userConnections.connector })
        .from(spaceChannels).innerJoin(userConnections, eq(userConnections.id, spaceChannels.connectionId)).where(inArray(spaceChannels.id, channelIds))
      : [],
  ]);
  const names = new Map<string, { name: string | null; spaceId: string | null; listed?: boolean }>();
  for (const row of appRows) {
    names.set(`app:${row.id}`, { name: appTitle(row.meta, row.slug), spaceId: row.spaceId, listed: row.status === "published" && row.visibility === "public" });
  }
  for (const row of cronRows) names.set(`schedule:${row.id}`, { name: row.title, spaceId: row.spaceId });
  for (const row of channelRows) names.set(`channel:${row.id}`, { name: row.name.trim() || row.connector, spaceId: row.spaceId });
  return (attribution: UsageAttribution): UsageAttributionSubject => {
    const redacted = { kind: attribution.kind, id: "", name: null, spaceId: null };
    if (hidden.has(attribution.kind)) return redacted;
    const hook = attribution.kind === "hook" ? parseHookAttributionId(attribution.id) : null;
    const { listed, ...subject } = hook
      ? { name: hook.path, spaceId: hook.spaceId }
      : names.get(`${attribution.kind === "app_action" ? "app" : attribution.kind}:${attribution.id}`) ?? { name: null, spaceId: null };
    if (view && subject.spaceId !== view.spaceId && !listed) return redacted;
    return { ...attribution, ...subject };
  };
}

export async function readLedgerTags<T extends { description: string | null; quota?: { units: number } | null }>(db: Executor, items: T[], view?: SpaceAttributionView) {
  const parsed = items.map((item) => ({ item, tags: readUsageReason(item.description) }));
  const subject = await resolveSubjects(db, parsed.flatMap(({ tags }) => tags.attribution ? [tags.attribution] : []), view);
  return parsed.map(({ item, tags }) => ({
    ...item,
    description: tags.text,
    model: tags.model,
    pricing: item.quota ? { listUsd: null, multiplier: null, quota: { covered: item.quota.units, requested: item.quota.units } } : tags.pricing,
    counterparty: tags.counterparty,
    actorUserId: tags.actorUserId ?? null,
    attribution: tags.attribution ? subject(tags.attribution) : null,
  }));
}

export async function loadAttributionRankings(
  db: Executor,
  where: SQL,
  charged: "personal" | "space_wallet" | null,
  view?: SpaceAttributionView,
): Promise<UsageAttributionRanking[]> {
  const column = charged === "space_wallet" ? usage.chargedWalletUsd : usage.chargedPersonalUsd;
  // Literal kinds keep SELECT and GROUP BY identical.
  const hidden = view?.hidden.size ? [...view.hidden] : null;
  const id = hidden
    ? sql<string>`case when ${usage.attributionKind} in (${sql.raw(hidden.map((kind) => `'${kind}'`).join(", "))}) then '' else ${usage.attributionId} end`
    : usage.attributionId;
  const rows = await db.select({
    kind: usage.attributionKind,
    id,
    ...TOTALS,
    chargedUsd: sql<number>`coalesce(sum(${column}), 0)::float8`,
    chargedComplete: sql<boolean>`bool_and(${column} is not null)`,
  }).from(usage).where(where)
    .groupBy(usage.attributionKind, id)
    .orderBy(desc(sql`sum(${usage.costTotalUsd})`), desc(sql`sum(${usage.requestCount})`))
    .limit(view ? MAX_ATTRIBUTION_CANDIDATES : MAX_ATTRIBUTION_RANKINGS);
  const subject = await resolveSubjects(db, rows, view);
  const rankings = new Map<string, UsageAttributionRanking>();
  for (const row of rows) {
    const kind = row.kind as UsageAttributionKind;
    const attribution = view?.hidden.has(kind) ? { kind, id: "" } : normalizeUsageAttribution({ kind, id: row.id });
    const ranking: UsageAttributionRanking = {
      ...totals(row),
      attribution: attribution ? subject(attribution) : null,
      chargedUsd: charged ? round(row.chargedUsd) : null,
      chargedComplete: charged ? row.chargedComplete : false,
    };
    const key = ranking.attribution ? `${ranking.attribution.kind}:${ranking.attribution.id}` : "";
    const existing = rankings.get(key);
    if (!existing) {
      rankings.set(key, ranking);
      continue;
    }
    addTotals(existing, ranking);
    if (existing.chargedUsd !== null) existing.chargedUsd = round(existing.chargedUsd + (ranking.chargedUsd ?? 0));
    existing.chargedComplete &&= ranking.chargedComplete;
  }
  return [...rankings.values()]
    .sort((a, b) => b.costTotal - a.costTotal || b.requestCount - a.requestCount)
    .slice(0, MAX_ATTRIBUTION_RANKINGS);
}

export async function loadAppModelUsage(db: Executor, appId: string, days: number, now = new Date()): Promise<AppModelUsageStats> {
  const startDate = new Date(now.getTime() - (days - 1) * DAY_MS);
  startDate.setUTCHours(0, 0, 0, 0);
  const where = and(
    inArray(usage.attributionKind, ["app", "app_action"]),
    eq(usage.attributionId, appId),
    gte(usage.bucketStartAt, startDate),
  ) as SQL;
  const day = sql<string>`to_char(date_trunc('day', ${usage.bucketStartAt} at time zone 'UTC'), 'YYYY-MM-DD')`;
  const [groups, daily, [audience]] = await Promise.all([
    db.select({
      kind: usage.attributionKind,
      versionId: usage.attributionVersionId,
      operation: usage.operation,
      category: usage.modelCategory,
      ...TOTALS,
    }).from(usage).where(where).groupBy(usage.attributionKind, usage.attributionVersionId, usage.operation, usage.modelCategory),
    db.select({ date: day, requestCount: TOTALS.requestCount, costTotal: TOTALS.costTotal }).from(usage).where(where).groupBy(day).orderBy(day),
    db.select({ users: sql<number>`count(distinct ${usage.userId})::int` }).from(usage).where(where),
  ]);

  const rollup = <K extends string>(key: (row: (typeof groups)[number]) => K) => {
    const map = new Map<K, ModelUsageTotals>();
    for (const row of groups) {
      const entry = map.get(key(row)) ?? emptyTotals();
      addTotals(entry, row);
      map.set(key(row), entry);
    }
    return [...map.entries()].sort((a, b) => b[1].costTotal - a[1].costTotal || b[1].requestCount - a[1].requestCount);
  };
  const summary = emptyTotals();
  for (const row of groups) addTotals(summary, row);

  return {
    days,
    summary: { ...summary, users: audience?.users ?? 0 },
    daily: daily.map((row) => ({ date: row.date, requestCount: row.requestCount, costTotal: round(row.costTotal) })),
    byKind: rollup((row) => row.kind as "app" | "app_action").map(([kind, value]) => ({ kind, ...value })),
    byVersion: rollup((row) => row.versionId).map(([versionId, value]) => ({ versionId: versionId || null, ...value })),
    byOperation: rollup((row) => row.operation as ModelUsageOperation).map(([operation, value]) => ({ operation, ...value })),
    byCategory: rollup((row) => row.category as ModelCategory).map(([category, value]) => ({ category, ...value })),
  };
}
