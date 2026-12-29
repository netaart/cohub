import assert from "node:assert/strict";
import { after, test } from "node:test";
import { sessionTurns, spaceMembers, spaceSessions, spaces } from "@cohub/db";
import { readSessionTurnOrigin, readTurnOAuthClientId } from "@cohub/protocol/model";
import { asc, eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/pglite";
import type { PostgresJsDatabase } from "drizzle-orm/postgres-js";
import { createDrizzlePermissionStore } from "../permissions/index.js";
import { deliverTurnReplies } from "./reply.js";
import { createSessionServices } from "./service.js";
import { createTestDatabase } from "../../../../scripts/test/database.mjs";

const client = await createTestDatabase();
after(() => client.close());
const db = drizzle(client) as unknown as PostgresJsDatabase<Record<string, unknown>>;

const USER = "user-1";
const services = createSessionServices({
  promptHooks: null,
	db,
	redis: {} as never,
	promptTemplateService: { expand: async () => null },
	agentTurnQueue: { enqueue: async () => {} },
	logger: { warn: () => {} },
});
const deps = { db, services, permissions: createDrizzlePermissionStore(db) };

async function chat(name: string) {
	const [space] = await db.insert(spaces).values({ userUuid: crypto.randomUUID(), name }).returning();
	assert.ok(space);
	await db.insert(spaceMembers).values({ spaceId: space.id, userId: USER, role: "builder", createdBy: "owner", updatedBy: "owner" });
	const [session] = await db.insert(spaceSessions).values({ spaceId: space.id, userUuid: USER, meta: {} }).returning();
	assert.ok(session);
	return { spaceId: space.id, sessionId: session.id };
}

const turnsOf = (sessionId: string) => db.select().from(sessionTurns).where(eq(sessionTurns.sessionId, sessionId)).orderBy(asc(sessionTurns.sequence));

test("a reply wakes the calling Chat's Agent once, back at the caller's depth", async () => {
	const caller = await chat("Home");
	const worker = await chat("Design");
	const { turnId: callerTurnId } = await services.submitPrompt({
		...caller,
		userId: USER,
		clientMessageId: crypto.randomUUID(),
		content: [{ type: "text", text: "plan" }],
		source: "web",
		oauthClientId: "slh760tjdf0aactm96700",
	});
	const { turnId } = await services.submitPrompt({
		...worker,
		userId: USER,
		clientMessageId: crypto.randomUUID(),
		content: [{ type: "text", text: "tidy the header" }],
		source: "cli",
		origin: { kind: "prompt", ...caller, turnId: callerTurnId, oauthClientId: "slh760tjdf0aactm96700", depth: 1 },
		reply: { mode: "prompt" },
	});
	await db.update(sessionTurns).set({ status: "completed", assistantContent: [{ type: "text", text: "Done." }] }).where(eq(sessionTurns.id, turnId));

	await deliverTurnReplies(deps, turnId);
	await deliverTurnReplies(deps, turnId);
	const [, reply, extra] = await turnsOf(caller.sessionId);
	assert.equal(extra, undefined);
	assert.deepEqual([reply?.executionKind, readSessionTurnOrigin(reply?.meta)?.depth], ["agent", 0]);
	assert.equal(readTurnOAuthClientId(reply?.meta), "slh760tjdf0aactm96700");
	assert.equal((reply?.meta as Record<string, unknown> | null)?.oauthClientId, undefined);
	assert.equal((reply?.meta as Record<string, unknown> | null)?.requestSource, undefined);
	assert.deepEqual(reply?.userContent.at(-1), { type: "text", text: "Done." });
});
