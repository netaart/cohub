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
const enqueueSandboxIdleCheck = mock.fn(async (_spaceId: string) => {});
const reconnectUserMachines = mock.fn(async (_userId: string) => {});
const closeUserMachines = mock.fn(async (_tx: unknown, _userId: string) => ({ owned: [], shared: [], audience: [], ended: [] }));
const announceClosedMachines = mock.fn(async (_closed: unknown) => {});
const cancelSubscriptionAutoRenew = mock.fn(async (_ref: { userId: string; subscriptionId: string }) => {});
const cancelSubscriptionCheckout = mock.fn(async (_ref: { userId: string; subscriptionId: string }) => {});
const billingOperations = {
  status: { configured: false },
  async listSubscriptions({ userId, page, createCustomer }: { userId: string; page: number; createCustomer: boolean }) {
    assert.equal(userId, "carol");
    assert.equal(createCustomer, false);
    return page === 1 ? {
      items: [
        { id: "pro", actions: { canCancelAutoRenew: cancelSubscriptionAutoRenew.mock.callCount() === 0 } },
        { id: "ending", cancelAtPeriodEnd: true, status: "active", actions: {} },
        { id: "store", status: "active", actions: {} },
        { id: "grace", status: "past_due", actions: {}, renewalRecovery: { state: "grace", endRecovery: { allowed: true } } },
      ],
      pagination: { nextPage: 2 },
    } : {
      items: [{ id: "pending", actions: { canCancelCheckout: true } }],
      pagination: { nextPage: null },
    };
  },
  cancelSubscriptionAutoRenew,
  cancelSubscriptionCheckout,
};

mock.module("@cohub/billing", { exports: { billingOperations } });
mock.module("../src/sandbox-idle-scheduler.js", { exports: { enqueueSandboxIdleCheck } });

mock.module("../src/db/index.js", { namedExports: { db: drizzle(client, { schema }) } });
mock.module("../src/logto-management.js", { namedExports: { isLogtoManagementConfigured: () => true, suspendLogtoUser, getLogtoUser: async () => ({}), updateLogtoUserProfile: async () => {} } });
mock.module("../src/tasks.js", { namedExports: { disableCronJob } });
mock.module("../src/channel-listeners.js", { namedExports: { syncListeners: async () => ({ failed: 0 }) } });
const deleteSpaceEnvCache = mock.fn(async (_spaceIds: string[]) => {});
mock.module("../src/space-sessions.js", { namedExports: { enqueueSessionAbort: async () => {}, deleteSpaceEnvCache } });
mock.module("../src/lib/app-browser-epoch.js", { namedExports: { revokeAppBrowserSessions: async () => {} } });
mock.module("../src/machines.js", { namedExports: { reconnectUserMachines, closeUserMachines, announceClosedMachines } });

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
  assert.deepEqual(reconnectUserMachines.mock.calls.map((call) => call.arguments[0]), ["alice", "alice"]);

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

test("deactivation previews and retries personal subscription cancellations and restores cloud idle checks", async () => {
  billingOperations.status.configured = true;
  await client.exec(`
    INSERT INTO v2.user_profiles (user_uuid, logto_user_id, display_name, source) VALUES ('carol', 'logto-carol', 'Carol', '{}');
    INSERT INTO v2.spaces (user_uuid, name, meta) VALUES
      ('carol', 'Cloud', '{"config":{"sandbox":{"autoDestroy":{"mode":"never"},"spec":"small"}}}'),
      ('carol', 'Local', '{"config":{"sandbox":{"provider":"local","autoDestroy":{"mode":"never"}}}}'),
      ('carol', 'Idle', '{"config":{"sandbox":{"autoDestroy":{"mode":"idle","ttlSeconds":900}}}}'),
      ('bob', 'Other', '{"config":{"sandbox":{"autoDestroy":{"mode":"never"}}}}');
  `);
  await client.exec(`INSERT INTO v2.space_env (space_id, name, sealed, size) SELECT id, 'API_KEY', 'v1.x', 20 FROM v2.spaces WHERE user_uuid = 'carol' AND name = 'Cloud'`);
  const input = { userUuid: "carol", reason: "user request", operator: "ops" };
  const preview = await deactivateAccount({ ...input, dryRun: true });
  assert.deepEqual(preview.subscriptions, { autoRenew: ["pro"], checkouts: ["pending"], manualReview: ["store", "grace"] });
  assert.equal(cancelSubscriptionAutoRenew.mock.callCount() + cancelSubscriptionCheckout.mock.callCount() + enqueueSandboxIdleCheck.mock.callCount(), 0);

  cancelSubscriptionCheckout.mock.mockImplementationOnce(async () => { throw new Error("Billing unavailable"); });
  await assert.rejects(deactivateAccount(input), /Billing unavailable/);
  const [row] = (await client.query<{ deactivation: schema.AccountDeactivationRecord }>(`SELECT deactivation FROM v2.user_profiles WHERE user_uuid = 'carol'`)).rows;
  assert.equal(row?.deactivation.completedAt, null);
  assert.deepEqual(row?.deactivation.changes.neverSandboxSpaceIds, preview.changes.neverSandboxSpaceIds);
  await deactivateAccount(input);
  assert.deepEqual(cancelSubscriptionAutoRenew.mock.calls.map((call) => call.arguments[0]), [{ userId: "carol", subscriptionId: "pro" }]);
  assert.equal(cancelSubscriptionCheckout.mock.callCount(), 2);
  assert.deepEqual(cancelSubscriptionCheckout.mock.calls.at(-1)?.arguments[0], { userId: "carol", subscriptionId: "pending" });
  assert.equal(suspendLogtoUser.mock.calls.filter((call) => call.arguments[0] === "logto-carol").length, 1);
  const rows = (await client.query<{ id: string; name: string; sandbox: unknown }>(`SELECT id, name, meta #> '{config,sandbox}' AS sandbox FROM v2.spaces WHERE meta IS NOT NULL`)).rows;
  const cloud = rows.find((space) => space.name === "Cloud");
  assert.deepEqual(enqueueSandboxIdleCheck.mock.calls.map((call) => call.arguments[0]), [cloud?.id]);
  assert.deepEqual(
    new Set(deleteSpaceEnvCache.mock.calls.at(-1)?.arguments[0]),
    new Set(rows.filter((space) => space.name !== "Other").map((space) => space.id)),
    "clears the env cache of every owned Space, including ones whose env is already gone",
  );
  assert.deepEqual(Object.fromEntries(rows.map(({ name, sandbox }) => [name, sandbox])), {
    Cloud: { spec: "small" }, Local: { provider: "local", autoDestroy: { mode: "never" } },
    Idle: { autoDestroy: { mode: "idle", ttlSeconds: 900 } }, Other: { autoDestroy: { mode: "never" } },
  });
});

test("deactivation erases env from owned Spaces only and records names, not values", async () => {
  billingOperations.status.configured = false;
  await client.query(`INSERT INTO v2.user_profiles (user_uuid, logto_user_id, display_name, source) VALUES ('dave', 'dave', 'Dave', '{}')`);
  const owned = (await client.query<{ id: string }>(
    `INSERT INTO v2.spaces (user_uuid, name, meta) VALUES ('dave', 'Ops', '{"extraEnv":[{"name":"KUBECONFIG_DATA","value":"apiVersion: v1"}],"config":{}}') RETURNING id`,
  )).rows[0]?.id;
  const shared = (await client.query<{ id: string }>(`INSERT INTO v2.spaces (user_uuid, name) VALUES ('bob', 'Team') RETURNING id`)).rows[0]?.id;
  await client.query(
    `INSERT INTO v2.space_env (space_id, name, sealed, size) VALUES ($1, 'KUBECONFIG_DATA', 'v1.x', 14), ($1, 'API_KEY', 'v1.y', 20), ($2, 'API_KEY', 'v1.z', 20)`,
    [owned, shared],
  );
  const env = async () => (await client.query<{ space_id: string; name: string }>(`SELECT space_id, name FROM v2.space_env ORDER BY name`)).rows;

  await deactivateAccount({ userUuid: "dave", reason: "user request", operator: "ops" });
  assert.deepEqual(await env(), [{ space_id: shared, name: "API_KEY" }]);
  const [space] = (await client.query<{ meta: Record<string, unknown> }>(`SELECT meta FROM v2.spaces WHERE id = $1`, [owned])).rows;
  assert.deepEqual(space?.meta, { config: {} });
  assert.deepEqual(deleteSpaceEnvCache.mock.calls.at(-1)?.arguments, [[owned]]);

  const [profile] = (await client.query<{ deactivation: schema.AccountDeactivationRecord }>(`SELECT deactivation FROM v2.user_profiles WHERE user_uuid = 'dave'`)).rows;
  assert.deepEqual(
    profile?.deactivation.changes.spaceEnv?.map((item) => item.name).sort(),
    ["API_KEY", "KUBECONFIG_DATA"],
  );
  assert.ok(!JSON.stringify(profile?.deactivation).includes("apiVersion"));
});
