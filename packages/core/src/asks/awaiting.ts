import { randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import type { PostgresJsDatabase } from "drizzle-orm/postgres-js";
import { spaceSessions } from "@cohub/db";
import type { SessionActiveTurn, SessionAwaitingInput } from "@cohub/protocol/model";
import type { RealtimeRoom, SessionUpdatedEvent } from "@cohub/protocol/realtime";
import { resolveSessionAudienceRooms } from "../sessions/session-audience.js";
import { readSessionActiveTurn } from "../sessions/snapshot.js";
import { toRealtimeSessionRecord } from "../sessions/realtime-record.js";
import { readApprovalSummaries } from "./approvals.js";
import { readAskSummaries } from "./service.js";

type Database = PostgresJsDatabase<Record<string, unknown>>;
type ApprovalRedis = Parameters<typeof readApprovalSummaries>[0];

export type AwaitingInputSnapshot = { awaitingInput: SessionAwaitingInput; awaitingInputReadAt: string };

export async function readAwaitingInput(
  deps: { db: Database; redis: ApprovalRedis },
  sessions: ReadonlyArray<{ id: string; spaceId: string; activeTurn?: Pick<SessionActiveTurn, "id" | "status"> | null }>,
): Promise<Map<string, AwaitingInputSnapshot>> {
  const snapshots = new Map<string, AwaitingInputSnapshot>();
  if (sessions.length === 0) return snapshots;
  const awaitingInputReadAt = new Date().toISOString();
  const running = sessions.flatMap((session) =>
    session.activeTurn && session.activeTurn.status !== "queued" ? [{ id: session.id, spaceId: session.spaceId, turnId: session.activeTurn.id }] : []);
  const [approvals, asks] = await Promise.all([
    readApprovalSummaries(deps.redis, running).catch(() => null),
    readAskSummaries(deps.db, sessions.map((session) => session.id)).catch(() => null),
  ]);
  if (!asks) return snapshots;
  const runningIds = new Set(running.map((session) => session.id));
  for (const session of sessions) {
    const approval = runningIds.has(session.id) ? approvals?.get(session.id) : null;
    if (approval === undefined) continue;
    snapshots.set(session.id, { awaitingInput: { approval, asks: asks.get(session.id) ?? null }, awaitingInputReadAt });
  }
  return snapshots;
}

export async function publishAwaitingInput(
  deps: { db: Database; redis: ApprovalRedis; publish(event: SessionUpdatedEvent & { rooms: RealtimeRoom[] }): Promise<unknown> },
  sessionId: string,
) {
  const [[session], active] = await Promise.all([
    deps.db.select().from(spaceSessions).where(eq(spaceSessions.id, sessionId)).limit(1),
    readSessionActiveTurn(deps.db, sessionId),
  ]);
  if (!session) return;
  const [snapshot, rooms] = await Promise.all([
    readAwaitingInput(deps, [{ id: session.id, spaceId: session.spaceId, activeTurn: active.activeTurn }]).then((map) => map.get(session.id)),
    resolveSessionAudienceRooms(deps.db, session),
  ]);
  if (!snapshot) return;
  await deps.publish({
    id: randomUUID(),
    timestamp: Date.now(),
    domain: "session",
    type: "session.updated",
    spaceId: session.spaceId,
    sessionId: session.id,
    rooms,
    payload: { session: toRealtimeSessionRecord({ ...session, ...active, ...snapshot }), changed: ["awaitingInput"] },
  });
}
