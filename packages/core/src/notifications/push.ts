import { createHash } from "node:crypto";
import { and, eq, gt, isNull, or, sql } from "drizzle-orm";
import { inboxItems, pushTargets as targets, pushInstallationVersions, userProfiles } from "@cohub/db";
import {
  isNotificationIdentifier, notificationAudience, notificationTag,
  type NotificationPushJobData, type PushTargetInput, type PushTargetRegistration, type PushTargetRemoval,
} from "@cohub/protocol";
import { netaProjectEnvironment, type PushSenders } from "@cohub/infra/notifications";
import { readInboxSummary } from "./inbox.js";
import { renderNotice, resolveNotificationLocale } from "./render.js";
import { notificationChannels, type NotificationDb } from "./store.js";

const MAX_PUSH_FAILURES = 10;
const LEASE_MS = 30 * 86_400_000;

export class BindingConflict extends Error {}

export async function registerPushTarget(db: NotificationDb, userId: string, input: PushTargetInput): Promise<PushTargetRegistration> {
  const { app = "cohub", token, deviceId, transport, expectedBindingVersion } = input;
  const firebaseProjectId = input.firebaseProjectId ?? null;
  const environment = input.environment ?? null;
  if (app === "neta" && (transport !== "fcm" || !firebaseProjectId || !environment ||
      environment !== netaProjectEnvironment(firebaseProjectId))) throw new BindingConflict();
  return db.transaction(async tx => {
    // Row locks alone cannot serialize two first registrations.
    const digest = createHash("sha256").update(token).digest("hex");
    for (const key of [`installation:${userId}:${app}:${deviceId}`, `token:${transport}:${digest}`]) {
      await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${key}, 0))`);
    }
    const installation = and(eq(targets.userId, userId), eq(targets.app, app), eq(targets.deviceId, deviceId),
      eq(targets.transport, transport), firebaseProjectId ? eq(targets.firebaseProjectId, firebaseProjectId) : isNull(targets.firebaseProjectId));
    const address = and(eq(targets.transport, transport), eq(targets.token, token));
    const rows = await tx.select().from(targets).where(or(and(installation, isNull(targets.disabledAt)), address)).orderBy(targets.id).for("update");
    const existing = rows.find(row => row.token === token);
    if (existing && (existing.app !== app || existing.firebaseProjectId !== firebaseProjectId)) throw new BindingConflict();
    const current = rows.find(row => row.userId === userId && row.deviceId === deviceId && !row.disabledAt);
    if (app === "neta" && current && existing?.disabledAt && expectedBindingVersion === undefined) throw new BindingConflict();
    if (expectedBindingVersion !== undefined && (current?.bindingVersion !== expectedBindingVersion ||
        (existing && existing.userId !== userId))) throw new BindingConflict();

    const now = new Date();
    // A takeover moves the token row away. Keep the old installation's version
    // so a later bind with a fresh token cannot reuse a pending DELETE's version.
    const installationKey = createHash("sha256").update(JSON.stringify([userId, app, deviceId, transport, firebaseProjectId])).digest("hex");
    const [counter] = await tx.insert(pushInstallationVersions).values({
      installation: installationKey, version: Math.max(0, ...rows.map(row => row.bindingVersion)) + 1,
    }).onConflictDoUpdate({
      target: pushInstallationVersions.installation,
      set: { version: sql`greatest(${pushInstallationVersions.version} + 1, excluded.version)` },
    }).returning();
    if (!counter) throw new BindingConflict();
    const bindingVersion = counter.version;
    const expiresAt = app === "neta" ? new Date(now.getTime() + LEASE_MS) : null;
    await tx.update(targets).set({ disabledAt: now }).where(and(installation, isNull(targets.disabledAt)));
    const values = { app, userId, environment, firebaseProjectId, bindingVersion, expiresAt, deviceId,
      keys: input.keys ?? null, locale: input.locale ?? null, lastSeenAt: now, disabledAt: null, failureCount: 0 };
    if (existing) await tx.update(targets).set(values).where(eq(targets.id, existing.id));
    else await tx.insert(targets).values({ ...values, transport, token });
    return { ok: true, app, environment, firebaseProjectId, bindingVersion, expiresAt: expiresAt?.toISOString() ?? null };
  });
}

export async function unregisterPushTarget(db: NotificationDb, userId: string, deviceId: string, scope: PushTargetRemoval = {}) {
  const { app = "cohub", environment, firebaseProjectId, bindingVersion } = scope;
  if (app === "neta" && bindingVersion === undefined) return;
  await db.update(targets).set({ disabledAt: new Date() }).where(and(
    eq(targets.userId, userId), eq(targets.app, app), eq(targets.deviceId, deviceId), isNull(targets.disabledAt),
    environment && eq(targets.environment, environment), firebaseProjectId ? eq(targets.firebaseProjectId, firebaseProjectId) : undefined,
    bindingVersion !== undefined ? eq(targets.bindingVersion, bindingVersion) : undefined,
  ));
}

export type PushDeliveryDeps = {
  db: NotificationDb;
  senders: PushSenders;
  visibleDevices: (userId: string) => Promise<Set<string>>;
  logger?: Pick<Console, "warn">;
};

type Target = typeof targets.$inferSelect;
const sameBinding = (target: Target) => and(eq(targets.id, target.id), eq(targets.userId, target.userId),
  eq(targets.bindingVersion, target.bindingVersion), isNull(targets.disabledAt));

function senderFor(senders: PushSenders, target: Target) {
  if (target.app === "cohub") return senders[target.transport];
  const { firebaseProjectId: project, environment } = target;
  if (target.app === "neta" && target.transport === "fcm" && project && environment &&
      netaProjectEnvironment(project) === environment && target.expiresAt) return senders.neta?.get(project);
  return undefined;
}

export async function deliverPush(deps: PushDeliveryDeps, job: NotificationPushJobData) {
  const { db } = deps;
  const { recipientId, notice, revision, delivery } = job;
  const result = { pushed: 0, retryTargetIds: [] as string[], targetVersions: {} as Record<string, number> };
  const deadline = job.deadline ?? new Date(Date.parse(notice.createdAt) + 86_400_000).toISOString();
  if (!(Date.parse(deadline) > Date.now())) return result;
  const audience = notificationAudience(notice);
  const [rows, visible, [profile], summary] = await Promise.all([
    db.select().from(targets).where(and(eq(targets.userId, recipientId), isNull(targets.disabledAt),
      audience === "shared" ? undefined : eq(targets.app, audience), or(isNull(targets.expiresAt), gt(targets.expiresAt, new Date())))),
    deps.visibleDevices(recipientId),
    db.select({ locale: userProfiles.locale, subject: userProfiles.logtoUserId }).from(userProfiles)
      .where(and(eq(userProfiles.userUuid, recipientId), isNull(userProfiles.deactivatedAt))),
    audience === "neta" ? null : readInboxSummary(db, recipientId),
  ]);
  if (!rows.length || !profile || (revision === null && visible.size)) return result;
  const [channels] = await notificationChannels(db, [{ ...notice, recipientId, delivery, deadline }]);
  if (!channels?.push) return result;
  if (revision !== null) {
    const [pending] = await db.select({ id: inboxItems.id }).from(inboxItems).where(and(
      eq(inboxItems.id, notice.id), eq(inboxItems.recipientId, recipientId),
      eq(inboxItems.revision, revision), isNull(inboxItems.readAt)));
    if (!pending) return result;
  }
  await Promise.all(rows.map(async target => {
    const send = senderFor(deps.senders, target);
    if (!send || visible.has(target.deviceId) || (job.targetIds && !job.targetIds.includes(target.id)) ||
        (job.targetVersions && job.targetVersions[target.id] !== target.bindingVersion)) return;
    const neta = target.app === "neta";
    const locale = resolveNotificationLocale(target.locale, profile.locale);
    const notificationId = job.notificationId ?? (revision === null ? notice.id : `${notice.id}:${revision}`);
    if (neta && ![notificationId, notice.groupKey, notice.kind].every(isNotificationIdentifier)) return;
    const content = delivery?.push
      ? { ...delivery.push.translations[locale], path: delivery.push.link ?? "" }
      : renderNotice(notice, locale, neta);
    const message = neta ? {
      id: notificationId, subject: null, title: content.title, body: content.body, unread: 0, type: notice.kind, deadline,
      tag: notice.groupKey, path: delivery ? content.path : `neta://open/spaces/${notice.spaceId}/sessions/${notice.sessionId}`,
    } : {
      id: notice.id, subject: profile.subject, ...content, tag: notificationTag(notice), unread: summary?.unread ?? 0,
    };
    const active = async () => {
      const [row] = await db.select({ id: targets.id }).from(targets).where(and(sameBinding(target),
        or(isNull(targets.expiresAt), gt(targets.expiresAt, new Date()))));
      return Boolean(row) && Date.parse(deadline) > Date.now();
    };
    if (!await active()) return;
    const status = await send(target, message, active).catch(() => "retry" as const);
    if (status === "ok") {
      result.pushed++;
      await db.update(targets).set({ failureCount: 0 }).where(and(sameBinding(target), gt(targets.failureCount, 0)));
    } else if (status === "gone") {
      await db.update(targets).set({ disabledAt: new Date() }).where(sameBinding(target));
    } else if (status === "retry") {
      const [updated] = await db.update(targets).set({
        failureCount: sql`${targets.failureCount} + 1`,
        disabledAt: sql`case when ${targets.failureCount} + 1 >= ${MAX_PUSH_FAILURES} then now() end`,
      }).where(sameBinding(target)).returning({ disabledAt: targets.disabledAt });
      if (updated && !updated.disabledAt) {
        result.retryTargetIds.push(target.id);
        result.targetVersions[target.id] = target.bindingVersion;
      }
    } else deps.logger?.warn("[Notifications] push refused", { transport: target.transport });
  }));
  return result;
}
