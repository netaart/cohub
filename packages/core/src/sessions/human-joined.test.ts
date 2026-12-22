import assert from "node:assert/strict";
import { after, test } from "node:test";
import { labelAssignments, labels, spaceSessions, spaces } from "@cohub/db";
import { readSessionInitiator, readSessionOriginInitiator } from "@cohub/protocol/model";
import { eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/pglite";
import type { PostgresJsDatabase } from "drizzle-orm/postgres-js";
import { syncSessionInitiatorLabel } from "../labels/session-attribution.js";
import { createSessionServices } from "./service.js";
import { createTestDatabase } from "../../../../scripts/test/database.mjs";

const client = await createTestDatabase();
after(() => client.close());
const db = drizzle(client) as unknown as PostgresJsDatabase<Record<string, unknown>>;

const USER = "user-1";
const joined: { sessionId: string; affectedLabelIds: string[] }[] = [];
const services = createSessionServices({
	promptHooks: null,
	db,
	redis: {} as never,
	promptTemplateService: { expand: async () => null },
	agentTurnQueue: { enqueue: async () => {} },
	logger: { warn: () => {} },
	onSessionHumanJoined: ({ sessionId, affectedLabelIds }) => {
		joined.push({ sessionId, affectedLabelIds });
	},
});

test("a human message moves an Agent session to the Human label once, and a late creation labeler keeps it there", async () => {
	const [space] = await db.insert(spaces).values({ userUuid: USER, name: "Joined" }).returning();
	assert.ok(space);
	const [session] = await db.insert(spaceSessions).values({ spaceId: space.id, userUuid: USER, meta: { requestSource: { turnId: crypto.randomUUID() } } }).returning();
	assert.ok(session);
	await syncSessionInitiatorLabel({ db, spaceId: space.id, sessionId: session.id });

	const note = (clientMessageId: string) => services.recordNote({ sessionId: session.id, userUuid: USER, clientMessageId, content: [{ type: "text", text: clientMessageId }] });
	await note("a");
	await note("b");
	await syncSessionInitiatorLabel({ db, spaceId: space.id, sessionId: session.id });

	const [row] = await db.select().from(spaceSessions).where(eq(spaceSessions.id, session.id));
	assert.ok(row);
	assert.equal(readSessionInitiator(row), "human");
	assert.equal(readSessionOriginInitiator(row), "agent");
	const assigned = await db.select({ systemKey: labels.systemKey }).from(labelAssignments)
		.innerJoin(labels, eq(labels.id, labelAssignments.labelId))
		.where(eq(labelAssignments.resourceRef, session.id));
	assert.deepEqual(assigned.map((label) => label.systemKey), ["session-initiator:human"]);
	assert.equal(joined.length, 1);
	assert.equal(joined[0]?.affectedLabelIds.length, 2);
});
