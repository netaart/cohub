import { COHUB_BILLING_CREDIT_UNITS } from "@cohub/billing";
import { contributions as t, spaces } from "@cohub/db";
import { isUuidLike, type ContributionHistory, type ContributionPage, type ContributionPeer } from "@cohub/protocol";
import { and, desc, eq, gt, gte, inArray, isNotNull, isNull, sql } from "drizzle-orm";
import type { Context } from "hono";
import * as z from "zod";
import { db } from "./db/index.js";
import { authzDenied, getSpacePublicProfile, useAccountPrincipal } from "./lib/middleware.js";
import { filterSpaceIdsByPermission, hasPermission } from "./permissions.js";
import { getProfilesByUuids } from "./user-profiles.js";

const usd = (amount: unknown) => Number(amount) / COHUB_BILLING_CREDIT_UNITS.usdMicroCent.unitsPerUsd;
const querySchema = z.strictObject({
  direction: z.enum(["sent", "received"]).optional(),
  period: z.enum(["7d", "30d", "all"]).default("30d"),
  filter: z.enum(["user", "space"]).optional(),
  peerId: z.string().min(1).max(255).optional(),
  offset: z.coerce.number().int().min(0).max(2_147_483_647).default(0),
  limit: z.coerce.number().int().min(1).max(100).default(20),
});

export async function myContribution(userId: string, spaceId: string) {
  const [row] = await db.select({ amount: sql`sum(${t.amount})`, count: sql<number>`count(*)::int` }).from(t)
    .where(and(eq(t.senderId, userId), eq(t.recipientSpaceId, spaceId), gt(t.amount, 0n)));
  return row?.count ? { amountUsd: usd(row.amount), count: row.count } : undefined;
}

async function visibleSpaces(userId: string, ids: string[]) {
  if (!ids.length) return new Map<string, { name: string; avatarUrl: string | null }>();
  const [allowed, rows] = await Promise.all([
    filterSpaceIdsByPermission({ uuid: userId }, "space.view", ids),
    db.select({ id: spaces.id, name: spaces.name, meta: spaces.meta }).from(spaces)
      .where(and(inArray(spaces.id, ids), isNull(spaces.suspendedAt))),
  ]);
  const result = new Map<string, { name: string; avatarUrl: string | null }>();
  for (const row of rows) {
    const profile = getSpacePublicProfile(row);
    if (profile.fundingEnabled || allowed.includes(row.id)) result.set(row.id, { name: row.name, avatarUrl: profile.avatarUrl });
  }
  return result;
}

export async function personalContributions(c: Context) {
  const user = useAccountPrincipal(c);
  if (user instanceof Response) return user;
  if (!(await hasPermission(user, "user.usage.read", { spaceId: "" }))) return authzDenied(c);
  return contributionResponse(c, user.uuid);
}

export async function contributionResponse(c: Context, userId: string, spaceId?: string) {
  c.header("Cache-Control", "private, no-store");
  const parsed = querySchema.safeParse(c.req.query());
  if (!parsed.success) return c.json({ message: "Invalid contribution query" }, 400);
  const { period, direction, filter, peerId, limit, offset } = parsed.data;
  const sent = !spaceId && direction !== "received";
  if ((spaceId && direction) || (!sent && filter === "space") || (peerId && sent && !filter) ||
    (peerId && filter === "space" && !isUuidLike(peerId))) return c.json({ message: "Invalid contribution target" }, 400);
  const owner = spaceId ? eq(t.recipientSpaceId, spaceId) : sent ? eq(t.senderId, userId) : eq(t.recipientUserId, userId);
  const target = !sent ? t.senderId : filter === "space" ? t.recipientSpaceId : t.recipientUserId;
  const since = period === "all" ? null : new Date(Date.now() - (period === "7d" ? 7 : 30) * 86_400_000);
  const where = and(owner, gt(t.amount, 0n), since ? gte(t.settledAt, since) : undefined,
    peerId ? eq(target, peerId) : filter ? isNotNull(target) : undefined);

  if (peerId) {
    const rows = await db.select({ source: t.source, amount: t.amount, settledAt: t.settledAt }).from(t)
      .where(where).orderBy(desc(t.settledAt), t.source, t.sourceId).limit(limit + 1).offset(offset);
    return c.json({
      items: rows.slice(0, limit).map((row) => ({ source: row.source, amountUsd: usd(row.amount), settledAt: row.settledAt.toISOString() })),
      nextOffset: rows.length > limit ? offset + limit : null,
    } satisfies ContributionHistory);
  }

  const id = sent ? sql<string>`coalesce(${t.recipientUserId}, ${t.recipientSpaceId}::text)` : sql<string>`${t.senderId}`;
  const kind = sent ? sql<ContributionPeer>`case when ${t.recipientUserId} is null then 'space' else 'user' end` : sql<ContributionPeer>`'user'::text`;
  const total = sql`sum(${t.amount})`;
  const rows = await db.select({
    id, kind, amount: total, count: sql<number>`count(*)::int`, lastAt: sql`max(${t.settledAt})`.mapWith(t.settledAt),
    total: sql`sum(${total}) over ()`, countAll: sql<number>`(sum(count(*)) over ())::int`,
    users: sql<number>`(count(*) filter (where ${kind} = 'user') over ())::int`,
    spaces: sql<number>`(count(*) filter (where ${kind} = 'space') over ())::int`,
  }).from(t).where(where).groupBy(id, kind).orderBy(desc(total), kind, id).limit(limit).offset(offset);
  const [profiles, targets] = await Promise.all([
    getProfilesByUuids(rows.filter((r) => r.kind === "user").map((r) => r.id)),
    visibleSpaces(userId, rows.filter((r) => r.kind === "space").map((r) => r.id)),
  ]);
  const first = rows[0];
  const users = first?.users ?? 0;
  const spaceCount = first?.spaces ?? 0;
  return c.json({
    amountUsd: usd(first?.total ?? 0), count: first?.countAll ?? 0, users, spaces: spaceCount,
    nextOffset: offset + limit < users + spaceCount ? offset + limit : null,
    items: rows.map((row) => {
      const profile = row.kind === "user" ? profiles.get(row.id) : undefined;
      const space = row.kind === "space" ? targets.get(row.id) : undefined;
      return {
        id: row.id, kind: row.kind, name: profile?.displayName ?? space?.name ?? null, username: profile?.username ?? null,
        avatarUrl: profile?.avatarUrl ?? space?.avatarUrl ?? null, amountUsd: usd(row.amount), count: row.count, lastAt: row.lastAt.toISOString(),
      };
    }),
  } satisfies ContributionPage);
}
