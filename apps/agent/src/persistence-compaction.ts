import { resolveWalletMessageEligibility } from "@cohub/core/space-wallet";
import { withNextSessionMessageSequence } from "@cohub/core/sessions";
import { and, asc, eq, sql } from "drizzle-orm";
import type { Usage } from "@cohub/protocol/core";
import { usageCredentialMeta, type UsageCredential } from "@cohub/protocol/runtime";
import type {
  ContextCompactionMeta,
  ContextCompactionTriggerReason,
  PersistMessageInput,
} from "@cohub/protocol/model";
import { sessionMessages } from "@cohub/db";
import { enqueueSessionMessagePostprocess } from "./session-message-postprocess-queue.js";
import { db } from "./db.js";
import { logger } from "./logger.js";
import { normalizeUsage, toMessageRecord } from "./persistence-records.js";
import { publishMessagePersisted } from "./persistence-events.js";

type PersistCompactionEventInput = {
  spaceId: string;
  sessionId: string;
  actorUserId: string | null;
  compactionId: string;
  triggerTurnId: string;
  firstKeptTurnId: string | null;
  llmRound: number | null;
  triggerReason: ContextCompactionTriggerReason;
  summary: string;
  tokensBefore: number;
  estimatedTokensAfter: number | null;
  firstKeptEntryId: string;
  model: { provider: string; id: string; credential?: UsageCredential; baseUrl?: string };
  contextWindow: number;
  keepRecentTokens: number;
  summarizedMessageCount: number;
  attemptCount: number;
  providerCalls: {
    total: number;
    succeeded: number;
    failed: number;
  };
  isSplitTurn: boolean;
  usage: Usage | null | undefined;
  durationMs: number;
  archivePath: string | undefined;
};

/**
 * First retained message. Readers start the context there; the compaction itself
 * is recorded in the Turn that triggered it, in execution order.
 */
async function findRetainedTailAnchor(input: PersistCompactionEventInput): Promise<string | null> {
  const [byEntry] = await db.select({ id: sessionMessages.id })
    .from(sessionMessages)
    .where(and(
      eq(sessionMessages.sessionId, input.sessionId),
      input.firstKeptTurnId ? eq(sessionMessages.turnId, input.firstKeptTurnId) : undefined,
      sql`${sessionMessages.meta}->>'agentSessionEntryId' = ${input.firstKeptEntryId}`,
    ))
    .limit(1);
  if (byEntry) return byEntry.id;
  if (input.isSplitTurn) throw new Error(`Compaction anchor not found: ${input.firstKeptEntryId}`);
  if (!input.firstKeptTurnId) return null;
  const [byTurn] = await db.select({ id: sessionMessages.id })
    .from(sessionMessages)
    .where(and(eq(sessionMessages.sessionId, input.sessionId), eq(sessionMessages.turnId, input.firstKeptTurnId)))
    .orderBy(asc(sessionMessages.sequence))
    .limit(1);
  return byTurn?.id ?? null;
}

export async function persistCompactionEvent(input: PersistCompactionEventInput): Promise<{ messageId: string } | null> {
  const completedAt = new Date();
  const startedAt = new Date(completedAt.getTime() - Math.max(0, input.durationMs));
  const usage = normalizeUsage(input.usage as PersistMessageInput["message"]["usage"]);

  let messageRow: typeof sessionMessages.$inferSelect;
  let beforeMessageId: string | null;
  try {
    beforeMessageId = await findRetainedTailAnchor(input);
    const [ordinalRow] = await db.select({ ordinal: sql<number>`count(*)::int + 1` })
      .from(sessionMessages)
      .where(and(
        eq(sessionMessages.sessionId, input.sessionId),
        eq(sessionMessages.turnId, input.triggerTurnId),
        sql`${sessionMessages.meta}->>'messageKind' = 'compacted'`,
      ));
    const compaction: ContextCompactionMeta = {
      version: 1,
      compactionId: input.compactionId,
      scope: "within_turn",
      ownerTurnId: input.triggerTurnId,
      ordinalInTurn: ordinalRow?.ordinal ?? 1,
      llmRound: input.llmRound,
      triggerReason: input.triggerReason,
      contextWindow: input.contextWindow,
      tokensBefore: input.tokensBefore,
      estimatedTokensAfter: input.estimatedTokensAfter,
      provider: input.model.provider,
      model: input.model.id,
      keepRecentTokens: input.keepRecentTokens,
      summarizedMessageCount: input.summarizedMessageCount,
      attemptCount: input.attemptCount,
      providerCalls: input.providerCalls,
      isSplitTurn: input.isSplitTurn,
      firstKeptEntryId: input.firstKeptEntryId,
      archivePath: input.archivePath ?? null,
      compactedAt: completedAt.toISOString(),
      placement: {
        beforeSessionEntryId: input.firstKeptEntryId,
        beforeMessageId,
      },
    };
    const [row] = await withNextSessionMessageSequence(db, input.sessionId, (sequence) => db.insert(sessionMessages).values({
      sessionId: input.sessionId,
      turnId: input.triggerTurnId,
      role: "system",
      content: [{ type: "system_note", note_type: "compacted", text: input.summary }],
      text: null,
      provider: input.model.provider,
      model: input.model.id,
      sequence,
      idempotencyKey: `compaction:${input.compactionId}`,
      usage,
      meta: {
        messageKind: "compacted",
        turnId: input.triggerTurnId,
        actorUserId: input.actorUserId,
        compaction,
        ...usageCredentialMeta(input.model),
        walletBillingEligible: resolveWalletMessageEligibility(),
      },
      startedAt,
      completedAt,
      durationMs: input.durationMs,
    }).returning());
    if (!row) throw new Error("Failed to insert compact message");
    messageRow = row;
  } catch (error) {
    logger.error(`[Compaction] persistence failed sessionId=${input.sessionId}:`, error);
    return null;
  }

  await publishMessagePersisted(input.spaceId, toMessageRecord(messageRow)).catch((error) => {
    logger.warn("[Compaction] failed to publish compact message persisted", error);
  });
  await enqueueSessionMessagePostprocess({ sessionId: input.sessionId, message: messageRow }).catch((error) => logger.warn("[Compaction] failed to enqueue usage postprocess", error));

  logger.info(
    `[Compaction] persisted turnId=${input.triggerTurnId} msgSeq=${messageRow.sequence} anchor=${beforeMessageId ?? "none"} sessionId=${input.sessionId}`,
  );
  return { messageId: messageRow.id };
}
