import { resolveWalletMessageEligibility } from "@cohub/core/space-wallet";
import { interruptedTurnUsage } from "@cohub/core/sessions";
import { and, asc, desc, eq, gte, lt, sql } from "drizzle-orm";
import type { Usage } from "@cohub/protocol/core";
import { usageCredentialMeta, type UsageCredential } from "@cohub/protocol/runtime";
import type {
  ContextCompactionMeta,
  ContextCompactionTriggerReason,
  PersistMessageInput,
} from "@cohub/protocol/model";
import { sessionMessages, sessionTurns } from "@cohub/db";
import { scheduleSessionSnapshot } from "./session-snapshot.js";
import { enqueueSessionMessagePostprocess } from "./session-message-postprocess-queue.js";
import { indexTurnReferences } from "./reference-index.js";
import { db } from "./db.js";
import { logger } from "./logger.js";
import { publishRealtimeEnvelope } from "./redis.js";
import { normalizeUsage, toMessageRecord, toTurnRecord } from "./persistence-records.js";
import { addUsage, buildIntermediateObjectsForTurn } from "./persistence-intermediates.js";
import { publishMessagePersisted } from "./persistence-events.js";

const ACTIVE_TURN_STATUSES: readonly string[] = ["queued", "running", "abort_requested"];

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
  model: { provider: string; id: string; credential?: UsageCredential; baseUrl?: string; byokProviderId?: string };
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

type Anchor = { id: string; sequence: number; turnId: string | null };
type Executor = Pick<typeof db, "select">;

/** First retained DB message; the compaction is inserted right before it. */
async function findRetainedTailAnchor(tx: Executor, input: PersistCompactionEventInput): Promise<Anchor | null> {
  const columns = { id: sessionMessages.id, sequence: sessionMessages.sequence, turnId: sessionMessages.turnId };
  const [byEntry] = await tx.select(columns)
    .from(sessionMessages)
    .where(and(
      eq(sessionMessages.sessionId, input.sessionId),
      input.firstKeptTurnId ? eq(sessionMessages.turnId, input.firstKeptTurnId) : undefined,
      sql`${sessionMessages.meta}->>'agentSessionEntryId' = ${input.firstKeptEntryId}`,
    ))
    .limit(1);
  if (byEntry) return byEntry;
  if (input.isSplitTurn) throw new Error(`Compaction anchor not found: ${input.firstKeptEntryId}`);
  if (!input.firstKeptTurnId) return null;
  const [byTurn] = await tx.select(columns)
    .from(sessionMessages)
    .where(and(eq(sessionMessages.sessionId, input.sessionId), eq(sessionMessages.turnId, input.firstKeptTurnId)))
    .orderBy(asc(sessionMessages.sequence))
    .limit(1);
  return byTurn ?? null;
}

/**
 * Persist a compaction right before the first retained message, in the Turn of the message it follows:
 * the end of the previous Turn for a cut between Turns, the cut point for a cut inside a Turn.
 * Without a retained anchor it is appended to the triggering Turn.
 */
export async function persistCompactionEvent(input: PersistCompactionEventInput): Promise<{ messageId: string; ownerTurnId: string } | null> {
  const completedAt = new Date();
  const startedAt = new Date(completedAt.getTime() - Math.max(0, input.durationMs));
  const usage = normalizeUsage(input.usage as PersistMessageInput["message"]["usage"]);

  let messageRow: typeof sessionMessages.$inferSelect;
  let ownerTurn: typeof sessionTurns.$inferSelect;
  try {
    ({ messageRow, ownerTurn } = await db.transaction(async (tx) => {
      const anchor = await findRetainedTailAnchor(tx, input);
      let ownerTurnId = input.triggerTurnId;
      let sequence: number;
      if (anchor) {
        const [previous] = await tx.select({ turnId: sessionMessages.turnId })
          .from(sessionMessages)
          .where(and(eq(sessionMessages.sessionId, input.sessionId), lt(sessionMessages.sequence, anchor.sequence)))
          .orderBy(desc(sessionMessages.sequence))
          .limit(1);
        ownerTurnId = previous?.turnId ?? anchor.turnId ?? input.triggerTurnId;
        sequence = anchor.sequence;
        await tx.update(sessionMessages)
          .set({ sequence: sql`${sessionMessages.sequence} + 1000000` })
          .where(and(eq(sessionMessages.sessionId, input.sessionId), gte(sessionMessages.sequence, sequence)));
        await tx.update(sessionMessages)
          .set({ sequence: sql`${sessionMessages.sequence} - 999999` })
          .where(and(eq(sessionMessages.sessionId, input.sessionId), gte(sessionMessages.sequence, sequence + 1000000)));
      } else {
        const [max] = await tx.select({ max: sql<number>`coalesce(max(${sessionMessages.sequence}), 0)::int` })
          .from(sessionMessages).where(eq(sessionMessages.sessionId, input.sessionId));
        sequence = (max?.max ?? 0) + 1;
      }
      const [owner] = await tx.select().from(sessionTurns)
        .where(and(eq(sessionTurns.id, ownerTurnId), eq(sessionTurns.sessionId, input.sessionId)))
        .limit(1);
      if (!owner) throw new Error(`Compaction owner Turn not found: ${ownerTurnId}`);
      const [ordinalRow] = await tx.select({ ordinal: sql<number>`count(*)::int + 1` })
        .from(sessionMessages)
        .where(and(
          eq(sessionMessages.sessionId, input.sessionId),
          eq(sessionMessages.turnId, ownerTurnId),
          sql`${sessionMessages.meta}->>'messageKind' = 'compacted'`,
        ));
      const compaction: ContextCompactionMeta = {
        version: 1,
        compactionId: input.compactionId,
        scope: "within_turn",
        ownerTurnId,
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
          beforeMessageId: anchor?.id ?? null,
        },
      };
      const [row] = await tx.insert(sessionMessages).values({
        sessionId: input.sessionId,
        turnId: ownerTurnId,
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
          turnId: ownerTurnId,
          actorUserId: input.actorUserId,
          compaction,
          ...usageCredentialMeta(input.model),
          walletBillingEligible: resolveWalletMessageEligibility(),
        },
        startedAt,
        completedAt,
        durationMs: input.durationMs,
      }).returning();
      if (!row) throw new Error("Failed to insert compact message");
      return { messageRow: row, ownerTurn: owner };
    }));
  } catch (error) {
    logger.error(`[Compaction] persistence failed sessionId=${input.sessionId}:`, error);
    return null;
  }

  // A settled owner Turn already archived its intermediates; rebuild them so the compaction shows there.
  if (!ACTIVE_TURN_STATUSES.includes(ownerTurn.status)) {
    try {
      const rebuilt = await buildIntermediateObjectsForTurn({ spaceId: input.spaceId, sessionId: input.sessionId, turnId: ownerTurn.id });
      const lastAssistant = [...rebuilt.rows].reverse().find((row) => row.role === "assistant") ?? null;
      const [rebuiltTurn] = await db.update(sessionTurns)
        .set({
          intermediateIndex: rebuilt.index ?? ownerTurn.intermediateIndex,
          intermediateSummary: rebuilt.summary,
          totalUsage: ownerTurn.status === "interrupted"
            ? interruptedTurnUsage(rebuilt.summary.usage, lastAssistant)
            : addUsage(rebuilt.summary.usage, ownerTurn.finalUsage as Usage | null),
          updatedAt: completedAt,
        })
        .where(and(eq(sessionTurns.id, ownerTurn.id), eq(sessionTurns.sessionId, input.sessionId)))
        .returning();
      if (rebuiltTurn) {
        ownerTurn = rebuiltTurn;
        indexTurnReferences({ spaceId: input.spaceId, sessionId: input.sessionId, turnId: ownerTurn.id, messages: rebuilt.rows });
        void scheduleSessionSnapshot(input.sessionId, ownerTurn.sequence);
      }
    } catch (error) {
      logger.warn("[Compaction] failed to rebuild owner turn", error);
    }
    await publishRealtimeEnvelope({
      domain: "session",
      type: "session.turn.updated",
      spaceId: input.spaceId,
      sessionId: input.sessionId,
      payload: { turn: toTurnRecord(ownerTurn) },
    }).catch((error) => logger.warn("[Compaction] failed to publish owner turn update", error));
  }

  await publishMessagePersisted(input.spaceId, toMessageRecord(messageRow)).catch((error) => {
    logger.warn("[Compaction] failed to publish compact message persisted", error);
  });
  await enqueueSessionMessagePostprocess({ sessionId: input.sessionId, message: messageRow }).catch((error) => logger.warn("[Compaction] failed to enqueue usage postprocess", error));

  logger.info(
    `[Compaction] persisted ownerTurnId=${ownerTurn.id} triggerTurnId=${input.triggerTurnId} msgSeq=${messageRow.sequence} sessionId=${input.sessionId}`,
  );
  return { messageId: messageRow.id, ownerTurnId: ownerTurn.id };
}
