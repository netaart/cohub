import { recordModelUsage, type ModelUsageRecord } from "@cohub/core/model-usage";
import type { GenerationContentBlock } from "@cohub/protocol/generation";
import { db } from "./db.js";
import { redisCommandClient } from "./redis.js";

const STATS_IDEMPOTENCY_TTL_SECONDS = 7 * 24 * 60 * 60;

export type GenerationUsageRecord = Omit<ModelUsageRecord, "at" | "harness" | "credential" | "host" | "usage" | "succeeded" | "failed" | "requests">;

const base = (record: GenerationUsageRecord) => ({ ...record, at: new Date(), credential: "platform" as const });

export const countOutputMedia = (output: GenerationContentBlock[]) =>
  output.filter((block) => block.type !== "text").length;

async function writeSafely(records: ModelUsageRecord[], context: Record<string, unknown>) {
  try {
    await recordModelUsage(db, records);
    return true;
  } catch (error) {
    console.warn("[UsageStats] failed to record generation usage", { ...context, error });
    return false;
  }
}

/** Fails open when Redis is down: a rare double count beats losing usage. */
async function writeOnce(key: string, record: ModelUsageRecord, context: Record<string, unknown>) {
  const claimed = await redisCommandClient.set(key, "1", "EX", STATS_IDEMPOTENCY_TTL_SECONDS, "NX").then((result) => result === "OK", () => true);
  if (!claimed) return;
  if (!(await writeSafely([record], context))) await redisCommandClient.del(key).catch(() => undefined);
}

export async function recordGenerationSuccess(taskRunId: string, record: GenerationUsageRecord): Promise<void> {
  await writeOnce(`cohub:generation-usage-stats:${taskRunId}`, { ...base(record), succeeded: 1, failed: 0 }, { taskRunId, model: record.model });
}

export async function recordGenerationFailure(taskRunId: string, record: GenerationUsageRecord): Promise<void> {
  await writeSafely([{ ...base(record), succeeded: 0, failed: 1 }], { taskRunId, model: record.model });
}

export async function recordGenerationCharge(taskRunId: string, record: GenerationUsageRecord): Promise<void> {
  await writeOnce(`cohub:generation-usage-charge:${taskRunId}`, { ...base(record), requests: 0, succeeded: 0, failed: 0, costUsd: 0, mediaCount: 0 }, { taskRunId, model: record.model });
}
