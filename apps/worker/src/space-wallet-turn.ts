import { sessionTurns } from "@cohub/db";
import { isSettledStatsTurn } from "@cohub/protocol/model";
import { and, eq, sql } from "drizzle-orm";
import { db } from "./db.js";
import { dispatchTurnUpdated } from "./realtime-events.js";
import { toTurnRecord } from "./tasks/generation-session.js";

export async function markTurnPaidBySpaceWallet(spaceId: string, turnId: string) {
  const [row] = await db.update(sessionTurns)
    .set({ meta: sql`coalesce(${sessionTurns.meta}, '{}'::jsonb) || '{"paidBySpaceWallet":true}'::jsonb`, updatedAt: new Date() })
    .where(and(eq(sessionTurns.id, turnId), sql`${sessionTurns.meta}->'paidBySpaceWallet' is distinct from 'true'::jsonb`))
    .returning();
  if (row && isSettledStatsTurn(row)) await dispatchTurnUpdated({ spaceId, turn: toTurnRecord(row) });
}
