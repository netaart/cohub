import { sessionForks, sessionTurnSegments, sessionTurns, spaceMembers, spaces, spaceSessions, userProfiles } from "@cohub/db";
import { roleHasPermission } from "@cohub/core/permissions";
import { and, eq, isNull, sql } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import type { db } from "../db.js";
import type { SessionOwner } from "@cohub/model-runtime/acp-session-proof";

export type SessionAttempt = { user: string; space: string; session: string; turn: string; model: string };

// Resolve membership and the live local branch in one snapshot, including on provider retries.
export async function readSessionOwner(database: Pick<typeof db, "select">, input: SessionAttempt): Promise<SessionOwner | null> {
  const { user, space, session, turn, model } = input;
  const segment = sessionTurnSegments;
  const first = alias(sessionTurns, "branch_first");
  const previous = alias(sessionTurnSegments, "branch_parent");
  const anchor = alias(sessionTurns, "fork_anchor");
  const rows = await database.select({
    role: spaceMembers.role, segment: segment.id, ordinal: segment.ordinal, start: segment.fromSequence,
    first: first.id, fork: sessionForks.id, anchor: sessionForks.anchorSequence, forkSpace: sessionForks.spaceId,
    source: segment.sourceSessionId, sequence: sessionTurns.sequence, parent: previous.id, anchorTurn: anchor.id,
    access: sql<string>`${sessionTurns.meta}->>'accessMode'`,
  }).from(sessionTurns)
    .innerJoin(spaceSessions, eq(spaceSessions.id, sessionTurns.sessionId))
    .innerJoin(spaces, eq(spaces.id, spaceSessions.spaceId))
    .innerJoin(spaceMembers, and(eq(spaceMembers.spaceId, spaces.id), eq(spaceMembers.userId, sessionTurns.userUuid)))
    .innerJoin(userProfiles, eq(userProfiles.userUuid, spaceMembers.userId))
    .innerJoin(segment, and(eq(segment.sessionId, spaceSessions.id), isNull(segment.toSequence)))
    .innerJoin(first, and(eq(first.sessionId, segment.sessionId), eq(first.sequence, segment.fromSequence)))
    .leftJoin(sessionForks, eq(sessionForks.childSessionId, spaceSessions.id))
    .leftJoin(previous, and(eq(previous.sessionId, segment.sessionId), eq(previous.sourceSessionId, sessionForks.anchorSourceSessionId),
      eq(previous.toSequence, sessionForks.anchorSequence), eq(previous.ordinal, sql`${segment.ordinal} - 1`)))
    .leftJoin(anchor, and(eq(anchor.id, sessionForks.anchorTurnId), eq(anchor.sessionId, sessionForks.anchorSourceSessionId),
      eq(anchor.spaceId, spaces.id), eq(anchor.sequence, sessionForks.anchorSequence)))
    .where(and(
      eq(sessionTurns.id, turn), eq(sessionTurns.status, "running"), eq(sessionTurns.executionKind, "agent"),
      eq(sessionTurns.userUuid, user), eq(sessionTurns.spaceId, space), eq(sessionTurns.sessionId, session),
      eq(sessionTurns.provider, "cohub"), eq(sessionTurns.model, model), eq(spaces.id, space), isNull(spaces.suspendedAt),
      isNull(userProfiles.deactivatedAt), eq(spaceSessions.status, "active"), eq(first.spaceId, space),
      sql`${sessionTurns.meta}->'context'->>'kind' = 'public_api'`,
      sql`${sessionTurns.meta}->'directAccountPrompt' = 'true'::jsonb`,
      sql`${sessionTurns.meta}->>'userId' = ${user}`,
      sql`${sessionTurns.meta}->>'harness' = 'cohub'`,
      sql`${sessionTurns.meta}->'executionBatch'->'turnIds' = jsonb_build_array(${sessionTurns.id})`,
    )).limit(2);
  const row = rows[0];
  if (rows.length !== 1 || !row || row.source !== session || row.start > row.sequence) return null;
  if (row.access !== "read_only" && row.access !== "full_access") return null;
  if (!roleHasPermission(row.role, row.access === "read_only" ? "session.prompt.readonly" : "session.prompt.fullaccess")) return null;
  if (row.fork) {
    if (!row.parent || !row.anchorTurn || row.forkSpace !== space || row.anchor === null || row.start !== row.anchor + 1 || row.ordinal < 2) return null;
  } else if (row.ordinal !== 1 || row.start !== 1) return null;
  return { user, space, session, branch: JSON.stringify([row.fork, row.segment, row.first]) };
}
