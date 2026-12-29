import assert from "node:assert/strict";
import { after, mock, test } from "node:test";
import * as schema from "@cohub/db";
import {
  createNotifier,
  deliverPush,
  readInboxSummary,
  registerPushTarget,
  renderNotice,
  turnNotifications,
  type NotificationDb,
  type NotificationEvent,
} from "@cohub/core/notifications";
import type { PushSender } from "@cohub/infra/notifications";
import { notificationPath, notificationTag, type NotificationEmailEntry, type NotificationPushJobData } from "@cohub/protocol";
import { drizzle } from "drizzle-orm/pglite";
import { Hono } from "hono";
import { createTestDatabase } from "../../../scripts/test/database.mjs";

process.env.LOG_LEVEL = "silent";

const client = await createTestDatabase();
after(() => client.close());
const db = drizzle(client, { schema }) as unknown as NotificationDb;

const events: NotificationEvent[] = [];
const pushes: NotificationPushJobData[] = [];
const outbox = new Map<string, NotificationEmailEntry[]>();
const notifier = createNotifier({
  db,
  publish: async (event) => events.push(event),
  push: async (jobs) => pushes.push(...jobs),
  email: async (entries) => {
    for (const { userId, entry } of entries) outbox.set(userId, [...(outbox.get(userId) ?? []), entry]);
  },
});

const query = <T>(sql: string, params: unknown[] = []) => client.query<T>(sql, params).then((result) => result.rows);

async function user(uuid: string) {
  await query(`INSERT INTO v2.user_profiles (user_uuid, logto_user_id, display_name, source) VALUES ($1, $1, $1, '{}')`, [uuid]);
}

async function space(owner: string, members: Record<string, string> = {}) {
  const [row] = await query<{ id: string }>(`INSERT INTO v2.spaces (user_uuid, name) VALUES ($1, gen_random_uuid()::text) RETURNING id`, [owner]);
  assert.ok(row);
  for (const [userId, role] of Object.entries({ [owner]: "host", ...members })) {
    await query(`INSERT INTO v2.space_members (space_id, user_id, role, created_by, updated_by) VALUES ($1, $2, $3, $4, $4)`, [row.id, userId, role, owner]);
  }
  const [session] = await query<{ id: string }>(`INSERT INTO v2.space_sessions (space_id, user_uuid, title) VALUES ($1, $2, 'Launch plan') RETURNING id`, [row.id, owner]);
  assert.ok(session);
  return { spaceId: row.id, sessionId: session.id };
}

let sequence = 0;
async function turn(sessionId: string, author: string, text: string, status = "completed") {
  sequence += 1;
  const [row] = await query<{ id: string }>(
    `INSERT INTO v2.session_turns (session_id, user_uuid, sequence, status, user_content, user_text)
     VALUES ($1, $2, $3, $4, $5, $6) RETURNING id`,
    [sessionId, author, sequence, status, JSON.stringify([{ type: "text", text }]), text],
  );
  assert.ok(row);
  return row.id;
}

await user("alice");
await user("bob");
await user("carol");
const { sessionId } = await space("alice", { bob: "builder" });

test("each kind reaches the channels its recipient keeps on", async () => {
  const [first] = await notifier.notify(await turnNotifications(db, { turnId: await turn(sessionId, "alice", "Draft it"), event: "settled" }));
  const [next] = await notifier.notify(await turnNotifications(db, { turnId: await turn(sessionId, "alice", "Shorten it"), event: "settled" }));
  assert.equal(first?.inboxItem, null);
  assert.deepEqual(events.map((event) => event.type), ["notification.sent", "notification.sent"]);
  assert.deepEqual(pushes.map((job) => job.revision), [null, null]);
  assert.equal(next && notificationTag(next.notice), first && notificationTag(first.notice));
  assert.equal((await readInboxSummary(db, "alice")).unread, 0);

  const mentioning = await turn(sessionId, "alice", "@[Bob](cohub://users/bob) and @[Carol](cohub://users/carol)", "queued");
  const [mention] = await notifier.notify(await turnNotifications(db, { turnId: mentioning, event: "written" }));
  assert.equal(mention?.recipientId, "bob");
  assert.equal(mention?.notice.id, mention?.inboxItem?.id);
  assert.equal(mention?.notice.actors[0]?.userUuid, "alice");
  assert.deepEqual(outbox.get("bob")?.map((entry) => entry.inbox), [true]);
  assert.equal((await readInboxSummary(db, "bob")).unread, 1);
});

test("push skips devices in front, read items and dead addresses", async () => {
  for (const name of ["phone", "laptop", "gone"]) {
    await registerPushTarget(db, "bob", { deviceId: `${name}-device`, transport: "webpush", token: `https://push.example/${name}`, keys: { p256dh: "k", auth: "a" } });
  }
  const sent: string[] = [];
  const sender: PushSender = async (target) => {
    sent.push(target.token);
    return target.token.endsWith("/gone") ? "gone" : "ok";
  };
  const deps = { db, senders: { webpush: sender }, visibleDevices: async () => new Set(["laptop-device"]) };
  const job = pushes.at(-1);
  assert.ok(job?.revision);

  assert.equal((await deliverPush(deps, job)).pushed, 1);
  assert.deepEqual(sent.sort(), ["https://push.example/gone", "https://push.example/phone"]);
  sent.length = 0;
  await deliverPush(deps, { ...job, revision: null });
  assert.deepEqual(sent, []);
  await notifier.markRead("bob", { ids: [job.notice.id] });
  await deliverPush({ ...deps, visibleDevices: async () => new Set() }, job);
  assert.deepEqual(sent, []);
});

test("a shared BYOK provider mentions its grantee and opens BYOK settings", async () => {
  const before = (await readInboxSummary(db, "carol")).unread;
  const pushed = pushes.length;
  const mailed = outbox.get("carol")?.length ?? 0;
  const [sent] = await notifier.notify([{
    recipientId: "carol",
    kind: "mention",
    groupKey: "byok.shared:provider-1",
    actorId: "alice",
    payload: { spaceTitle: null, sessionTitle: null, preview: null, byokProvider: "alice/codex" },
  }]);
  assert.equal(sent?.recipientId, "carol");
  assert.equal(sent?.notice.actors[0]?.userUuid, "alice");
  assert.ok(sent?.inboxItem);
  assert.equal((await readInboxSummary(db, "carol")).unread, before + 1);
  assert.equal(pushes.length, pushed + 1);
  assert.equal(outbox.get("carol")?.length, mailed + 1);
  assert.equal(notificationPath(sent.notice), "/settings/byok");
  assert.deepEqual(renderNotice(sent.notice, "en"), { title: "alice shared alice/codex with you", body: "", path: "/settings/byok" });
  assert.equal(renderNotice(sent.notice, "zh-CN").title, "alice 把 alice/codex 共享给了你");
});

test("PUT /me/locale initializes unset accounts with ifUnset, preserves explicit choices and provisions missing profiles", async () => {
  mock.module("../src/db/index.js", { namedExports: { db } });
  mock.module("../src/notifications.js", { namedExports: { notifier } });
  const realUserProfiles = await import("../src/user-profiles.js");
  mock.module("../src/user-profiles.js", {
    namedExports: {
      ...realUserProfiles,
      ensureCurrentUserProfile: async (u: { uuid: string; sub?: string }) => {
        if (u.sub) await user(u.uuid);
        return { userUuid: u.uuid, logtoUserId: u.sub ?? "", username: null, displayName: u.uuid, avatarUrl: null, syncedAt: new Date().toISOString() };
      },
    },
  });
  const { default: me } = await import("../src/routes/me-notifications.route.js");
  const { getRequestOAuthClientId } = await import("../src/lib/request-source.js");
  const app = new Hono();
  app.use(async (c, next) => {
    const kind = c.req.header("x-principal") ?? "user";
    const uuid = c.req.header("x-user") ?? "alice";
    const clientId = c.req.header("x-client");
    const sub = c.req.header("x-sub");
    if (kind === "user") c.set("principal" as never, { type: "user", user: { uuid, ...(clientId ? { clientId } : {}), ...(sub ? { sub } : {}) } } as never);
    else if (kind === "execution") c.set("principal" as never, { type: "execution", execution: { actorUserId: uuid, spaceId: "s" } } as never);
    await next();
  });
  app.get("/oauth-client", (c) => c.json({ oauthClientId: getRequestOAuthClientId(c) }));
  app.route("/me", me);

  const putLocale = (body: unknown, headers: Record<string, string> = {}) =>
    app.request("/me/locale", { method: "PUT", headers: { "Content-Type": "application/json", ...headers }, body: JSON.stringify(body) });
  const storedLocale = async (uuid: string) => (await query<{ locale: string | null }>(`SELECT locale FROM v2.user_profiles WHERE user_uuid = $1`, [uuid]))[0]?.locale ?? null;

  assert.equal((await (await app.request("/oauth-client", { headers: { "x-client": "studio-oauth-id" } })).json()).oauthClientId, "studio-oauth-id");
  assert.equal((await (await app.request("/oauth-client", { headers: { "x-principal": "execution", "x-client": "forged" } })).json()).oauthClientId, null);

  assert.equal(await storedLocale("alice"), null);
  assert.equal((await putLocale({ locale: "zh-CN", ifUnset: true })).status, 200);
  assert.equal(await storedLocale("alice"), "zh-CN");
  assert.equal((await putLocale({ locale: "en", ifUnset: true })).status, 200);
  assert.equal(await storedLocale("alice"), "zh-CN");
  assert.equal((await putLocale({ locale: "en" })).status, 200);
  assert.equal(await storedLocale("alice"), "en");
  assert.equal((await putLocale({ locale: "en", ifUnset: "yes" })).status, 400);

  assert.equal((await putLocale({ locale: "ja", ifUnset: true }, { "x-user": "newcomer", "x-sub": "logto-new" })).status, 200);
  assert.equal(await storedLocale("newcomer"), "ja");
  assert.equal((await putLocale({ locale: "ko" }, { "x-user": "explicit-newcomer", "x-sub": "logto-explicit" })).status, 200);
  assert.equal(await storedLocale("explicit-newcomer"), "ko");
  assert.equal((await putLocale({ locale: "ja" }, { "x-user": "ghost" })).status, 404);

  const deviceId = "device_locale_refresh_1";
  assert.equal(
    (await app.request("/me/push-targets", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ deviceId, transport: "fcm", token: "fcm-locale-refresh-token", locale: "en" }),
    })).status,
    200,
  );
  assert.equal(
    (await app.request(`/me/push-targets/${deviceId}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ locale: "zh-CN" }),
    })).status,
    200,
  );
  assert.equal(
    (await query<{ locale: string | null }>(`SELECT locale FROM v2.push_targets WHERE user_id = 'alice' AND device_id = $1`, [deviceId]))[0]?.locale,
    "zh-CN",
  );
  assert.equal((await app.request(`/me/push-targets/${deviceId}`, { method: "DELETE" })).status, 200);
  assert.equal(
    (await app.request(`/me/push-targets/${deviceId}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ locale: "en" }),
    })).status,
    200,
  );
  assert.equal(
    (await query<{ id: string }>(`SELECT id FROM v2.push_targets WHERE user_id = 'alice' AND device_id = $1`, [deviceId])).length,
    0,
  );
});
