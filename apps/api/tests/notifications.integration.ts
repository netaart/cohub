import assert from "node:assert/strict";
import { generateKeyPairSync } from "node:crypto";
import { Hono } from "hono";
import { createAskService } from "@cohub/core/asks";
import { createDrizzlePermissionStore, hasPermission } from "@cohub/core/permissions";
import { notificationIngress } from "../src/routes/internal/notifications.route.js";
import { after, mock, test } from "node:test";
import * as schema from "@cohub/db";
import {
  createNotifier, BindingConflict, listInboxItems, notificationChannels, readNotificationPreferences,
  resolveNotificationLocale, sendNotificationDigest, signUnsubscribeToken, unregisterPushTarget, updateNotificationPreferences,
  deliverPush,
  readInboxSummary,
  registerPushTarget,
  renderNotice,
  turnNotifications,
  type NotificationDb,
  type NotificationEvent,
} from "@cohub/core/notifications";
import { createPushSenders, netaFcmMessage, readPushConfig, type PushSender } from "@cohub/infra/notifications";
import { NOTIFICATION_LOCALES, type LocalizedNoticeContent, type NotificationSendItem, type PushTargetInput, notificationPath, notificationTag, type NotificationEmailEntry, type NotificationPushJobData } from "@cohub/protocol";
import { drizzle } from "drizzle-orm/pglite";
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

const translations = (prefix: string) => Object.fromEntries(NOTIFICATION_LOCALES.map(locale =>
  [locale, { title: prefix + locale, body: `Body ${locale}` }])) as LocalizedNoticeContent;
const item = {
  recipientId: "dana", kind: "neta.future_category.with_a_long_name_1234567890", groupKey: "event:1",
  payload: { template: "future", ref: "one" },
  delivery: {
    defaults: { inbox: true, email: true, push: true },
    push: { link: "neta://open/home", translations: translations("Push ") },
    email: { url: "https://neta.art/home", translations: translations("Email ") },
  },
} as const satisfies NotificationSendItem;

const project = "netaart-f07b7";
const staging = "neta-studio-staging";
const device = {
  app: "neta", environment: "production", firebaseProjectId: project,
  transport: "fcm", token: "first", deviceId: "mobile-device", locale: "ja-JP",
} as const satisfies PushTargetInput;
const background = async () => new Set<string>();
const deliveryDeps = (send: PushSender) => ({ db, visibleDevices: background, senders: { neta: new Map([[project, send]]) } });

test("trusted ingress validates the namespace, links, translations and a durable batch key", async () => {
  await user("dana");
  const ids = new Set<string>();
  const ingress = notificationIngress("secret", ["https://neta.art"], async (name, data, opts) => {
    assert.equal(name, "notifications.send");
    ids.add(opts.jobId);
    await notifier.notify(data.items, data.receiptKey);
  });
  const send = (value: unknown, secret = "secret", idempotencyKey = "billing-1") => ingress.request("/send", {
    method: "POST", headers: { "x-notification-secret": secret, "content-type": "application/json" },
    body: JSON.stringify({ idempotencyKey, items: [value] }),
  });
  assert.equal((await send(item, "wrong")).status, 401);
  const withLink = (link: string) => ({ ...item, delivery: { ...item.delivery, push: { ...item.delivery.push, link } } });
  for (const bad of [
    { kind: "mention" }, { kind: "neta." }, { kind: `neta.${"x".repeat(60)}` }, { recipientId: "" },
    { payload: [] }, { payload: { text: "x".repeat(8200) } }, { payload: { delivery: {} } },
    { groupKey: "bad tag" }, { groupKey: "turn:1" }, { groupKey: "x".repeat(65) },
    { delivery: { ...item.delivery, push: { translations: { en: item.delivery.push.translations.en } } } },
    { delivery: { ...item.delivery, email: { url: "neta://open/home" } } },
    ...["https://foreign.invalid/x", "https://x@neta.art/home", "neta://open:80/home", "neta://open//x",
      "neta://open/x/../api", "neta://open/%63allback/sub", "neta://open/%252f", "neta://open/x?%54oken=1",
      "neta://open/x%2Fy", "neta://open/%zz", "neta://open/cli"].map(withLink),
  ]) assert.equal((await send({ ...item, ...bad })).status, 400);
  assert.equal(ids.size, 0);
  const start = events.length;
  assert.equal((await send(item)).status, 202);
  assert.equal((await send(item)).status, 202);
  assert.equal(ids.size, 1);
  const first = pushes.at(-1);
  assert.ok(first);
  assert.equal(first.revision, 1);
  assert.equal(first.notificationId, `${first.notice.id}:1`);
  assert.equal((await send(item, "secret", "billing-2")).status, 202);
  const next = pushes.at(-1);
  assert.ok(next);
  assert.equal(next.notificationId, `${first.notice.id}:2`);
  assert.deepEqual(next.delivery, item.delivery);
  const sent = events.at(-1);
  assert.ok(sent?.type === "notification.sent");
  assert.equal(sent.payload.notificationId, next.notificationId);
  assert.deepEqual(sent.payload.notice.payload, item.payload);
  assert.ok(events.slice(start).every(e => e.payload.app === "neta" && !JSON.stringify(e).includes("translations")));
  assert.equal((await listInboxItems(db, "dana", { limit: 10 })).items.length, 0);
  const page = await listInboxItems(db, "dana", { app: "neta", limit: 10 });
  assert.deepEqual(page.items[0]?.payload, item.payload);
  assert.equal(page.items[0]?.revision, 2);
  assert.equal((await notifier.markRead("dana", { all: true })).changed, 0);
  assert.equal((await readInboxSummary(db, "dana", "neta")).unread, 1);
  await registerPushTarget(db, "dana", { ...device, token: "dana" });
  await registerPushTarget(db, "dana", { deviceId: "desktop-one", transport: "fcm", token: "desktop" });
  const messages: Parameters<PushSender>[1][] = [];
  const deps = { ...deliveryDeps(async (_, message) => { messages.push(message); return "ok"; }) };
  assert.equal((await deliverPush(deps, first)).pushed, 0);
  assert.equal((await deliverPush(deps, next)).pushed, 1);
  assert.equal(messages[0]?.title, "Push ja");
  assert.equal(messages[0]?.id, next.notificationId);
  assert.equal(messages[0]?.path, item.delivery.push.link);
  await query("UPDATE v2.user_profiles SET locale='de-DE', email='dana@example.com' WHERE user_uuid='dana'");
  const entries = outbox.get("dana") ?? [];
  assert.deepEqual(entries.at(-1)?.delivery, item.delivery);
  let text = "";
  const digest = () => sendNotificationDigest({
    db, webOrigin: "https://cohub.live", signingKey: "test",
    email: { provider: "log", async send(message) { text = message.text; } },
    outbox: { take: async () => ({ entries, more: false }), restore: async () => {} },
  }, "dana");
  assert.equal((await digest()).sent, 1);
  assert.match(text, /Email de/);
  assert.match(text, /https:\/\/neta.art\/home/);
  assert.equal((await notifier.markRead("dana", { app: "neta", ids: [first.notice.id] })).changed, 1);
  assert.equal((await digest()).sent, 0);
  assert.equal((await deliverPush(deps, next)).pushed, 0);
});

test("scope rules merge by channel and session mute wins before creation and on delayed delivery", async () => {
  await user("erin");
  const context = await space("erin");
  const { sessionId, spaceId } = context;
  const scoped = { ...item, ...context, recipientId: "erin" };
  const rule = (push: boolean) => ({ [item.kind]: { push } });
  await updateNotificationPreferences(db, "erin", { overrides: rule(false) });
  await updateNotificationPreferences(db, "erin", { scopeType: "space", scopeId: spaceId, overrides: { [item.kind]: { push: true, inbox: false } } });
  assert.deepEqual((await notificationChannels(db, [scoped]))[0], { email: true, push: true, inbox: false });
  const scope = { scopeType: "session", scopeId: sessionId } as const;
  await updateNotificationPreferences(db, "erin", { ...scope, overrides: rule(false) });
  assert.deepEqual((await readNotificationPreferences(db, "erin", scope)).overrides?.[item.kind], { push: false, inbox: false });
  const turnJob = { event: "settled" as const, turnId: await turn(sessionId, "erin", "private prompt") };
  await updateNotificationPreferences(db, "erin", { ...scope, kinds: { "turn.finished": { push: false } } });
  assert.deepEqual(await turnNotifications(db, turnJob), []);
  await updateNotificationPreferences(db, "erin", { ...scope, kinds: { "turn.finished": { push: true } } });
  const [sent] = await notifier.notify(await turnNotifications(db, turnJob));
  const job = pushes.at(-1);
  assert.ok(job && sent);
  assert.equal(sent.notificationId, sent.notice.id);
  await registerPushTarget(db, "erin", { ...device, token: "erin" });
  const deps = deliveryDeps(async (_, msg) => {
    assert.equal(msg.path, `neta://open/spaces/${spaceId}/sessions/${sessionId}`);
    assert.equal(msg.tag, `turn:${sessionId}`);
    assert.doesNotMatch(JSON.stringify(msg), /private prompt|Launch plan/);
    return "ok";
  });
  assert.equal((await deliverPush(deps, job)).pushed, 1);
  assert.equal((await deliverPush({ ...deps, visibleDevices: async () => new Set(["other"]) }, job)).pushed, 0);
  await query("UPDATE v2.space_sessions SET meta = '{\"notificationsMuted\":true}' WHERE id=$1", [sessionId]);
  assert.deepEqual(await turnNotifications(db, turnJob), []);
  assert.deepEqual(await notifier.notify([scoped]), []);
  assert.equal((await deliverPush(deps, job)).pushed, 0);
  assert.equal((await sendNotificationDigest({
    db, webOrigin: "https://cohub.live", signingKey: "test",
    email: { provider: "log", async send() { assert.fail(); } },
    outbox: { take: async () => ({ entries: [{ id: "1", inbox: false, notice: { ...job.notice, ...scoped }, delivery: item.delivery }], more: false }), restore: async () => {} },
  }, "erin")).sent, 0);
});

test("Ask creation suppresses muted sessions before queueing", async () => {
  const muted = await space("alice");
  const normal = await space("alice");
  const calls: string[] = [];
  const done = Promise.withResolvers<void>();
  const asks = createAskService({
    db, permissions: createDrizzlePermissionStore(db),
    services: () => { throw new Error("Unexpected prompt"); },
    wakeSession: async () => {}, enqueueContinue: async () => {},
    notify: async items => {
      calls.push(...items.map(i => i.groupKey));
      if (items.some(i => i.sessionId === normal.sessionId)) done.resolve();
    },
    logger: { warn: () => done.reject(new Error("Ask notification failed")) },
  });
  await query("UPDATE v2.space_sessions SET meta = '{\"notificationsMuted\":true}' WHERE id=$1", [muted.sessionId]);
  const ask = (ctx: typeof muted) => asks.create({
    ...ctx, userId: "alice", turnId: null, toolCallId: null, requestSource: null, initiator: "agent",
    questions: { q: { type: "noul", instructions: "Continue?" } },
  });
  await ask(muted);
  const visible = await ask(normal);
  await done.promise;
  assert.deepEqual(calls, [`ask:${visible.id}`]);
});

test("shared notices reach both apps while gifts and account shares stay in Cohub", async () => {
  await user("ivy");
  const ctx = await space("ivy");
  const recipientId = "ivy";
  await registerPushTarget(db, recipientId, { ...device, token: "ivy-mobile" });
  await registerPushTarget(db, recipientId, { deviceId: "ivy-desktop", transport: "fcm", token: "ivy-desktop" });
  const pushesTo: string[] = [];
  const send: PushSender = async target => { pushesTo.push(target.token); return "ok"; };
  const deps = deliveryDeps(send);
  const both = { ...deps, senders: { ...deps.senders, fcm: send } };
  const payload = { spaceTitle: null, sessionTitle: null, preview: "private" };
  const start = pushes.length;
  await notifier.notify([
    { ...ctx, recipientId, kind: "mention", groupKey: "mention:one", payload },
    { ...ctx, recipientId, kind: "mention", groupKey: "byok.shared:one", payload: { ...payload, byokProvider: "provider" } },
    { recipientId, kind: "gift", groupKey: "gift:one", payload: { event: "received", amountUsd: 1, message: "private" } },
    { ...item, recipientId },
  ]);
  const batch = pushes.slice(start);
  assert.equal(batch.length, 4);
  for (const job of batch) await deliverPush(both, job);
  assert.deepEqual(pushesTo.sort(), ["ivy-desktop", "ivy-desktop", "ivy-desktop", "ivy-mobile", "ivy-mobile"]);
  assert.equal((await readInboxSummary(db, recipientId)).unread, 3);
  assert.equal((await readInboxSummary(db, recipientId, "neta")).unread, 2);
  assert.equal((await notifier.markRead(recipientId, { sessionId: ctx.sessionId, app: "neta" })).changed, 1);
  assert.equal((await readInboxSummary(db, recipientId)).unread, 2);
  assert.equal((await readInboxSummary(db, recipientId, "neta")).unread, 1);
  const mirrored = events.at(-1);
  assert.ok(mirrored?.type === "inbox.changed" && mirrored.payload.app === "cohub");
  assert.deepEqual(mirrored.payload.summary, { unread: 2 });
  assert.ok(mirrored.payload.read && "ids" in mirrored.payload.read);
  assert.deepEqual(mirrored.payload.read.ids, [batch[0]?.notice.id]);
});

test("rotation, renewal, takeover and conditional removal fence stale updates and retries", async () => {
  await user("frank");
  await user("grace");
  const bind = (token: string, expectedBindingVersion?: number) =>
    registerPushTarget(db, "frank", { ...device, token, expectedBindingVersion });
  const first = await bind("old");
  assert.equal(first.bindingVersion, 1);
  assert.ok(first.expiresAt && Date.parse(first.expiresAt) > Date.now() + 29 * 86_400_000);
  const second = await bind("new", 1);
  assert.equal(second.bindingVersion, 2);
  await assert.rejects(bind("old", 1), BindingConflict);
  await assert.rejects(bind("old"), BindingConflict);
  const active = () => query("SELECT user_id, binding_version::int, failure_count FROM v2.push_targets WHERE token in ('new','old') AND disabled_at IS NULL");
  await unregisterPushTarget(db, "frank", device.deviceId, { ...device, bindingVersion: 1 });
  assert.deepEqual(await active(), [{ user_id: "frank", binding_version: 2, failure_count: 0 }]);
  await notifier.notify([{ ...item, recipientId: "frank" }]);
  const job = pushes.at(-1);
  assert.ok(job);
  const retry = await deliverPush(deliveryDeps(async () => "retry"), job);
  assert.equal(retry.retryTargetIds.length, 1);
  const renewed = await bind("new", 2);
  assert.equal(renewed.bindingVersion, 3);
  const ok = deliveryDeps(async () => "ok");
  assert.equal((await deliverPush(ok, { ...job, targetIds: retry.retryTargetIds, targetVersions: retry.targetVersions })).pushed, 0);
  assert.equal((await deliverPush({ ...ok, senders: { fcm: async () => "ok", neta: new Map([[staging, async () => "ok"]]) } }, job)).pushed, 0);
  await query("UPDATE v2.push_targets SET expires_at=now() WHERE token='new'");
  assert.equal((await deliverPush(ok, job)).pushed, 0);
  await bind("new", 3);
  const swapped = deliveryDeps(async () => {
    await registerPushTarget(db, "grace", { ...device, token: "new" });
    return "gone";
  });
  await deliverPush(swapped, job);
  await unregisterPushTarget(db, "frank", device.deviceId, { ...device, bindingVersion: 4 });
  await assert.rejects(bind("new", 4), BindingConflict);
  assert.deepEqual(await active(), [{ user_id: "grace", binding_version: 5, failure_count: 0 }]);
  await unregisterPushTarget(db, "grace", device.deviceId, { ...device, bindingVersion: 5 });
  assert.deepEqual(await active(), []);
  assert.equal((await bind("new")).bindingVersion, 6);
  await registerPushTarget(db, "grace", { ...device, token: "new" });
  assert.equal((await bind("fresh")).bindingVersion, 7);
  await unregisterPushTarget(db, "frank", device.deviceId, { ...device, bindingVersion: 6 });
  assert.equal((await deliverPush(ok, job)).pushed, 1);
  await query("UPDATE v2.user_profiles SET deactivated_at=now() WHERE user_uuid='frank'");
  assert.equal((await deliverPush(ok, job)).pushed, 0);
});

test("FCM selects one project, keeps Cohub data-only and sets a single Neta expiry", async t => {
  const { privateKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
  const account = (id: string) => ({ project_id: id, client_email: "test@example.com", private_key: privateKey.export({ type: "pkcs8", format: "pem" }) });
  const senders = createPushSenders(readPushConfig({
    NETA_FCM_SERVICE_ACCOUNTS: Buffer.from(JSON.stringify([account(project), account(staging)])).toString("base64"),
    FCM_SERVICE_ACCOUNT: JSON.stringify(account("cohub-test")),
  }));
  const requests: { url: string; message: unknown }[] = [];
  t.mock.method(globalThis, "fetch", async (url: string, init: RequestInit) => {
    if (url.includes("oauth2")) return Response.json({ access_token: "test", expires_in: 3600 });
    requests.push({ url, message: JSON.parse(String(init.body)).message });
    return Response.json({});
  });
  const now = Date.now();
  const deadline = new Date(now + 60_000).toISOString();
  const msg = { id: "notice:7", subject: "private", type: item.kind, title: "Hello", body: "Text", path: item.delivery.push.link, tag: "event:1", unread: 9, deadline };
  const expected = {
    token: device.token, notification: { title: "Hello", body: "Text" },
    data: { schema_version: "1", notification_id: "notice:7", type: item.kind, tag: "event:1", link: msg.path },
    android: { priority: "HIGH", ttl: "60s", notification: { channel_id: "neta_general", tag: "event:1" } },
    apns: { headers: { "apns-push-type": "alert", "apns-priority": "10", "apns-expiration": String(Math.floor(Date.parse(deadline) / 1000)), "apns-collapse-id": "event:1" },
      payload: { aps: { sound: "default" } } },
  };
  assert.deepEqual(netaFcmMessage(device.token, msg, now), expected);
  const untagged = netaFcmMessage(device.token, { ...msg, tag: undefined, path: "" }, now);
  assert.equal(untagged?.android.notification.tag, msg.id);
  assert.equal(untagged?.apns.headers["apns-collapse-id"], msg.id);
  assert.deepEqual(untagged?.data, { schema_version: "1", notification_id: msg.id, type: msg.type });
  assert.equal(netaFcmMessage(device.token, msg, now + 25_000)?.android.ttl, "35s");
  assert.equal(netaFcmMessage(device.token, msg, now + 60_000), null);
  for (const bad of [{ id: "bad id" }, { type: "x".repeat(65) }, { tag: "" }]) assert.equal(netaFcmMessage(device.token, { ...msg, ...bad }), null);
  const target = { ...device, keys: null };
  assert.equal(await senders.neta?.get(staging)?.(target, msg), "error");
  assert.equal(await senders.fcm?.(target, msg), "error");
  assert.equal(requests.length, 0);
  assert.equal(await senders.neta?.get(project)?.(target, msg), "ok");
  assert.equal(requests[0]?.url, `https://fcm.googleapis.com/v1/projects/${project}/messages:send`);
  assert.deepEqual((requests[0]?.message as typeof expected | undefined)?.data, expected.data);
  assert.equal(await senders.fcm?.({ transport: "fcm", keys: null, token: "cohub" }, msg), "ok");
  assert.deepEqual(requests[1]?.message, { token: "cohub",
    data: { id: msg.id, subject: msg.subject, title: msg.title, body: msg.body, path: msg.path, tag: msg.tag, unread: "9" },
    android: { priority: "high", ttl: "86400s" } });
});

test("all lock-screen locales hide session names, questions, previews and actors", () => {
  assert.deepEqual(["zh-Hant", "zh-HK", "zh-TW", "zh-Hans", "en-US", "de-AT", "ja", "ko", "es-MX", "fr"].map(v => resolveNotificationLocale(v)),
    ["zh-TW", "zh-TW", "zh-TW", "zh-CN", "en", "de", "ja", "ko", "es", "en"]);
  assert.equal(resolveNotificationLocale("fr", "ko"), "ko");
  const base = { id: "id", groupKey: "key", spaceId: "space", sessionId: "session", turnId: null, actors: [], createdAt: "" };
  const names = { spaceTitle: "secret", sessionTitle: "secret" };
  const bodies = new Set<string>();
  for (const locale of NOTIFICATION_LOCALES) {
    const ask = renderNotice({ ...base, kind: "input.requested", payload: { ...names, held: false, title: "secret" } }, locale, true);
    const mention = renderNotice({ ...base, kind: "mention", payload: { ...names, preview: "secret" } }, locale, true);
    assert.doesNotMatch(JSON.stringify([ask, mention]), /secret/);
    bodies.add(ask.body);
  }
  assert.equal(bodies.size, 7);
});

test("user routes enforce access, project scope, override limits and account unsubscribe", async () => {
  mock.module("../src/db/index.js", { namedExports: { db } });
  mock.module("../src/notifications.js", { namedExports: { notifier } });
  mock.module("../src/config.js", { namedExports: { config: { appEncryptionKey: "test", netaFcmClients: { production: ["client"], staging: [] } } } });
  mock.module("../src/permissions.js", { namedExports: {
    hasPermission: (user: { uuid: string }, permission: "space.view" | "session.view", context: { spaceId: string; sessionId?: string }) =>
      hasPermission({ user, permission, context, store: createDrizzlePermissionStore(db) }),
  } });
  process.env.NETA_FCM_SERVICE_ACCOUNT = JSON.stringify({ project_id: project, private_key: "test", client_email: "test" });
  const app = new Hono<{ Variables: { principal: unknown } }>();
  app.use("*", async (c, next) => {
    c.set("principal", { type: "user", user: { uuid: "grace", clientId: c.req.header("test-client") ?? "client" } });
    await next();
  });
  app.route("/me", (await import("../src/routes/me-notifications.route.js")).default);
  app.route("/", (await import("../src/routes/notifications.route.js")).default);
  const request = (path: string, method = "GET", body?: unknown) => app.request(path, { method, body: JSON.stringify(body) });
  const scope = { scopeType: "session", scopeId: sessionId };
  assert.equal((await request(`/me/notification-preferences?${new URLSearchParams(scope)}`)).status, 403);
  assert.equal((await request("/me/notification-preferences", "PATCH", { ...scope, kinds: {} })).status, 403);
  const prefs = "/me/notification-preferences";
  const many = Object.fromEntries(Array.from({ length: 64 }, (_, i) => [`neta.x${i}`, { email: true }]));
  assert.equal((await request(prefs, "PATCH", { overrides: many })).status, 200);
  assert.equal((await request(prefs, "PATCH", { overrides: { "neta.more": { push: true } } })).status, 400);
  assert.equal((await request(prefs, "PATCH", { overrides: { "other.x": { push: true } } })).status, 400);
  assert.equal((await request("/unsubscribe", "POST", { token: signUnsubscribeToken("test", "grace") })).status, 200);
  const future = { ...item, recipientId: "grace" };
  assert.equal((await notificationChannels(db, [future]))[0]?.email, false);
  assert.equal((await readNotificationPreferences(db, "grace")).kinds.mention.email, false);
  assert.equal((await request(prefs, "PATCH", { emailUnsubscribed: false })).status, 200);
  assert.equal((await notificationChannels(db, [future]))[0]?.email, true);
  assert.equal((await request("/me/inbox?app=other")).status, 400);
  assert.equal((await request("/me/inbox/summary?app=neta")).status, 200);
  assert.equal((await request("/me/inbox/read", "POST", { app: "other", all: true })).status, 400);
  const put = (target: unknown) => request("/me/push-targets", "PUT", target);
  assert.equal((await put({ ...device, firebaseProjectId: staging, environment: "staging" })).status, 400);
  assert.equal((await put({ ...device, environment: "staging" })).status, 400);
  assert.equal((await app.request("/me/push-targets", { method: "PUT", headers: { "test-client": "other" }, body: JSON.stringify(device) })).status, 400);
  assert.equal((await put({ ...device, token: "route" })).status, 200);
  assert.equal((await put({ ...device, token: "route", expectedBindingVersion: 999 })).status, 409);
  assert.equal((await request("/me/push-targets/mobile-device?app=neta", "DELETE")).status, 400);
  assert.equal((await request("/me/push-targets/mobile-device", "DELETE")).status, 400);
  assert.equal((await put({ deviceId: "mobile-device", transport: "fcm", token: "cohub-spoof", app: "cohub" })).status, 400);
  const inferredRes = await put({ deviceId: "inferred-device", transport: "fcm", token: "inferred-token", locale: "zh-CN" });
  assert.equal(inferredRes.status, 200);
  const inferredBody = await inferredRes.json() as { app: string; environment: string; firebaseProjectId: string; bindingVersion: number };
  assert.equal(inferredBody.app, "neta");
  assert.equal(inferredBody.environment, "production");
  assert.equal(inferredBody.firebaseProjectId, project);
  assert.equal((await request(`/me/push-targets/inferred-device?bindingVersion=${inferredBody.bindingVersion}`, "DELETE")).status, 200);
});
