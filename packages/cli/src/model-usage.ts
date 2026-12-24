import type { AppModelUsageStats, BillingBalanceActivity, ModelUsageTotals, UsageAttributionRanking, UsageAttributionSubject } from "@neta-art/cohub";
import { type Column, type Row, table } from "./output.js";

export const formatNumber = (value: unknown): string => new Intl.NumberFormat("en-US").format(Number(value) || 0);

export const formatCost = (value: unknown): string => `$${(Number(value) || 0).toFixed(2)}`;

export const attributionLabel = (subject: UsageAttributionSubject): string => subject.name || (subject.id ? `${subject.kind}:${subject.id}` : subject.kind);

export const ATTRIBUTION_COLUMN: Column = {
  key: "attribution",
  label: "Source",
  format: (value) => (value ? attributionLabel(value as UsageAttributionSubject) : ""),
};

export function activityDetail({ model, description, pricing }: BillingBalanceActivity): string {
  if (!model) return description ?? "";
  const subject = [model.provider, model.id].filter(Boolean).join("/");
  if (!pricing) return subject;
  const { listUsd, multiplier, quota } = pricing;
  const facts = [
    listUsd === null ? "" : `list $${listUsd}`,
    multiplier === null ? "" : `x${multiplier}`,
    quota ? `quota ${quota.covered}/${quota.requested}` : "",
  ].filter(Boolean);
  return `${subject} (${facts.join(", ")})`;
}

export function toAttributionRows(rankings: UsageAttributionRanking[]): Row[] {
  return rankings.map((ranking) => ({
    source: ranking.attribution ? attributionLabel(ranking.attribution) : "direct",
    kind: ranking.attribution?.kind ?? "",
    requests: formatNumber(ranking.requestCount),
    tokens: formatNumber(ranking.totalTokens),
    cost: formatCost(ranking.costTotal),
    charged: ranking.chargedUsd === null ? "" : `${formatCost(ranking.chargedUsd)}${ranking.chargedComplete ? "" : "+"}`,
  }));
}

export function printAttributionRankings(rankings: UsageAttributionRanking[] | undefined, showCost: boolean): void {
  if (!rankings?.length) return;
  console.log("\n  Usage by source:");
  table(toAttributionRows(rankings), [
    { key: "source", label: "Source" },
    { key: "kind", label: "Kind" },
    { key: "requests", label: "Requests" },
    { key: "tokens", label: "Tokens" },
    ...(showCost ? [{ key: "cost", label: "Cost" }] : []),
    ...(rankings.some((ranking) => ranking.chargedUsd !== null) ? [{ key: "charged", label: "Charged" }] : []),
  ]);
}

export function printAppModelUsage(usage: AppModelUsageStats | undefined): void {
  if (!usage?.summary.requestCount) return;
  const showMedia = usage.summary.mediaCount > 0;
  const totals: Column[] = [
    { key: "requestCount", label: "Requests", format: formatNumber },
    { key: "totalTokens", label: "Tokens", format: formatNumber },
    ...(showMedia ? [{ key: "mediaCount", label: "Media", format: formatNumber }] : []),
    { key: "costTotal", label: "Cost", format: formatCost },
  ];
  console.log(`\n  Model usage (last ${usage.days} days):`);
  table([usage.summary], [
    ...totals,
    { key: "errorCount", label: "Errors", format: formatNumber },
    { key: "users", label: "Users", format: formatNumber },
  ]);
  const breakdown = (rows: Array<ModelUsageTotals & Row>, column: Column) => {
    if (!rows.length) return;
    console.log("");
    table(rows, [column, ...totals]);
  };
  breakdown(usage.byKind, { key: "kind", label: "Kind" });
  breakdown(usage.byVersion, { key: "versionId", label: "Version", format: (value) => (value ? String(value) : "unknown") });
  breakdown(usage.byOperation, { key: "operation", label: "Operation" });
  breakdown(usage.byCategory, { key: "category", label: "Category" });
}
