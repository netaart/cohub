import assert from "node:assert/strict";
import { after, test } from "node:test";
import { eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/pglite";
import { sessionTurns, spaceSessions } from "@cohub/db";
import { publishSessionSnapshot, type SessionSnapshotEvent } from "./snapshot.js";
import { refreshSessionStats } from "./stats.js";
import { createTestDatabase } from "../../../../scripts/test/database.mjs";

type Database = Parameters<typeof refreshSessionStats>[0];

const dbPromise = (async () => {
  const client = await createTestDatabase();
  after(() => client.close());
  return drizzle(client) as unknown as Database;
})();

async function seed(...tokens: number[]) {
  const db = await dbPromise;
  const [session] = await db.insert(spaceSessions).values({ spaceId: crypto.randomUUID(), meta: {} }).returning();
  assert.ok(session);
  const turns = await db.insert(sessionTurns).values(tokens.map((totalTokens, index) => ({
    sessionId: session.id, sequence: index + 1, status: "completed" as const, userContent: [], totalUsage: { totalTokens },
  }))).returning();
  return { db, id: session.id, turns: turns.map((turn) => turn.id) };
}

test("stored Turn stats are reused until a Turn at or after fromSequence changes", async () => {
  const { db, id, turns } = await seed(10, 20);
  await refreshSessionStats(db, id);
  for (const turnId of turns) await db.update(sessionTurns).set({ totalUsage: { totalTokens: 100 } }).where(eq(sessionTurns.id, turnId));
  assert.equal((await refreshSessionStats(db, id))?.stats.own.usage?.totalTokens, 30);
  assert.equal((await refreshSessionStats(db, id, 2))?.stats.own.usage?.totalTokens, 110);
});

test("a snapshot carries the settled record even when stats fail", async () => {
  const { db, id } = await seed(10);
  const events: SessionSnapshotEvent[] = [];
  await publishSessionSnapshot(db, id, async (event) => { events.push(event); }, 1);
  const failing = Object.assign(Object.create(db), { transaction: () => Promise.reject(new Error("down")) }) as Database;
  await assert.rejects(publishSessionSnapshot(failing, id, async (event) => { events.push(event); }), /down/);
  assert.deepEqual(events.map((event) => [event.payload.session.activeTurn, event.payload.session.activeTurnSequence, event.payload.session.stats?.own.turns]), [[null, 1, 1], [null, 1, undefined]]);
});
