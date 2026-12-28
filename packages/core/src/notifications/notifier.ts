import { randomUUID } from "node:crypto";
import { notificationReceipts } from "@cohub/db";
import { notificationAudience } from "@cohub/protocol";
import type {
  InboxItem,
  InboxReadTarget,
  InboxSummary,
  AnyNotice, NotificationDelivery, PushAppId,
  NotificationChannelSettings,
  NotificationEmailEntry,
  NotificationPushJobData,
} from "@cohub/protocol";
import { getRealtimeUserRoom, type InboxChangedEvent, type NotificationSentEvent } from "@cohub/protocol/realtime";
import {
  markInboxRead,
  notifyKey,
  readInboxSummary,
  toInboxItems,
  upsertInboxItems,
  type NotifyItem,
} from "./inbox.js";
import { loadNotificationActors, notificationChannels, type NotificationDb } from "./store.js";

export type NotificationEvent = InboxChangedEvent<AnyNotice> | NotificationSentEvent<AnyNotice>;

export type NotifierDeps = {
  db: NotificationDb;
  publish: (event: NotificationEvent) => Promise<unknown>;
  push?: (jobs: NotificationPushJobData[]) => Promise<unknown>;
  email?: (entries: { userId: string; entry: NotificationEmailEntry }[]) => Promise<unknown>;
  logger?: Pick<Console, "warn">;
};

export type SentNotice = {
  recipientId: string;
  notice: AnyNotice;
  notificationId: string;
  delivery?: NotificationDelivery;
  deadline?: string;
  channels: NotificationChannelSettings;
  inboxItem: InboxItem<AnyNotice> | null;
};

export const notificationEvent = <E extends NotificationEvent>(recipientId: string, type: E["type"], payload: E["payload"]) => ({
  id: randomUUID(),
  timestamp: Date.now(),
  domain: "notification",
  type,
  rooms: [getRealtimeUserRoom(recipientId)],
  payload,
}) as E;

const toNotice = (item: InboxItem<AnyNotice>) => ({
  id: item.id,
  kind: item.kind,
  groupKey: item.groupKey,
  spaceId: item.spaceId,
  sessionId: item.sessionId,
  turnId: item.turnId,
  actors: item.actors,
  payload: item.payload,
  createdAt: item.updatedAt,
}) as AnyNotice;

export function createNotifier(deps: NotifierDeps) {
  const logger = deps.logger ?? console;
  const attempt = (label: string, work: Promise<unknown> | undefined) =>
    work?.catch((error) => logger.warn(`[Notifications] failed to ${label}`, { error }));

  const publishInbox = (recipientId: string, payload: Omit<InboxChangedEvent<AnyNotice>["payload"], "summary">, summary?: InboxSummary) =>
    attempt("publish inbox change", (async () => {
      const current = summary ?? await readInboxSummary(deps.db, recipientId, payload.app);
      await deps.publish(notificationEvent<InboxChangedEvent<AnyNotice>>(recipientId, "inbox.changed", { ...payload, summary: current }));
    })());

  return {
    async notify(items: readonly NotifyItem[], receiptKey?: string): Promise<SentNotice[]> {
      const unique = [...new Map(items.map((item) => [notifyKey(item), item])).values()];
      if (unique.length === 0) return [];
      const preferences = await notificationChannels(deps.db, unique);
      const plans = unique.flatMap((item, index) => {
        const channels = preferences[index];
        return channels && (channels.inbox || channels.push || channels.email) ? [{ item, channels }] : [];
      });
      const kept = plans.filter((plan) => plan.channels.inbox).map((plan) => plan.item);
      const passingActorIds = plans.filter((plan) => !plan.channels.inbox).flatMap((plan) => plan.item.actorId ?? []);
      const rows = await deps.db.transaction(async tx => {
        if (receiptKey) {
          const claimed = await tx.insert(notificationReceipts).values({ key: receiptKey }).onConflictDoNothing().returning();
          if (!claimed.length) return null;
        }
        return upsertInboxItems(tx, kept);
      });
      if (!rows) return [];
      const [records, actors] = await Promise.all([toInboxItems(deps.db, rows), loadNotificationActors(deps.db, passingActorIds)]);
      const stored = new Map(rows.map((row, index) => [notifyKey(row), records[index]]));
      const createdAt = new Date().toISOString();

      const sent = plans.map(({ item, channels }): SentNotice => {
        const record = channels.inbox ? stored.get(notifyKey(item)) ?? null : null;
        const actor = item.actorId ? actors.get(item.actorId) : undefined;
        const notice = record ? toNotice(record) : {
          id: randomUUID(),
          kind: item.kind,
          groupKey: item.groupKey,
          spaceId: item.spaceId ?? null,
          sessionId: item.sessionId ?? null,
          turnId: item.turnId ?? null,
          actors: actor ? [actor] : [],
          payload: item.payload,
          createdAt,
        } as AnyNotice;
        const notificationId = record ? `${notice.id}:${record.revision}` : notice.id;
        return { recipientId: item.recipientId, notice, notificationId, channels, inboxItem: record,
          delivery: item.delivery, deadline: item.deadline };
      });

      const upserted = new Map<string, InboxItem<AnyNotice>[]>();
      for (const { recipientId, inboxItem } of sent) if (inboxItem) upserted.set(recipientId, [...(upserted.get(recipientId) ?? []), inboxItem]);
      const pushing = sent.filter((entry) => entry.channels.push);
      const emailing = sent.filter((entry) => entry.channels.email);
      await Promise.all([...upserted].flatMap(([recipientId, records]) => (["cohub", "neta"] as const).map(app => {
        const visible = records.filter(item => [app, "shared"].includes(notificationAudience(item)));
        return visible.length ? publishInbox(recipientId, { app, upserted: visible }) : undefined;
      })));
      await Promise.all([
        ...pushing.map(({ recipientId, notice, inboxItem, notificationId }) => attempt("publish notice", deps.publish(
          notificationEvent<NotificationSentEvent<AnyNotice>>(recipientId, "notification.sent", { app: notificationAudience(notice), notificationId, notice, inbox: inboxItem !== null }),
        ))),
        pushing.length > 0 && attempt("schedule push", deps.push?.(pushing.map(({ recipientId, notice, inboxItem, delivery, deadline, notificationId }) => ({
          notificationId, delivery, deadline: deadline ?? new Date(Date.parse(notice.createdAt) + 86_400_000).toISOString(),
          recipientId,
          notice,
          revision: inboxItem?.revision ?? null,
        })))),
        emailing.length > 0 && attempt("queue email", deps.email?.(emailing.map(({ recipientId, notice, inboxItem, delivery, deadline }) => ({
          userId: recipientId,
          entry: { id: randomUUID(), notice, delivery, deadline, revision: inboxItem?.revision, inbox: inboxItem !== null },
        })))),
      ]);
      return sent;
    },

    async markRead(recipientId: string, target: InboxReadTarget) {
      const readAt = new Date();
      const ids = await markInboxRead(deps.db, recipientId, target, readAt);
      const app = target.app ?? "cohub";
      const summary = await readInboxSummary(deps.db, recipientId, app);
      if (ids.length) {
        const other: PushAppId = app === "neta" ? "cohub" : "neta";
        await publishInbox(recipientId, { app, read: { ...target, readAt: readAt.toISOString() } }, summary);
        if (ids.shared.length) await publishInbox(recipientId, { app: other, read: { ids: ids.shared, readAt: readAt.toISOString() } });
      }
      return { changed: ids.length, summary };
    },
  };
}

export type Notifier = ReturnType<typeof createNotifier>;
