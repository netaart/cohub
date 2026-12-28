import * as z from "zod";
import { and, eq, inArray, isNull, sql } from "drizzle-orm";
import type { PostgresJsDatabase } from "drizzle-orm/postgres-js";
import { notificationPreferences as prefs, userProfiles, spaces, spaceSessions } from "@cohub/db";
import {
  isExtendedNotificationKind,
  isNotificationKind,
  NOTIFICATION_DEFAULTS,
  NOTIFICATION_KINDS,
  type NotificationActor,
  type NotificationChannelSettings,
  type NotificationScope, type NoticeKind, type NotificationDelivery,
  type NotificationPreferences,
  type NotificationPreferencesPatch,
} from "@cohub/protocol";

export type NotificationDb = PostgresJsDatabase<Record<string, unknown>>;

export async function loadNotificationActors(db: NotificationDb, ids: readonly string[]) {
  const unique = [...new Set(ids)];
  const actors = new Map<string, NotificationActor>();
  if (unique.length === 0) return actors;
  const rows = await db.select({
    userUuid: userProfiles.userUuid,
    username: userProfiles.username,
    displayName: userProfiles.displayName,
    avatarUrl: userProfiles.avatarUrl,
  }).from(userProfiles).where(inArray(userProfiles.userUuid, unique));
  for (const row of rows) actors.set(row.userUuid, { ...row, avatarUrl: row.avatarUrl ?? null });
  return actors;
}

type Context = { spaceId?: string | null; sessionId?: string | null };
type Candidate = Context & { recipientId: string; kind: NoticeKind; delivery?: NotificationDelivery; deadline?: string };

async function loadRules(db: NotificationDb, users: string[], contexts: readonly Context[]) {
  const ids = [...new Set(["", ...contexts.flatMap(c => [c.spaceId, c.sessionId].filter((v): v is string => !!v))])];
  const rows = await db.select().from(prefs).where(and(inArray(prefs.userId, users), inArray(prefs.scopeId, ids)));
  const rules = new Map<string, typeof rows>();
  for (const row of rows) {
    if (!rules.has(row.userId)) rules.set(row.userId, []);
    rules.get(row.userId)?.push(row);
  }
  return (userId: string, ctx: Context) => {
    const rows = rules.get(userId) ?? [];
    const merged = new Map<string, Partial<NotificationChannelSettings>>();
    for (const [scope, id] of [["global", ""], ["space", ctx.spaceId], ["session", ctx.sessionId]]) {
      if (id == null) continue;
      for (const row of rows) {
        if (row.scopeType === scope && row.scopeId === id) merged.set(row.kind, { ...merged.get(row.kind), ...row.channels });
      }
    }
    const emailUnsubscribed = merged.get("*")?.email === false;
    const channels = (kind: NoticeKind, defaults: NotificationChannelSettings) => ({
      ...defaults, ...merged.get(kind), ...(emailUnsubscribed ? { email: false } : {}),
    });
    return { channels, merged, emailUnsubscribed };
  };
}

export async function notificationChannels(db: NotificationDb, items: readonly Candidate[]) {
  if (!items.length) return [];
  const users = [...new Set(items.map(i => i.recipientId))];
  const sessionIds = [...new Set(items.flatMap(i => i.sessionId ?? []))];
  const spaceIds = [...new Set(items.flatMap(i => i.spaceId ?? []))];
  const [rules, sessions, activeSpaces, profiles] = await Promise.all([
    loadRules(db, users, items),
    sessionIds.length ? db.select({ id: spaceSessions.id, spaceId: spaceSessions.spaceId })
      .from(spaceSessions).where(and(inArray(spaceSessions.id, sessionIds),
        sql`${spaceSessions.meta}->'notificationsMuted' is distinct from 'true'::jsonb`)) : [],
    spaceIds.length ? db.select({ id: spaces.id }).from(spaces).where(and(inArray(spaces.id, spaceIds), isNull(spaces.suspendedAt))) : [],
    db.select({ id: userProfiles.userUuid }).from(userProfiles)
      .where(and(inArray(userProfiles.userUuid, users), isNull(userProfiles.deactivatedAt))),
  ]);
  const active = new Set(profiles.map(row => row.id));
  const allowed = new Set(activeSpaces.map(row => row.id));
  const parents = new Map(sessions.map(row => [row.id, row.spaceId]));
  return items.map(item => {
    if (!active.has(item.recipientId) || (item.spaceId && !allowed.has(item.spaceId)) ||
        (item.sessionId && (!item.spaceId || parents.get(item.sessionId) !== item.spaceId)) ||
        (item.deadline && !(Date.parse(item.deadline) > Date.now()))) return null;
    const defaults = isNotificationKind(item.kind) ? NOTIFICATION_DEFAULTS[item.kind] :
      isExtendedNotificationKind(item.kind) ? item.delivery?.defaults : null;
    if (!defaults) return null;
    const channels = rules(item.recipientId, item).channels(item.kind, defaults);
    if (isExtendedNotificationKind(item.kind)) {
      if (!item.delivery?.push) channels.push = false;
      if (!item.delivery?.email?.translations && !item.delivery?.push) channels.email = false;
    }
    return channels.inbox || channels.push || channels.email ? channels : null;
  });
}

export async function readNotificationPreferences(db: NotificationDb, userId: string, scope: NotificationScope = {}): Promise<NotificationPreferences> {
  const ctx: Context = {};
  if (scope.scopeType === "space") ctx.spaceId = scope.scopeId;
  if (scope.scopeType === "session" && scope.scopeId) {
    ctx.sessionId = scope.scopeId;
    const [session] = await db.select({ spaceId: spaceSessions.spaceId }).from(spaceSessions).where(eq(spaceSessions.id, scope.scopeId));
    ctx.spaceId = session?.spaceId;
  }
  const { merged, channels, emailUnsubscribed } = (await loadRules(db, [userId], [ctx]))(userId, ctx);
  return {
    kinds: Object.fromEntries(NOTIFICATION_KINDS.map(kind => [kind, channels(kind, NOTIFICATION_DEFAULTS[kind])])) as NotificationPreferences["kinds"],
    overrides: Object.fromEntries([...merged].filter(([kind]) => isExtendedNotificationKind(kind))),
    emailUnsubscribed,
  };
}

export const notificationScopeSchema = z.object({
  scopeType: z.enum(["global", "space", "session"]).optional(),
  scopeId: z.uuid().toLowerCase().optional(),
}).refine(s => (s.scopeType ?? "global") === "global" ? !s.scopeId : !!s.scopeId);

const settings = z.strictObject({ inbox: z.boolean(), push: z.boolean(), email: z.boolean() }).partial();
const patchSchema = notificationScopeSchema.safeExtend({
  kinds: z.partialRecord(z.enum(NOTIFICATION_KINDS), settings).optional(),
  overrides: z.record(z.string().refine(isExtendedNotificationKind), settings).optional(),
  emailUnsubscribed: z.boolean().optional(),
}).strict().refine(p => (p.kinds || p.overrides || p.emailUnsubscribed !== undefined) &&
  (p.emailUnsubscribed === undefined || (p.scopeType ?? "global") === "global"));

export function parseNotificationPreferencesPatch(value: unknown): NotificationPreferencesPatch | null {
  return patchSchema.safeParse(value).data ?? null;
}

export class PreferenceLimitError extends Error {}

export async function updateNotificationPreferences(db: NotificationDb, userId: string, patch: NotificationPreferencesPatch) {
  const scopeType = patch.scopeType ?? "global";
  const scopeId = patch.scopeId ?? "";
  const entries = { ...patch.kinds, ...patch.overrides };
  const rows = Object.entries(entries).map(([kind, channels]) => ({ userId, scopeType, scopeId, kind: kind as NoticeKind | "*", channels }));
  if (patch.emailUnsubscribed !== undefined) rows.push({ userId, scopeType, scopeId, kind: "*", channels: { email: !patch.emailUnsubscribed } });
  if (rows.length) await db.transaction(async tx => {
    if (patch.overrides) {
      await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${`preferences:${userId}`}, 0))`);
      const existing = await tx.select({ kind: prefs.kind }).from(prefs)
        .where(and(eq(prefs.userId, userId), eq(prefs.scopeType, scopeType), eq(prefs.scopeId, scopeId)));
      const names = new Set([...existing.map(r => r.kind), ...Object.keys(patch.overrides)].filter(isExtendedNotificationKind));
      if (names.size > 64) throw new PreferenceLimitError("Too many notification overrides");
    }
    await tx.insert(prefs).values(rows).onConflictDoUpdate({
      target: [prefs.userId, prefs.scopeType, prefs.scopeId, prefs.kind],
      set: { channels: sql`${prefs.channels} || excluded.channels`, updatedAt: sql`excluded.updated_at` },
    });
  });
  return readNotificationPreferences(db, userId, patch);
}
