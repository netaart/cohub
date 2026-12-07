import assert from "node:assert/strict";
import { after, mock, test } from "node:test";
import * as schema from "@cohub/db";
import { drizzle } from "drizzle-orm/pglite";
import { createTestDatabase } from "../../../scripts/test/database.mjs";

process.env.LOG_LEVEL = "silent";

const client = await createTestDatabase();
after(() => client.close());

mock.module("../src/db/index.js", { namedExports: { db: drizzle(client, { schema }) } });

const { createSpaceInvitation, findSpaceInvitation, redeemSpaceInvitation } = await import("../src/space-invitations.js");

test("concurrent accepts never exceed the usage limit", async () => {
  const { rows } = await client.query<{ id: string }>(`INSERT INTO v2.spaces (user_uuid, name) VALUES ('host', 'Space') RETURNING id`);
  const spaceId = rows[0]?.id;
  assert.ok(spaceId);
  const { token } = await createSpaceInvitation({ spaceId, role: "builder", createdBy: "host", maxUses: 3, expiresAt: null });
  const invitation = await findSpaceInvitation(token);
  assert.ok(invitation);

  const results = await Promise.all(Array.from({ length: 8 }, (_, index) => redeemSpaceInvitation(invitation, `user-${index}`)));
  assert.equal(results.filter((result) => result.status === "joined").length, 3);
  assert.equal((await findSpaceInvitation(token))?.useCount, 3);
  assert.equal((await redeemSpaceInvitation(invitation, "user-0")).status, "member");
});
