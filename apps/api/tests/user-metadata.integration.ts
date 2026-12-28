import assert from "node:assert/strict";
import { after, mock, test } from "node:test";
import * as schema from "@cohub/db";
import { drizzle } from "drizzle-orm/pglite";
import { Hono } from "hono";
import { createTestDatabase } from "../../../scripts/test/database.mjs";

const client = await createTestDatabase();
after(() => client.close());
const db = drizzle(client, { schema });
mock.module("../src/db/index.js", { namedExports: { db } });
const { default: metadata } = await import("../src/routes/user-metadata.route.js");
const { default: users } = await import("../src/routes/users.route.js");
const app = new Hono();
app.use(async (c, next) => {
  const uuid = c.req.header("user");
  if (uuid) c.set("principal", { type: "user", user: { uuid } });
  await next();
});
app.route("/me/metadata", metadata);
app.route("/users", users);
await db.insert(schema.userProfiles).values(["alice", "bob"].map((username) => ({
  userUuid: username, username, logtoUserId: username, displayName: username, source: {},
})));
const path = "/me/metadata/neta-studio";
const patch = (body: unknown) => app.request(path, {
  method: "PATCH", headers: { user: "alice", "Content-Type": "application/json" }, body: JSON.stringify(body),
});

test("profile covers are opt-in and private settings never reach visitors", async () => {
  assert.equal((await app.request(path)).status, 401);
  const coverUrl = "https://cdn.example.com/cover.webp";
  assert.equal((await patch({ public: { coverUrl }, private: { autoPlay: false } })).status, 200);
  await Promise.all([patch({ public: { bio: "Alice" } }), patch({ public: { position: 40 } })]);
  const profile = async (query = "") => (await (await app.request(`/users/by-username/alice${query}`)).json()).profile;
  const plain = await profile();
  assert.equal(plain.publicMetadata, undefined);
  assert.deepEqual(await profile("?metadata=neta-studio"), {
    ...plain, publicMetadata: { "neta-studio": { coverUrl, bio: "Alice", position: 40 } },
  });
  assert.deepEqual((await profile("?metadata=other")).publicMetadata, { other: {} });
  assert.deepEqual(await (await app.request(path, { headers: { user: "bob" } })).json(), { public: {}, private: {} });
  await patch({ public: { coverUrl: null } });
  const own = await app.request(path, { headers: { user: "alice" } });
  assert.match(own.headers.get("cache-control") ?? "", /no-store/);
  assert.deepEqual(await own.json(), { public: { bio: "Alice", position: 40 }, private: { autoPlay: false } });
});
