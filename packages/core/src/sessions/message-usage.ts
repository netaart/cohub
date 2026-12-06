import { sessionMessages } from "@cohub/db";
import type { UsageAttribution } from "@cohub/protocol/model-usage";
import type { Usage } from "@cohub/protocol/core";
import { readUsageCredential, readUsageHost, resolveHarness } from "@cohub/protocol/runtime";
import { and, eq } from "drizzle-orm";
import type { PgDatabase, PgQueryResultHKT } from "drizzle-orm/pg-core";
import type { ModelUsageRecord } from "../model-usage/record.js";
import { readImageToTextCalls } from "./image-to-text.js";

// biome-ignore lint/suspicious/noExplicitAny: any Postgres driver, including transactions.
type Executor = PgDatabase<PgQueryResultHKT, any, any>;

export type LlmRequestStats = {
  requestCount: number;
  successCount: number;
  errorCount: number;
};

type UsageMessage = Pick<
  typeof sessionMessages.$inferSelect,
  "id" | "sessionId" | "role" | "provider" | "model" | "usage" | "meta" | "errorMessage" | "stopReason" | "createdAt"
>;

const asRecord = (value: unknown): Record<string, unknown> | null =>
  value && typeof value === "object" && !Array.isArray(value)
    ? value as Record<string, unknown>
    : null;

const positiveInteger = (value: unknown): number | null =>
  typeof value === "number" && Number.isInteger(value) && value > 0
    ? value
    : null;

const nonNegativeInteger = (value: unknown): number | null =>
  typeof value === "number" && Number.isInteger(value) && value >= 0
    ? value
    : null;

const isSuccessfulMessage = (message: { errorMessage?: unknown; stopReason?: unknown }) =>
  !message.errorMessage && message.stopReason !== "error" && message.stopReason !== "aborted";

export function resolveLlmRequestStats(message: { role: string; errorMessage?: unknown; stopReason?: unknown; meta?: unknown }): LlmRequestStats {
  const meta = asRecord(message.meta);
  const compaction = message.role === "system" && meta?.messageKind === "compacted"
    ? asRecord(meta.compaction)
    : null;

  if (compaction) {
    const providerCalls = asRecord(compaction.providerCalls);
    const requestCount = positiveInteger(providerCalls?.total);
    const successCount = nonNegativeInteger(providerCalls?.succeeded);
    const errorCount = nonNegativeInteger(providerCalls?.failed);
    if (
      requestCount != null &&
      successCount != null &&
      errorCount != null &&
      successCount + errorCount === requestCount
    ) {
      return { requestCount, successCount, errorCount };
    }
  }

  const requestCount = positiveInteger(compaction?.providerCallCount) ?? 1;
  return isSuccessfulMessage(message)
    ? { requestCount, successCount: requestCount, errorCount: 0 }
    : { requestCount, successCount: 0, errorCount: requestCount };
}

export type MessageUsageCharge = { payer: "personal" | "space_wallet"; amountUsd: number };

export function llmMessageUsageRecords(
  message: UsageMessage,
  context: {
    spaceId: string;
    userId: string | null;
    attribution: UsageAttribution | null;
    charges?: ReadonlyMap<string, MessageUsageCharge>;
  },
): ModelUsageRecord[] {
  const meta = asRecord(message.meta);
  const charged = (operationId: string) => {
    const charge = context.charges?.get(operationId);
    if (!charge) return null;
    return charge.payer === "space_wallet"
      ? { personalUsd: 0, walletUsd: charge.amountUsd }
      : { personalUsd: charge.amountUsd, walletUsd: 0 };
  };
  const base = {
    at: message.createdAt ?? new Date(),
    userId: context.userId,
    spaceId: context.spaceId,
    sessionId: message.sessionId,
    modelCategory: "llm" as const,
    harness: resolveHarness(meta),
    attribution: context.attribution,
  };
  const stats = resolveLlmRequestStats(message);
  return [
    {
      ...base,
      operation: message.role === "system" && meta?.messageKind === "compacted" ? "compaction" : "agent_turn",
      credential: readUsageCredential(meta),
      provider: message.provider,
      host: readUsageHost(meta),
      model: message.model,
      usage: asRecord(message.usage) as Usage | null,
      requests: stats.requestCount,
      succeeded: stats.successCount,
      failed: stats.errorCount,
      charged: charged(`llm:${message.id}`),
    },
    ...readImageToTextCalls(message.meta).map((call): ModelUsageRecord => ({
      ...base,
      operation: "image_to_text",
      credential: call.credential,
      provider: call.provider,
      host: call.host,
      model: call.model,
      usage: call.usage,
      succeeded: call.status === "succeeded" ? 1 : 0,
      failed: call.status === "failed" ? 1 : 0,
      charged: charged(`llm:image-to-text:${message.id}:${call.sourceKey}`),
    })),
  ];
}

export async function resolveUsageActorUserId(
  db: Executor,
  message: Pick<typeof sessionMessages.$inferSelect, "sessionId" | "meta">,
): Promise<string | null> {
  const meta = asRecord(message.meta);
  if (typeof meta?.actorUserId === "string" && meta.actorUserId.trim()) return meta.actorUserId.trim();
  const anchorUserMessageId = typeof meta?.anchorUserMessageId === "string" ? meta.anchorUserMessageId : null;
  if (!anchorUserMessageId) return null;
  const [anchor] = await db
    .select({ meta: sessionMessages.meta })
    .from(sessionMessages)
    .where(and(eq(sessionMessages.id, anchorUserMessageId), eq(sessionMessages.sessionId, message.sessionId)))
    .limit(1);
  const userId = asRecord(anchor?.meta)?.userId;
  return typeof userId === "string" && userId.trim() ? userId.trim() : null;
}
