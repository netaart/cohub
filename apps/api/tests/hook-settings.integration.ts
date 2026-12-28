import assert from "node:assert/strict";
import { after, mock, test } from "node:test";
import * as schema from "@cohub/db";
import { drizzle } from "drizzle-orm/pglite";
import { Hono, type Context } from "hono";
import { createTestDatabase } from "../../../scripts/test/database.mjs";

const client = await createTestDatabase();
after(() => client.close());
const db = drizzle(client, { schema });
const spaceId = crypto.randomUUID(), sessionId = crypto.randomUUID();
const path = `/${spaceId}/sessions/${sessionId}/hook-settings`;
const hook = ".cohub/hooks/choice.yml";
await db.insert(schema.spaceSessions).values({ id: sessionId, spaceId });
const [own, other, platform] = await db.insert(schema.sessionHookStates).values([
  { userId: "alice", scope: "space" as const, path: hook },
  { userId: "bob", scope: "space" as const, path: hook },
  { userId: "alice", scope: "platform" as const, path: "private" },
].map(row => ({ ...row, sessionId, version: 1, state: { choice: row.userId } }))).returning();
assert.ok(own && other && platform);
mock.module("@cohub/infra/agent-queue", { exports: { createAgentPromptHookRunner: () => () => assert.fail() } });
mock.module("../src/db/index.js", { exports: { db } });
let offline = false;
mock.module("../src/space-hooks.js", { exports: { loadSpaceHookDefinitionsForApi: async () => {
  if (offline) throw new Error("offline");
  return { definitions: [{ path: hook, stateVersion: 1 }] };
} } });
mock.module("../src/space-fs-backend.js", { exports: { readSpaceFile: () => assert.fail(), spaceFsJsonError: () => assert.fail() } });
mock.module("../src/space-sessions.js", { exports: { getSpaceSessionById: async () => ({ spaceId }) } });
mock.module("../src/permissions.js", { exports: { hasPermission: async (_: unknown, action: string) => action !== "file.view" || files } });
let files = true;
mock.module("../src/lib/middleware.js", { exports: {
  useAuth: () => ({ uuid: "alice" }), requireValidId: () => true,
  getPrincipal: (c: Context) => ({ type: c.req.header("principal") ?? "user" }), authzDenied: (c: Context) => c.json({}, 403),
} });
const { default: router } = await import("../src/routes/spaces/hook-settings.route.js");
const api = new Hono().route("/", router);

test("only the person can inspect or clear their choices, never another user's or a stale revision", async () => {
  const read = await api.request(path);
  assert.equal(read.status, 200);
  assert.deepEqual(await read.json(), { items: [
    { scope: "space", path: hook, revision: own.revision, settings: { state: { choice: "alice" }, preferences: {}, preferenceSources: {} } },
    { scope: "platform", path: null, revision: platform.revision, settings: null },
  ] });
  offline = true;
  const opaque = await api.request(path);
  assert.equal(opaque.status, 200);
  assert.match(await opaque.text(), new RegExp(own.revision));
  offline = false;
  files = false;
  assert.doesNotMatch(await (await api.request(path)).text(), /choice|private|alice|bob/);
  assert.equal((await api.request(path, { headers: { principal: "execution" } })).status, 403);
  const clear = (revision: string, principal = "user") => api.request(`${path}/${revision}`, { method: "DELETE", headers: { principal } });
  assert.equal((await clear(own.revision, "app_session")).status, 403);
  assert.equal((await clear(other.revision)).status, 409);
  assert.equal((await clear(own.revision)).status, 200);
  assert.equal((await clear(own.revision)).status, 409);
});
