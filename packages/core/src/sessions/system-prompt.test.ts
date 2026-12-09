import assert from "node:assert/strict";
import { after, test } from "node:test";
import { sessionMessages, sessionTurns, sessionTurnSegments, spaceSessions, spaces } from "@cohub/db";
import { asc, eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/pglite";
import type { PostgresJsDatabase } from "drizzle-orm/postgres-js";
import { createSessionServices } from "./service.js";
import { readSessionSystemPrompt, readSystemPromptTurn } from "./system-prompt.js";
import { createTestDatabase } from "../../../../scripts/test/database.mjs";

const client = await createTestDatabase();
after(() => client.close());
const db = drizzle(client) as unknown as PostgresJsDatabase<Record<string, unknown>>;

const USER = "user-1";
const published: string[] = [];
const services = createSessionServices({
  promptHooks: null,
  db,
  redis: {} as never,
  promptTemplateService: { expand: async () => null },
  agentTurnQueue: { enqueue: async () => {} },
  logger: { warn: () => {} },
  onSessionTurnCreated: ({ turn }) => { published.push(turn.executionKind ?? "agent"); },
});

test("a System prompt is its own Turn and system message, written only when it changes, and each chat Turn pins the one it runs under", async () => {
  const [space] = await db.insert(spaces).values({ userUuid: USER, name: "Chat" }).returning();
  assert.ok(space);
  const [session] = await db.insert(spaceSessions).values({ spaceId: space.id, userUuid: USER, meta: {} }).returning();
  assert.ok(session);
  const send = (text: string, systemPrompt?: { text: string; filename?: string }) => services.submitPrompt({
    spaceId: space.id, sessionId: session.id, userId: USER, clientMessageId: text, content: [{ type: "text", text }], source: "web", mode: "chat",
    ...(systemPrompt === undefined ? {} : { systemPrompt }),
  });

  const first = await send("hi", { text: "be terse", filename: "role.md" });
  assert.equal((await send("again", { text: "be terse", filename: "role.md" })).systemPromptTurnId, null);
  await send("plain");
  await send("terser", { text: "be terser" });

  const turns = await db.select().from(sessionTurns).where(eq(sessionTurns.sessionId, session.id)).orderBy(asc(sessionTurns.sequence));
  assert.deepEqual(turns.map((turn) => [turn.sequence, turn.executionKind, turn.status]), [
    [1, "system_prompt", "completed"], [2, "agent", "queued"], [3, "agent", "queued"], [4, "agent", "queued"],
    [5, "system_prompt", "completed"], [6, "agent", "queued"],
  ]);
  assert.equal(first.systemPromptTurnId, turns[0]?.id);
  assert.equal((turns[0]?.meta as { clientMessageId?: string } | undefined)?.clientMessageId, "hi:system_prompt");
  assert.deepEqual(published, ["system_prompt", "agent", "agent", "agent", "system_prompt", "agent"]);
  const messages = await db.select().from(sessionMessages).where(eq(sessionMessages.sessionId, session.id)).orderBy(asc(sessionMessages.sequence));
  assert.deepEqual(messages.map((message) => [message.turnId, message.role, message.content, (message.meta as { messageKind?: string }).messageKind]), [
    [turns[0]?.id, "system", [{ type: "text", text: "be terse" }], "system_prompt"],
    [turns[4]?.id, "system", [{ type: "text", text: "be terser" }], "system_prompt"],
  ]);

  const pinned = (index: number) => (turns[index]?.meta as { systemPromptTurnId?: string } | undefined)?.systemPromptTurnId;
  assert.deepEqual([1, 2, 3, 5].map(pinned), [turns[0]?.id, turns[0]?.id, turns[0]?.id, turns[4]?.id]);
  assert.deepEqual(await readSystemPromptTurn(db, turns[0]?.id ?? ""), { text: "be terse", filename: "role.md" });
  assert.equal(await readSystemPromptTurn(db, turns[1]?.id ?? ""), null);
  assert.deepEqual(await readSessionSystemPrompt(db, session.id), { text: "be terser", filename: null, turnId: turns[4]?.id });

  const [fork] = await db.insert(spaceSessions).values({ spaceId: space.id, userUuid: USER, meta: {} }).returning();
  assert.ok(fork);
  await db.insert(sessionTurnSegments).values([
    { sessionId: fork.id, ordinal: 0, sourceSessionId: session.id, fromSequence: 1, toSequence: 3 },
    { sessionId: fork.id, ordinal: 1, sourceSessionId: fork.id, fromSequence: 4, toSequence: null },
  ]);
  assert.deepEqual(await readSessionSystemPrompt(db, fork.id), { text: "be terse", filename: "role.md", turnId: turns[0]?.id });
});
