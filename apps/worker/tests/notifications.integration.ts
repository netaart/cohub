import assert from "node:assert/strict";
import { after, mock, test } from "node:test";
import { drizzle } from "drizzle-orm/pglite";
import type { Job } from "bullmq";
import * as infra from "@cohub/infra/notifications";
import { NOTIFICATION_LOCALES, type NotificationPushJobData } from "@cohub/protocol";
import { createTestDatabase } from "../../../scripts/test/database.mjs";
import { getSystemJobHandler } from "../src/system/registry.js";

const client = await createTestDatabase();
after(() => client.close());
type Push = { name: string; data: NotificationPushJobData; opts: { delay: number } };
const jobs: Push[] = [];
const notices: string[] = [];
const sender = mock.fn(async () => "retry" as const);
mock.module("../src/config.js", { namedExports: { config: {} } });
mock.module("../src/db.js", { namedExports: { db: drizzle(client) } });
mock.module("../src/redis.js", { namedExports: {
  redisCommandClient: { publish: async (_: string, raw: string) => notices.push(raw), hgetall: async () => ({}) },
} });
mock.module("@cohub/infra/bullmq", { namedExports: {
  COHUB_SYSTEM_QUEUE: "test", defaultJobRetention: {},
  createBullmqQueue: () => ({
    addBulk: async (batch: Push[]) => jobs.push(...batch),
    add: async (name: string, data: Push["data"], opts: Push["opts"]) => jobs.push({ name, data, opts }),
  }),
} });
mock.module("@cohub/infra/notifications", { namedExports: {
  ...infra, createPushSenders: () => ({ neta: new Map([["netaart-f07b7", sender]]) }),
} });
await import("../src/system/jobs/notifications/index.js");

async function run(name: string, data: unknown) {
  const handler = getSystemJobHandler(name);
  assert.ok(handler);
  return handler({ data } as Job);
}

test("Worker schedules push once, preserves the deadline and checks preferences before retry", async () => {
  await client.exec(`
    INSERT INTO v2.user_profiles (user_uuid, logto_user_id, display_name, source) VALUES ('recipient','subject','name','{}');
    INSERT INTO v2.push_targets (user_id, device_id, transport, token, app, environment, firebase_project_id, expires_at)
    VALUES ('recipient','mobile-device','fcm','address','neta','production','netaart-f07b7',now() + interval '1 day');
  `);
  const translations = Object.fromEntries(NOTIFICATION_LOCALES.map(locale => [locale, { title: locale, body: "body" }]));
  const delivery = { defaults: { push: true, inbox: false, email: false }, push: { translations } };
  const item = { recipientId: "recipient", kind: "neta.test", groupKey: "event", payload: { ref: 42 }, delivery };
  for (let i = 0; i < 2; i++) await run("notifications.send", { items: [item], receiptKey: "test" });
  const [first] = jobs;
  assert.ok(first);
  assert.equal(jobs.length, 1);
  assert.equal(first.name, "notifications.push");
  assert.equal(first.opts.delay, 5000);
  assert.equal(first.data.notificationId, first.data.notice.id);
  assert.equal(notices.length, 1);
  assert.equal(JSON.parse(notices[0] ?? "").payload.notificationId, first.data.notificationId);
  assert.doesNotMatch(notices.join(""), /translations/);
  await run(first.name, first.data);
  const retry = jobs[1];
  assert.ok(retry);
  assert.equal(sender.mock.callCount(), 1);
  assert.equal(retry.opts.delay, 30000);
  assert.equal(retry.data.deadline, first.data.deadline);
  assert.equal(retry.data.notificationId, first.data.notificationId);
  assert.deepEqual(retry.data.delivery, delivery);
  assert.deepEqual(Object.values(retry.data.targetVersions ?? {}), [1]);
  await client.exec(`INSERT INTO v2.notification_preferences (user_id,scope_type,kind,channels)
    VALUES ('recipient','global','neta.test','{"push":false}')`);
  await run(retry.name, retry.data);
  assert.equal(sender.mock.callCount(), 1);
  assert.equal(jobs.length, 2);
  assert.ok(getSystemJobHandler("notifications.turn"));
  assert.deepEqual(await run("notifications.email", { userId: "recipient" }), { sent: 0 });
});
