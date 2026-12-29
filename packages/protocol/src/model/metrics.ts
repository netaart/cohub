import * as z from "zod";
import type { ContentBlock } from "../core/content.js";
import type { Usage } from "../core/usage.js";
import { isRecordOnlyTurn, type SessionTurnIntermediateSummary } from "./turn.js";
import { readTurnHooksMeta } from "../prompt-hooks.js";

const count = z.number().finite().nonnegative();
const usageSchema = z.object({
  input: count.optional(), output: count.optional(), cacheRead: count.optional(),
  cacheWrite: count.optional(), totalTokens: count.optional(),
  cost: z.object({ input: count.optional(), output: count.optional(), cacheRead: count.optional(), cacheWrite: count.optional(), total: count.optional() }).nullable().optional(),
});

/** One provider attempt, independent of whether its response becomes a chat message. */
export const requestMetricSchema = z.object({
  id: z.string(), provider: z.string(), model: z.string(),
  /** Internal: new-api logs.request_id from X-Oneapi-Request-Id on the Cohub gateway path. */
  gatewayRequestId: z.string().optional(),
  startedAt: count, completedAt: count.optional(), durationMs: count.optional(),
  firstTokenMs: count.optional(), outputDurationMs: count.optional(),
  status: z.enum(["running", "completed", "failed", "interrupted"]),
  usage: usageSchema.nullable().optional(),
  omitted: z.boolean().optional(),
  imageToText: z.object({ calls: count, durationMs: count, usage: usageSchema.nullable(), unknownUsageCalls: count }).optional(),
});
export type RequestMetric = z.infer<typeof requestMetricSchema>;
export const TURN_MAX_REQUESTS = 2_000;
// Native Runtime receipts cannot assert a gateway ID.
export const turnRequestsSchema = z.array(requestMetricSchema.omit({ gatewayRequestId: true })).max(TURN_MAX_REQUESTS).optional().catch(undefined);

/** Merged wall-clock tool intervals kept for timelines; the closest are coalesced beyond this many on write. */
const TOOL_TIMELINE_INTERVALS = 64;
const toolMetricsSchema = z.object({
  calls: count, errors: count, timedCalls: count, activeMs: count.nullable(),
  intervals: z.array(z.tuple([count, count])).optional(),
});
export type ToolMetrics = z.infer<typeof toolMetricsSchema>;
export const generationReceiptSchema = z.object({
  model: z.string(), provider: z.string().nullable().optional(), category: z.string().optional(),
  status: z.enum(["completed", "failed"]), costUsd: count.optional(),
  startedAt: count, completedAt: count,
  toolCallId: z.string().optional(),
});
export type GenerationReceipt = z.infer<typeof generationReceiptSchema>;
export const turnMetricsSchema = z.object({
  version: z.literal(1),
  executionStartedAt: count.optional(),
  requests: z.record(z.string(), requestMetricSchema).optional(),
  retryWaitMs: count.optional(),
  retryCount: count.optional(),
  tools: toolMetricsSchema.optional(),
  imageToText: z.object({ durationMs: count.nullable(), timedCalls: count }).optional(),
  generations: z.record(z.string(), generationReceiptSchema).optional().catch(undefined),
});
export type TurnMetrics = z.infer<typeof turnMetricsSchema>;

export function metricsRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : {};
}
/** Keep gateway log identifiers server-side while preserving client-visible timing and usage. */
export function sanitizeTurnRequestMetricsMeta(meta: Record<string, unknown> | null): Record<string, unknown> | null {
  const metrics = metricsRecord(meta?.metrics);
  const source = metricsRecord(metrics.requests);
  let requests: Record<string, unknown> | undefined;
  for (const [key, raw] of Object.entries(source)) {
    const receipt = metricsRecord(raw);
    if (!Object.hasOwn(receipt, "gatewayRequestId")) continue;
    const { gatewayRequestId: _gatewayRequestId, ...publicReceipt } = receipt;
    requests ??= { ...source };
    requests[key] = publicReceipt;
  }
  return requests ? { ...meta, metrics: { ...metrics, requests } } : meta;
}

export function readTurnMetrics(meta: unknown): TurnMetrics | null {
  const result = turnMetricsSchema.safeParse(metricsRecord(meta).metrics);
  return result.success ? result.data : null;
}

const optionalCount = count.nullable();
/** Additive facts only. Rates are computed from matching samples, never averaged averages. */
export const executionStatsSchema = z.object({
  turns: count, generations: count,
  calls: optionalCount, failedCalls: optionalCount, unknownUsageCalls: count,
  toolCalls: optionalCount, toolErrors: optionalCount,
  elapsedMs: optionalCount, queueMs: optionalCount, modelMs: optionalCount, toolMs: optionalCount,
  unsplitMs: optionalCount.default(null),
  retryCount: optionalCount, retryWaitMs: optionalCount,
  ttftMs: count, ttftSamples: count, outputMs: count, timedOutputTokens: count,
  compactions: count, compactionMs: optionalCount, compactionUsage: usageSchema.nullable(),
  imageToTextCalls: count, imageToTextMs: optionalCount,
  usage: usageSchema.nullable(),
  modelCostUsd: optionalCount,
  generationCostUsd: optionalCount,
  generationFailures: count.default(0),
  hookRuns: count.default(0), hookMs: optionalCount.default(null), hookFailures: count.default(0),
  hookBlocks: count.default(0),
  /** Shared statistics never expose actual charges. */
  chargedCostUsd: z.null().default(null),
  partial: z.boolean(),
});
export type ExecutionStats = z.infer<typeof executionStatsSchema>;
export const sessionStatsSchema = z.object({
  version: z.literal(1), updatedAt: z.string(), revision: count,
  own: executionStatsSchema, inherited: executionStatsSchema,
  auxiliaryUsage: usageSchema.nullable(),
});
export type SessionStats = z.infer<typeof sessionStatsSchema>;
// Explicit null/zero takes precedence over legacy aliases.
const normalizeExecutionStatsAliases = (value: unknown): unknown => {
  const record = metricsRecord(value);
  const modelAlias = !Object.hasOwn(record, "modelCostUsd") && Object.hasOwn(record, "estimatedCostUsd");
  const generationAlias = !Object.hasOwn(record, "generationCostUsd") && Object.hasOwn(record, "providerCostUsd");
  if (!modelAlias && !generationAlias) return value;
  return {
    ...record,
    ...(modelAlias ? { modelCostUsd: record.estimatedCostUsd } : {}),
    ...(generationAlias ? { generationCostUsd: record.providerCostUsd } : {}),
  };
};

export function sanitizeSessionStatsMeta<T>(meta: T): T {
  const source = metricsRecord(meta);
  if (!source.stats || typeof source.stats !== "object" || Array.isArray(source.stats)) return meta;
  const stats = metricsRecord(source.stats);
  const stripCharge = (value: unknown) => {
    const record = metricsRecord(value);
    return Object.hasOwn(record, "chargedCostUsd") && record.chargedCostUsd !== null
      ? { ...record, chargedCostUsd: null } : value;
  };
  const own = stripCharge(stats.own);
  const inherited = stripCharge(stats.inherited);
  if (own === stats.own && inherited === stats.inherited) return meta;
  return { ...source, stats: { ...stats, own, inherited } } as T;
}

export function sanitizeSessionRecordStats<T extends { meta?: unknown }>(session: T): T {
  const meta = sanitizeSessionStatsMeta(session.meta);
  return meta === session.meta ? session : { ...session, meta };
}

export function sanitizeSessionStatsEvent<T extends { type: string; payload: Record<string, unknown> }>(event: T): T {
  if (event.type !== "session.updated" && event.type !== "session.created") return event;
  const session = metricsRecord(event.payload.session);
  const meta = sanitizeSessionStatsMeta(session.meta);
  const stats = sanitizeSessionStatsMeta({ stats: session.stats }).stats;
  if (meta === session.meta && stats === session.stats) return event;
  return { ...event, payload: { ...event.payload, session: {
    ...session,
    ...(meta !== session.meta ? { meta } : {}),
    ...(stats !== session.stats ? { stats } : {}),
  } } };
}

export function readSessionStats(meta: unknown): SessionStats | null {
  const raw = metricsRecord(sanitizeSessionStatsMeta(meta)).stats;
  const record = metricsRecord(raw);
  const own = normalizeExecutionStatsAliases(record.own);
  const inherited = normalizeExecutionStatsAliases(record.inherited);
  const normalized = own === record.own && inherited === record.inherited ? raw : { ...record, own, inherited };
  const result = sessionStatsSchema.safeParse(normalized);
  return result.success ? result.data : null;
}

const SESSION_STATS_CACHE_MAX_AGE_MS = 30_000;
export function readFreshSessionStats(meta: unknown, now = Date.now()): SessionStats | null {
  const stats = readSessionStats(meta);
  if (!stats) return null;
  const age = now - Date.parse(stats.updatedAt);
  return age >= 0 && age < SESSION_STATS_CACHE_MAX_AGE_MS ? stats : null;
}

export function emptyExecutionStats(): ExecutionStats {
  return {
    turns: 0, generations: 0, calls: null, failedCalls: null, unknownUsageCalls: 0,
    toolCalls: null, toolErrors: null, elapsedMs: null, queueMs: null, modelMs: null, toolMs: null, unsplitMs: null,
    retryCount: null, retryWaitMs: null, ttftMs: 0, ttftSamples: 0, outputMs: 0, timedOutputTokens: 0,
    compactions: 0, compactionMs: null, compactionUsage: null, imageToTextCalls: 0, imageToTextMs: null,
    usage: null, modelCostUsd: null, generationCostUsd: null, generationFailures: 0,
    hookRuns: 0, hookMs: null, hookFailures: 0, hookBlocks: 0,
    chargedCostUsd: null, partial: false,
  };
}

const finite = (value: unknown): number | null => typeof value === "number" && Number.isFinite(value) && value >= 0 ? value : null;
const sum = (a: number | null | undefined, b: number | null | undefined): number | null => a == null && b == null ? null : (a ?? 0) + (b ?? 0);
export function readStatsUsage(value: unknown): Usage | null {
  const result = usageSchema.safeParse(value);
  return result.success ? result.data : null;
}
/** Preserve absent fields: unknown is not a reported zero. */
export function sumStatsUsage(a: Usage | null, b: Usage | null): Usage | null {
  if (!a && !b) return null;
  const result: Usage = {};
  for (const key of ["input", "output", "cacheRead", "cacheWrite", "totalTokens"] as const) {
    const value = sum(a?.[key], b?.[key]);
    if (value !== null) result[key] = value;
  }
  if (a?.cost || b?.cost) {
    result.cost = {};
    for (const key of ["input", "output", "cacheRead", "cacheWrite", "total"] as const) {
      const value = sum(a?.cost?.[key], b?.cost?.[key]);
      if (value !== null) result.cost[key] = value;
    }
  }
  return result;
}

export function mergeExecutionStats(a: ExecutionStats, b: ExecutionStats): ExecutionStats {
  const result = emptyExecutionStats();
  for (const key of Object.keys(result) as (keyof ExecutionStats)[]) {
    if (key === "usage" || key === "compactionUsage") result[key] = sumStatsUsage(a[key], b[key]);
    else if (key === "partial") result.partial = a.partial || b.partial;
    else if (key !== "chargedCostUsd") Object.assign(result, { [key]: sum(a[key], b[key]) });
  }
  return result;
}

export type StatsTurn = {
  status: string; intent?: string; executionKind?: string; totalUsage?: Usage | null;
  finalUsage?: Usage | null; durationMs?: number | null; createdAt?: string | Date | null;
  completedAt?: string | Date | null; meta?: unknown; intermediateSummary?: SessionTurnIntermediateSummary | null;
};
/** Bump when `readTurnStats` changes; stored Turn stats rebuild lazily. */
export const TURN_STATS_VERSION = 4;
export type TurnStatsRecord = { version: number; stats: ExecutionStats };

export const SETTLED_STATS_TURN_STATUSES = ["completed", "failed", "interrupted", "cancelled", "merged"] as const;
export const isSettledStatsTurn = (turn: Pick<StatsTurn, "status">) => (SETTLED_STATS_TURN_STATUSES as readonly string[]).includes(turn.status);

export function readTurnStats(turn: StatsTurn): ExecutionStats {
  const result = emptyExecutionStats();
  if (!isSettledStatsTurn(turn) || turn.status === "merged" || turn.status === "cancelled" || isRecordOnlyTurn(turn)) return result;
  const meta = metricsRecord(turn.meta);
  const metrics = readTurnMetrics(meta);
  const compact = turn.intent === "compact";
  const generation = turn.executionKind === "direct_generation";
  result.turns = compact ? 0 : 1;
  const taskIds = meta.generationTaskIds;
  result.generations = generation ? (Array.isArray(taskIds) && taskIds.length > 0 ? taskIds.length : 1) : 0;
  result.elapsedMs = finite(turn.durationMs);
  result.usage = readStatsUsage(turn.totalUsage ?? turn.finalUsage);
  if (metrics?.executionStartedAt != null && turn.createdAt) {
    const createdAt = new Date(turn.createdAt).getTime();
    if (Number.isFinite(createdAt)) result.queueMs = Math.max(0, metrics.executionStartedAt - createdAt);
    if (turn.completedAt) {
      const completedAt = new Date(turn.completedAt).getTime();
      if (Number.isFinite(completedAt)) result.elapsedMs = Math.max(0, completedAt - metrics.executionStartedAt);
    }
  }
  const hooks = readTurnHooksMeta(meta);
  if (hooks) {
    result.hookRuns = hooks.runs.length;
    result.hookMs = hooks.durationMs;
    result.hookFailures = hooks.runs.filter((run) => run.status === "failed").length;
  }
  const compaction = turn.intermediateSummary?.compaction;
  result.compactions = compact ? (turn.status === "completed" ? 1 : 0) : compaction?.count ?? 0;
  result.compactionMs = compact ? finite(turn.durationMs) : finite(compaction?.durationMsTotal);
  result.compactionUsage = compact ? result.usage : readStatsUsage(compaction?.usage);
  const imageSummary = metricsRecord(metricsRecord(meta.imageToText).summary);
  result.imageToTextCalls = finite(imageSummary.callCount) ?? turn.intermediateSummary?.imageToText?.callCount ?? 0;
  result.imageToTextMs = metrics?.imageToText?.durationMs ?? null;
  if (result.imageToTextCalls > (metrics?.imageToText?.timedCalls ?? 0)) result.partial = true;
  result.toolCalls = metrics?.tools?.calls ?? (compact || generation ? 0 : finite(turn.intermediateSummary?.toolCallCount));
  result.toolErrors = metrics?.tools?.errors ?? null;
  result.toolMs = metrics?.tools?.activeMs ?? null;
  result.retryCount = metrics?.retryCount ?? null;
  result.retryWaitMs = metrics?.retryWaitMs ?? null;
  if (metrics?.tools && metrics.tools.timedCalls < metrics.tools.calls) result.partial = true;
  const requests = Object.values(metrics?.requests ?? {});
  if (requests.length) {
    result.calls = requests.length;
    result.failedCalls = requests.filter((request) => request.status === "failed" || request.status === "interrupted").length;
    let knownRequestTokens = 0;
    for (const request of requests) {
      knownRequestTokens += request.usage?.totalTokens ?? 0;
      result.modelMs = sum(result.modelMs, request.durationMs);
      if (request.status === "running" || request.durationMs == null) result.partial = true;
      if (!request.usage) result.unknownUsageCalls += 1;
      result.unknownUsageCalls += request.imageToText?.unknownUsageCalls ?? 0;
      if (request.omitted && request.imageToText) {
        result.imageToTextCalls += request.imageToText.calls;
        result.imageToTextMs = sum(result.imageToTextMs, request.imageToText.durationMs);
      }
      if (request.firstTokenMs != null) {
        result.ttftMs += request.firstTokenMs;
        result.ttftSamples += 1;
      }
      if (request.outputDurationMs != null && request.outputDurationMs > 0 && request.usage?.output != null) {
        result.outputMs += request.outputDurationMs;
        result.timedOutputTokens += request.usage.output;
      }
    }
    // Final/intermediate usage already includes persisted responses. Supplement only
    // attempts explicitly excluded from the transcript (marked by the collector).
    if (result.usage) {
      for (const request of requests) if (request.omitted) {
        result.usage = sumStatsUsage(result.usage, request.usage ?? null);
        result.usage = sumStatsUsage(result.usage, request.imageToText?.usage ?? null);
      }
    } else {
      // A fatal error may settle a Turn before the final usage projection is built.
      // Durable attempts still retain the known primary-model consumption.
      result.usage = requests.reduce<Usage | null>((total, request) => sumStatsUsage(total, request.usage ?? null), null);
      result.usage = sumStatsUsage(result.usage, result.compactionUsage);
      if (requests.some((request) => request.imageToText)) {
        for (const request of requests) result.usage = sumStatsUsage(result.usage, request.imageToText?.usage ?? null);
        result.imageToTextCalls = requests.reduce((sum, request) => sum + (request.imageToText?.calls ?? 0), 0);
        result.imageToTextMs = requests.reduce<number | null>((total, request) => sum(total, request.imageToText?.durationMs), null);
      } else result.usage = sumStatsUsage(result.usage, readStatsUsage(imageSummary.usage ?? turn.intermediateSummary?.imageToText?.usage));
      result.partial = true;
    }
    if (result.usage?.totalTokens != null && knownRequestTokens > result.usage.totalTokens) result.partial = true;
    if (result.toolMs != null && metrics?.tools?.intervals) {
      const spans = mergeSpans(requests.flatMap((request) => request.completedAt != null && request.completedAt > request.startedAt ? [[request.startedAt, request.completedAt] as const] : []));
      result.toolMs = Math.min(result.toolMs, outsideMs(metrics.tools.intervals, spans));
    }
  } else if (!compact && !generation && meta.llm !== false) {
    result.partial = true;
    if (result.elapsedMs != null) result.unsplitMs = Math.max(0, result.elapsedMs - (result.toolMs ?? 0));
  }
  else if (meta.llm === false) result.calls = 0;
  if (result.unknownUsageCalls > 0) result.partial = true;
  if (generation) {
    const source = metricsRecord(meta.generation);
    result.generationCostUsd = finite(source.officialCostUsd);
    result.partial ||= result.generationCostUsd == null;
    // Generation costs have a different basis; never mix them into LLM token usage.
    result.usage = null;
  } else {
    result.modelCostUsd = finite(result.usage?.cost?.total);
    result.partial ||= result.usage == null && meta.llm !== false;
    addGenerationReceipts(result, Object.values(metrics?.generations ?? {}));
  }
  return result;
}

export function addGenerationReceipts(stats: ExecutionStats, receipts: readonly Pick<GenerationReceipt, "status" | "costUsd">[]) {
  for (const receipt of receipts) {
    stats.generations += 1;
    if (receipt.status === "failed") stats.generationFailures += 1;
    else if (receipt.costUsd == null) stats.partial = true;
    else stats.generationCostUsd = (stats.generationCostUsd ?? 0) + receipt.costUsd;
  }
}

export function collectImageToTextTiming(metas: readonly unknown[]) {
  let durationMs: number | null = null;
  let timedCalls = 0;
  for (const meta of metas) {
    const calls = metricsRecord(metricsRecord(meta).imageToText).calls;
    if (!Array.isArray(calls)) continue;
    for (const call of calls) {
      const duration = finite(metricsRecord(call).durationMs);
      if (duration != null) { durationMs = sum(durationMs, duration); timedCalls += 1; }
    }
  }
  return { durationMs, timedCalls };
}

function mergeSpans(spans: readonly (readonly [number, number])[]): [number, number][] {
  const merged: [number, number][] = [];
  for (const [start, end] of [...spans].sort((a, b) => a[0] - b[0])) {
    const last = merged.at(-1);
    if (last && start <= last[1]) last[1] = Math.max(last[1], end);
    else merged.push([start, end]);
  }
  return merged;
}

function outsideMs(spans: readonly (readonly [number, number])[], cut: readonly (readonly [number, number])[]) {
  return spans.reduce((total, [start, end]) => total + end - start
    - cut.reduce((overlap, [from, to]) => overlap + Math.max(0, Math.min(end, to) - Math.max(start, from)), 0), 0);
}

/** Union of measured tool intervals. Parent wrappers/parallel children do not inflate wall time. */
export function collectToolMetrics(contents: readonly (readonly ContentBlock[])[]): ToolMetrics {
  const tools = new Map<string, { error: boolean; start: number | null; end: number | null }>();
  for (const content of contents) for (const block of content) {
    if (block.type !== "tool_use" && block.type !== "tool_result") continue;
    const id = block.type === "tool_use" ? block.id : block.tool_use_id;
    const previous = tools.get(id);
    const timing = metricsRecord(metricsRecord(block._meta).timing);
    const start = typeof timing.startedAt === "string" ? finite(Date.parse(timing.startedAt)) : null;
    const end = typeof timing.completedAt === "string" ? finite(Date.parse(timing.completedAt)) : null;
    tools.set(id, { error: previous?.error === true || (block.type === "tool_result" && block.is_error === true), start: start ?? previous?.start ?? null, end: end ?? previous?.end ?? null });
  }
  const intervals = [...tools.values()].flatMap(({ start, end }) => start != null && end != null && end >= start ? [[start, end] as const] : []);
  const merged = mergeSpans(intervals);
  const activeMs = merged.reduce((total, [start, end]) => total + end - start, 0);
  while (merged.length > TOOL_TIMELINE_INTERVALS) {
    let narrowest = Number.POSITIVE_INFINITY;
    let at = -1;
    let joined: [number, number] | null = null;
    let previous: [number, number] | null = null;
    for (const [index, interval] of merged.entries()) {
      if (previous && interval[0] - previous[1] < narrowest) {
        narrowest = interval[0] - previous[1];
        at = index - 1;
        joined = [previous[0], interval[1]];
      }
      previous = interval;
    }
    if (!joined) break;
    merged.splice(at, 2, joined);
  }
  return {
    calls: tools.size, errors: [...tools.values()].filter((tool) => tool.error).length, timedCalls: intervals.length,
    activeMs: intervals.length ? activeMs : tools.size ? null : 0,
    ...(merged.length ? { intervals: merged } : {}),
  };
}
