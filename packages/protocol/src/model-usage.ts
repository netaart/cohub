import { isUuidLike } from "./identifiers.js";
import { stripControlChars } from "./provenance.js";

/** Usage derives it from verified identity only; wallet funding declares its App (docs/space-wallet.md). */
export const USAGE_ATTRIBUTION_KINDS = ["app", "app_action", "schedule", "hook", "channel"] as const;
export type UsageAttributionKind = (typeof USAGE_ATTRIBUTION_KINDS)[number];

export type UsageAttribution = {
  kind: UsageAttributionKind;
  id: string;
  versionId?: string;
};

export const USAGE_ATTRIBUTION_ID_MAX_LENGTH = 512;
export const USAGE_ATTRIBUTION_VERSION_MAX_LENGTH = 64;

const KINDS = new Set<string>(USAGE_ATTRIBUTION_KINDS);

const cleanString = (value: unknown, maxLength: number): string | undefined => {
  if (typeof value !== "string") return undefined;
  const cleaned = stripControlChars(value).trim();
  return cleaned && cleaned.length <= maxLength ? cleaned : undefined;
};

export function normalizeUsageAttribution(value: unknown): UsageAttribution | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const record = value as Record<string, unknown>;
  if (typeof record.kind !== "string" || !KINDS.has(record.kind)) return null;
  const id = cleanString(record.id, USAGE_ATTRIBUTION_ID_MAX_LENGTH);
  if (!id) return null;
  const kind = record.kind as UsageAttributionKind;
  const versionId = kind === "app" || kind === "app_action"
    ? cleanString(record.versionId, USAGE_ATTRIBUTION_VERSION_MAX_LENGTH)
    : undefined;
  return { kind, id, ...(versionId ? { versionId } : {}) };
}

export const hookAttributionId = (spaceId: string, path: string) => `${spaceId}:${path}`;

export function parseHookAttributionId(id: string): { spaceId: string | null; path: string } {
  const at = id.indexOf(":");
  const spaceId = id.slice(0, at);
  return at > 0 && isUuidLike(spaceId) ? { spaceId, path: id.slice(at + 1) } : { spaceId: null, path: id };
}

export const MODEL_USAGE_OPERATIONS = [
  "agent_turn",
  "compaction",
  "image_to_text",
  "session_title",
  "completion",
  "decision",
  "generation",
  "speech",
  "voice_call",
  "unknown",
] as const;
export type ModelUsageOperation = (typeof MODEL_USAGE_OPERATIONS)[number];

export const MODEL_CATEGORIES = ["llm", "image", "video", "audio", "3d", "uncategorized"] as const;
export type ModelCategory = (typeof MODEL_CATEGORIES)[number];

const GENERATION_CATEGORIES = new Set<string>(["image", "video", "audio", "3d"]);

export function modelCategoryFromDeclaration(category: unknown): ModelCategory {
  return typeof category === "string" && GENERATION_CATEGORIES.has(category) ? category as ModelCategory : "uncategorized";
}

export type ModelUsageTotals = {
  requestCount: number;
  successCount: number;
  errorCount: number;
  totalTokens: number;
  mediaCount: number;
  costTotal: number;
};

export type AppModelUsageStats = {
  days: number;
  summary: ModelUsageTotals & { users: number };
  daily: Array<{ date: string; requestCount: number; costTotal: number }>;
  byKind: Array<ModelUsageTotals & { kind: "app" | "app_action" }>;
  byVersion: Array<ModelUsageTotals & { versionId: string | null }>;
  byOperation: Array<ModelUsageTotals & { operation: ModelUsageOperation }>;
  byCategory: Array<ModelUsageTotals & { category: ModelCategory }>;
};

export type UsageAttributionSubject = UsageAttribution & {
  name: string | null;
  spaceId: string | null;
};

export type UsageChargeModel = { provider: string | null; id: string };

export type UsageChargePricing = {
  /** Null for usage a quota fully covered: no money moved and the list price is not recorded. */
  listUsd: number | null;
  multiplier: number | null;
  quota: { covered: number; requested: number } | null;
};

export type UsageAttributionRanking = ModelUsageTotals & {
  attribution: UsageAttributionSubject | null;
  chargedUsd: number | null;
  chargedComplete: boolean;
};
