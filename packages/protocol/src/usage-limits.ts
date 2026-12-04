import * as z from "zod";

export const usageWindowSchema = z.object({
  id: z.string().min(1).max(64),
  label: z.string().max(100).optional(),
  minutes: z.number().int().positive().nullable(),
  usedPercent: z.number().min(0).max(10_000),
  resetsAt: z.string().datetime().nullable(),
});
export type UsageWindow = z.infer<typeof usageWindowSchema>;

export const usageLimitsSchema = z.object({
  provider: z.string().min(1).max(100),
  plan: z.string().max(64).nullable(),
  windows: z.array(usageWindowSchema).max(16),
});
export type UsageLimits = z.infer<typeof usageLimitsSchema>;

export const currentUsagePercent = (window: UsageWindow, now = Date.now()) =>
  window.resetsAt && Date.parse(window.resetsAt) <= now ? 0 : window.usedPercent;

export function usageResetIso(seconds: unknown): string | null {
  const value = typeof seconds === "string" && seconds.trim() ? Number(seconds) : seconds;
  return typeof value === "number" && Number.isFinite(value) && value > 0 && value < 253_402_300_800 ? new Date(value * 1000).toISOString() : null;
}

export const usagePercent = (value: unknown, scale: 1 | 100): number | null => {
  const number = typeof value === "string" && value.trim() ? Number(value) : value;
  return typeof number === "number" && Number.isFinite(number) && number >= 0 ? Math.min(10_000, number * (100 / scale)) : null;
};
