import { readSessionInitiator, readSessionOriginInitiator, type SessionActiveTurn, type SessionAwaitingInput, type SessionRecord, type SessionTurnIssue } from "@cohub/protocol/model";
import type { RealtimeSessionRecord } from "@cohub/protocol/realtime";
import { readSessionParticipantUserUuids } from "./session-meta.js";

const toIsoOrNull = (value: Date | string | null | undefined) => {
  if (!value) return null;
  return value instanceof Date ? value.toISOString() : value;
};

const toIso = (value: Date | string | null | undefined) => toIsoOrNull(value) ?? new Date().toISOString();

export type RealtimeSessionInput = SessionRecord | {
  id: string;
  spaceId: string;
  userUuid?: string | null;
  title: string | null;
  source: string | null;
  status: string | null;
  externalSessionId: string | null;
  latestMessageText?: string | null;
  lastMessageAt: Date | string | null;
  lastMessageId: string | null;
  createdAt: Date | string | null;
  updatedAt: Date | string | null;
  activeTurn?: SessionActiveTurn | null;
  activeTurnSequence?: number;
  lastTurnIssue?: SessionTurnIssue | null;
  awaitingInput?: SessionAwaitingInput | null;
  awaitingInputReadAt?: string;
  archivedAt?: string | null;
  meta?: unknown;
};

export const toRealtimeSessionRecord = (session: RealtimeSessionInput): RealtimeSessionRecord => ({
  id: session.id,
  spaceId: session.spaceId,
  userUuid: session.userUuid ?? null,
  title: session.title,
  source: session.source,
  status: session.status,
  ...(session.activeTurn !== undefined
    ? { activeTurn: session.activeTurn }
    : {}),
  ...(session.activeTurnSequence !== undefined
    ? { activeTurnSequence: session.activeTurnSequence }
    : {}),
  ...(session.lastTurnIssue !== undefined
    ? { lastTurnIssue: session.lastTurnIssue }
    : {}),
  ...(session.awaitingInput !== undefined && session.awaitingInputReadAt
    ? { awaitingInput: session.awaitingInput, awaitingInputReadAt: session.awaitingInputReadAt }
    : {}),
  externalSessionId: session.externalSessionId,
  latestMessageText: session.latestMessageText ?? null,
  lastMessageAt: toIsoOrNull(session.lastMessageAt),
  lastMessageId: session.lastMessageId,
  ...(session.archivedAt !== undefined ? { archivedAt: session.archivedAt } : {}),
  createdAt: toIso(session.createdAt),
  updatedAt: toIso(session.updatedAt),
  ...("meta" in session
    ? {
      participantUserUuids: readSessionParticipantUserUuids(session.meta),
      initiator: readSessionInitiator(session) ?? undefined,
      originInitiator: readSessionOriginInitiator(session) ?? undefined,
    }
    : {}),
});
