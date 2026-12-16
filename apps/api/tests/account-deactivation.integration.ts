import assert from "node:assert/strict";
import { after, mock, test } from "node:test";
import * as schema from "@cohub/db";
import { drizzle } from "drizzle-orm/pglite";
import { createTestDatabase } from "../../../scripts/test/database.mjs";

process.env.LOG_LEVEL = "silent";

const client = await createTestDatabase();
after(() => client.close());

const suspendLogtoUser = mock.fn(async (_logtoUserId: string) => {});
const disableCronJob = mock.fn(async (_cronJobId: string) => {});

mock.module("../src/db/index.js", { namedExports: { db: drizzle(client, { schema }) } });
mock.module("../src/logto-management.js", { namedExports: { suspendLogtoUser, getLogtoUser: async () => ({}), updateLogtoUserProfile: async () => {} } });
mock.module("../src/tasks.js", { namedExports: { disableCronJob } });
mock.module("../src/channel-listeners.js", { namedExports: { syncListeners: async () => ({ failed: 0 }) } });
mock.module("../src/space-sessions.js", { namedExports: { enqueueSessionAbort: async () => {} } });
mock.module("../src/lib/app-browser-epoch.js", { namedExports: { revokeAppBrowserSessions: async () => {} } });

const { deactivateAccount, isAccountDeactivated } = await import("../src/account-deactivation.js");

test("deactivation privatizes owned Spaces, stops cron jobs, archives the profile, and suspends Logto once", async () => {
  await client.query(`INSERT INTO v2.user_profiles (user_uuid, logto_user_id, username, display_name, email, source) VALUES ('alice', 'logto-alice', 'alice', 'Alice', 'a@example.com', '{}')`);
  const owned = (await client.query<{ id: string }>(`INSERT INTO v2.spaces (user_uuid, name) VALUES ('alice', 'Owned') RETURNING id`)).rows[0]?.id;
  const shared = (await client.query<{ id: string }>(`INSERT INTO v2.spaces (user_uuid, name) VALUES ('bob', 'Shared') RETURNING id`)).rows[0]?.id;
  await client.query(
    `INSERT INTO v2.access_policies (resource_type, resource_id, signed_in_user_role, anonymous_user_role, created_by, updated_by)
     VALUES ('space', $1, 'guest', 'guest', 'alice', 'alice'), ('space', $2, 'guest', 'guest', 'bob', 'bob')`,
    [owned, shared],
  );
  const cronJobId = (await client.query<{ id: string }>(
    `INSERT INTO v2.cron_jobs (user_uuid, title, task_type, payload, cron_expression, bull_job_key) VALUES ('alice', 'Daily', 'prompt', '{}', '0 9 * * *', 'k') RETURNING id`,
  )).rows[0]?.id;

  await deactivateAccount({ userUuid: "alice", reason: "user request", operator: "ops" });
  const again = await deactivateAccount({ userUuid: "alice", reason: "user request", operator: "ops" });

  const policies = await client.query<{ resource_id: string; anonymous_user_role: string | null }>(`SELECT resource_id, anonymous_user_role FROM v2.access_policies`);
  assert.equal(policies.rows.find((row) => row.resource_id === owned)?.anonymous_user_role, null);
  assert.equal(policies.rows.find((row) => row.resource_id === shared)?.anonymous_user_role, "guest");
  assert.deepEqual(disableCronJob.mock.calls.map((call) => call.arguments[0]), [cronJobId, cronJobId]);

  const [profile] = (await client.query<{ username: string | null; email: string | null; deactivation: schema.AccountDeactivationRecord }>(
    `SELECT username, email, deactivation FROM v2.user_profiles WHERE user_uuid = 'alice'`,
  )).rows;
  assert.deepEqual([profile?.username, profile?.email], [null, null]);
  assert.equal(profile?.deactivation.profile.email, "a@example.com");
  assert.ok(profile?.deactivation.completedAt);

  assert.equal(again.resumed, true);
  assert.deepEqual(suspendLogtoUser.mock.calls.map((call) => call.arguments[0]), ["logto-alice"]);
  assert.equal(await isAccountDeactivated("alice"), true);
});
