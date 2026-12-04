import { usagePercent, usageResetIso, type UsageLimits, type UsageWindow } from "@neta-art/cohub";
import { record, type JsonRecord } from "./json-rpc.js";

const HOUR = 60, DAY = 24 * HOUR;
const SPANS: Record<string, number> = { five_hour: 5 * HOUR, seven_day: 7 * DAY };
const SHORT_SPAN = /^(\d+)(h|d)(?:_(\w+))?$/;
const text = (value: unknown) => typeof value === "string" ? value : "";

function window(id: string, minutes: number | null, used: number | null, resetsAt: string | null, label?: string): UsageWindow[] {
  return used === null ? [] : [{ id: id.slice(0, 64), ...(label ? { label: label.slice(0, 100) } : {}), minutes, usedPercent: Math.round(used), resetsAt }];
}

const limits = (provider: string, plan: unknown, windows: UsageWindow[]): UsageLimits | null =>
  windows.length ? { provider, plan: text(plan).slice(0, 64) || null, windows: windows.slice(0, 16) } : null;

export function claudeLimits(info: JsonRecord, provider: string): UsageLimits | null {
  const windows = Object.entries(record(info.unifiedWindows)).flatMap(([id, value]) => {
    if (id.includes("overage")) return [];
    const entry = record(value);
    return window(id, SPANS[id] ?? null, usagePercent(entry.utilization, 1), usageResetIso(entry.resetsAt));
  });
  return limits(provider, null, windows);
}

export function anthropicHeaderLimits(headers: Record<string, string>, provider: string): UsageLimits | null {
  const windows = Object.keys(headers).flatMap((name) => {
    const span = /^anthropic-ratelimit-unified-(.+)-utilization$/.exec(name.toLowerCase())?.[1];
    const parts = span ? SHORT_SPAN.exec(span) : null;
    if (!span || !parts || parts[3] === "oi") return [];
    const minutes = Number(parts[1]) * (parts[2] === "h" ? HOUR : DAY);
    const id = span === "5h" ? "five_hour" : span === "7d" ? "seven_day" : span;
    return window(id, minutes, usagePercent(headers[name], 1), usageResetIso(headers[`anthropic-ratelimit-unified-${span}-reset`]), parts[3]);
  });
  return limits(provider, null, windows);
}

export function codexHeaderLimits(headers: Record<string, string>, provider: string): UsageLimits | null {
  const windows = Object.keys(headers).flatMap((name) => {
    const match = /^x-([a-z0-9_-]+?)-(primary|secondary)-used-percent$/.exec(name.toLowerCase());
    if (!match) return [];
    const [, limit = "", slot = ""] = match;
    const minutes = Number(headers[`x-${limit}-${slot}-window-minutes`]);
    return window(`${limit}:${slot}`, Number.isInteger(minutes) && minutes > 0 ? minutes : null, usagePercent(headers[name], 100),
      usageResetIso(headers[`x-${limit}-${slot}-reset-at`]), limit === "codex" ? undefined : headers[`x-${limit}-limit-name`] || limit);
  });
  return limits(provider, null, windows);
}

export function codexRateLimits(result: JsonRecord, provider: string): UsageLimits | null {
  const byId = record(result.rateLimitsByLimitId);
  const snapshots = Object.keys(byId).length ? Object.values(byId).map(record) : [record(result.rateLimits)];
  const windows = snapshots.flatMap((snapshot) => {
    const limit = text(snapshot.limitId) || "codex";
    return (["primary", "secondary"] as const).flatMap((slot) => {
      const entry = record(snapshot[slot]);
      const minutes = Number(entry.windowDurationMins);
      return window(`${limit}:${slot}`, Number.isInteger(minutes) && minutes > 0 ? minutes : null, usagePercent(entry.usedPercent, 100),
        usageResetIso(entry.resetsAt), limit === "codex" ? undefined : text(snapshot.limitName) || limit);
    });
  });
  return limits(provider, snapshots.map((snapshot) => text(snapshot.planType)).find(Boolean), windows);
}
