import { and, asc, eq, gt, gte, inArray, isNotNull, isNull, lt, ne, or, sql } from "drizzle-orm";
import type { PostgresJsDatabase } from "drizzle-orm/postgres-js";
import { byokProviderGrants, byokProviders, modelUsageStatsHourly, userProfiles } from "@cohub/db";
import {
  byokModels,
  describeByokCredential,
  type ByokRuntimeProvider,
  type OAuthCredential,
} from "@cohub/model-runtime/byok";
import {
  BYOK_USAGE_WINDOW_DAYS,
  type ByokGrant,
  type ByokProvider,
  type ByokProviderKind,
  type ByokProviders,
  type ByokSharedProvider,
  type ByokUsage,
  type ByokUser,
} from "@cohub/protocol";
import type { ByokSecretBox } from "./crypto.js";

export type ByokDb = PostgresJsDatabase<Record<string, unknown>>;

type ProviderRow = typeof byokProviders.$inferSelect;

/** A request the caller can fix; `status` is the HTTP status to answer with. */
export class ByokRequestError extends Error {
  constructor(readonly status: 400 | 404 | 409, message: string) {
    super(message);
    this.name = "ByokRequestError";
  }
}

const activeCooldown = (value: Date | null) => value && value.getTime() > Date.now() ? value.toISOString() : null;

/** `<owner username>/<name>`: how a provider is named in the catalog, for its owner and grantees alike. */
export const byokProviderName = (ownerUsername: string, name: string) => `${ownerUsername}/${name}`;

/** A provider is named after its owner, so connecting one needs a username. */
export async function requireByokOwnerUsername(db: ByokDb, userId: string): Promise<string> {
  const [owner] = await db.select({ username: userProfiles.username }).from(userProfiles).where(eq(userProfiles.userUuid, userId)).limit(1);
  if (!owner?.username) throw new ByokRequestError(400, "Set a username before connecting a provider");
  return owner.username;
}

async function loadUsers(db: ByokDb, ids: Iterable<string>): Promise<Map<string, ByokUser>> {
  const unique = [...new Set(ids)];
  const users = new Map<string, ByokUser>();
  if (unique.length === 0) return users;
  const rows = await db
    .select({ id: userProfiles.userUuid, username: userProfiles.username, displayName: userProfiles.displayName, avatarUrl: userProfiles.avatarUrl })
    .from(userProfiles)
    .where(inArray(userProfiles.userUuid, unique));
  for (const row of rows) users.set(row.id, row);
  for (const id of unique) {
    if (!users.has(id)) users.set(id, { id, username: null, displayName: id.slice(0, 8), avatarUrl: null });
  }
  return users;
}

const HOUR_MS = 60 * 60 * 1000;

const usageWindowStart = () => {
  const day = new Date();
  day.setUTCHours(0, 0, 0, 0);
  day.setUTCDate(day.getUTCDate() - (BYOK_USAGE_WINDOW_DAYS - 1));
  return day;
};

/**
 * Usage is read from the session usage rollup, where every user's calls are
 * recorded under `<owner username>/<name>`. Calls from before the provider was
 * connected don't count.
 */
async function describeOwned(db: ByokDb, rows: ProviderRow[]): Promise<ByokProvider[]> {
  if (rows.length === 0) return [];
  const ids = rows.map((row) => row.id);
  const owners = await loadUsers(db, rows.map((row) => row.userId));
  const windowStart = usageWindowStart();
  const t = modelUsageStatsHourly;
  const catalogName = (row: ProviderRow) => {
    const username = owners.get(row.userId)?.username;
    return username ? byokProviderName(username, row.name) : null;
  };
  const usedBy = (row: ProviderRow) => {
    const name = catalogName(row);
    if (!name) return undefined;
    const connectedHour = Math.floor(row.createdAt.getTime() / HOUR_MS) * HOUR_MS;
    return and(eq(t.provider, name), gte(t.bucketStartAt, new Date(Math.max(windowStart.getTime(), connectedHour))));
  };
  const [grants, usage] = await Promise.all([
    db.select().from(byokProviderGrants).where(inArray(byokProviderGrants.providerId, ids)).orderBy(asc(byokProviderGrants.createdAt)),
    db
      .select({
        provider: sql<string>`${t.provider}`,
        userId: sql<string>`${t.userId}`,
        requests: sql<number>`sum(${t.requestCount})::int`,
        totalTokens: sql<number>`sum(${t.totalTokens})::bigint`,
      })
      .from(t)
      .where(and(eq(t.credential, "user"), ne(t.userId, ""), or(sql`false`, ...rows.map(usedBy))))
      .groupBy(t.provider, t.userId),
  ]);
  const users = await loadUsers(db, [...grants.map((grant) => grant.granteeId), ...usage.map((item) => item.userId)]);
  const user = (id: string) => users.get(id) as ByokUser;
  return rows.map((row) => ({
    name: row.name,
    kind: row.kind,
    account: row.account,
    plan: row.plan,
    status: row.status,
    error: row.error,
    cooldownUntil: activeCooldown(row.cooldownUntil),
    limits: row.limits ?? null,
    models: byokModels(row.kind, row.models),
    grants: grants
      .filter((grant) => grant.providerId === row.id)
      .map((grant): ByokGrant => ({ user: user(grant.granteeId), createdAt: grant.createdAt.toISOString() })),
    usage: usage
      .filter((item) => item.provider === catalogName(row))
      .map((item): ByokUsage => ({ user: user(item.userId), requests: Number(item.requests), totalTokens: Number(item.totalTokens) }))
      .sort((a, b) => b.totalTokens - a.totalTokens),
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  }));
}

async function listShared(db: ByokDb, userId: string) {
  return db
    .select({ provider: byokProviders, sharedAt: byokProviderGrants.createdAt, ownerUsername: userProfiles.username })
    .from(byokProviderGrants)
    .innerJoin(byokProviders, eq(byokProviders.id, byokProviderGrants.providerId))
    .innerJoin(userProfiles, eq(userProfiles.userUuid, byokProviders.userId))
    .where(and(eq(byokProviderGrants.granteeId, userId), sql`${userProfiles.username} is not null`))
    .orderBy(asc(byokProviderGrants.createdAt));
}

/** The user's own providers, with grants and usage, and the providers shared with them. */
export async function listByokProviders(db: ByokDb, userId: string): Promise<ByokProviders> {
  const [owned, shared] = await Promise.all([
    db.select().from(byokProviders).where(eq(byokProviders.userId, userId)).orderBy(asc(byokProviders.createdAt)),
    listShared(db, userId),
  ]);
  const owners = await loadUsers(db, shared.map((item) => item.provider.userId));
  return {
    providers: await describeOwned(db, owned),
    shared: shared.map(({ provider, sharedAt, ownerUsername }): ByokSharedProvider => ({
      name: byokProviderName(ownerUsername as string, provider.name),
      kind: provider.kind,
      owner: owners.get(provider.userId) as ByokUser,
      plan: provider.plan,
      status: provider.status,
      cooldownUntil: activeCooldown(provider.cooldownUntil),
      limits: provider.limits ?? null,
      models: byokModels(provider.kind, provider.models),
      sharedAt: sharedAt.toISOString(),
    })),
  };
}

/** Providers that join the user's model catalog: their own and the ones shared with them, in any status. */
export async function listByokRuntimeProviders(db: ByokDb, userId: string): Promise<ByokRuntimeProvider[]> {
  const [owned, shared] = await Promise.all([
    db
      .select({ id: byokProviders.id, name: byokProviders.name, kind: byokProviders.kind, models: byokProviders.models, ownerUsername: userProfiles.username })
      .from(byokProviders)
      .innerJoin(userProfiles, eq(userProfiles.userUuid, byokProviders.userId))
      .where(and(eq(byokProviders.userId, userId), isNotNull(userProfiles.username))),
    listShared(db, userId),
  ]);
  return [
    ...owned.map(({ ownerUsername, ...provider }) => ({ ...provider, name: byokProviderName(ownerUsername as string, provider.name) })),
    ...shared.map(({ provider, ownerUsername }) => ({
      id: provider.id,
      kind: provider.kind,
      name: byokProviderName(ownerUsername as string, provider.name),
      granteeId: userId,
      models: provider.models,
    })),
  ];
}

/**
 * Create a provider, or replace the sign-in of the same-named provider of the
 * same kind. `models` is the account's discovered models, or null when discovery failed.
 */
export async function saveByokProvider(db: ByokDb, box: ByokSecretBox, input: {
  userId: string;
  name: string;
  kind: ByokProviderKind;
  credential: OAuthCredential;
  models: string[] | null;
}): Promise<ByokProvider> {
  await requireByokOwnerUsername(db, input.userId);
  const { account, plan } = describeByokCredential(input.kind, input.credential);
  const now = new Date();
  const values = {
    account,
    plan,
    secret: box.seal(JSON.stringify(input.credential), input),
    expiresAt: new Date(input.credential.expires),
    status: "active" as const,
    error: null,
    cooldownUntil: null,
    refreshClaim: null,
    refreshClaimedAt: null,
    // A sign-in whose discovery failed may be another account: list nothing until the worker discovers it.
    models: input.models,
    modelsSyncedAt: input.models ? now : null,
    limits: null,
    limitsSyncedAt: null,
    refreshedAt: now,
    updatedAt: now,
  };
  const [row] = await db
    .insert(byokProviders)
    .values({ userId: input.userId, name: input.name, kind: input.kind, ...values })
    .onConflictDoUpdate({
      target: [byokProviders.userId, byokProviders.name],
      set: values,
      setWhere: eq(byokProviders.kind, input.kind),
    })
    .returning();
  if (!row) throw new ByokRequestError(409, `Provider name "${input.name}" is already used by another kind of provider`);
  const [provider] = await describeOwned(db, [row]);
  return provider as ByokProvider;
}

async function findOwned(db: ByokDb, userId: string, name: string) {
  const [row] = await db
    .select()
    .from(byokProviders)
    .where(and(eq(byokProviders.userId, userId), eq(byokProviders.name, name)))
    .limit(1);
  if (!row) throw new ByokRequestError(404, `Provider "${name}" not found`);
  return row;
}

/** Owner and grantees: everyone whose provider lists change with this provider. */
export async function byokProviderAudience(db: ByokDb, providerId: string): Promise<string[]> {
  const [owner] = await db.select({ userId: byokProviders.userId }).from(byokProviders).where(eq(byokProviders.id, providerId)).limit(1);
  const grantees = await db.select({ id: byokProviderGrants.granteeId }).from(byokProviderGrants).where(eq(byokProviderGrants.providerId, providerId));
  return [...(owner ? [owner.userId] : []), ...grantees.map((grantee) => grantee.id)];
}

/** Delete a provider with its grants. Returns the users whose lists changed. */
export async function deleteByokProvider(db: ByokDb, userId: string, name: string): Promise<string[]> {
  const row = await findOwned(db, userId, name);
  const audience = await byokProviderAudience(db, row.id);
  await db.transaction(async (tx) => {
    await tx.delete(byokProviderGrants).where(eq(byokProviderGrants.providerId, row.id));
    await tx.delete(byokProviders).where(eq(byokProviders.id, row.id));
  });
  return audience;
}

/** Share a provider with a user by username. Sharing again is a no-op. */
export async function grantByokProvider(db: ByokDb, input: { ownerId: string; name: string; username: string }): Promise<{ granteeId: string; providerId: string; catalogName: string; created: boolean }> {
  const row = await findOwned(db, input.ownerId, input.name);
  const [owner] = await db.select({ username: userProfiles.username }).from(userProfiles).where(eq(userProfiles.userUuid, input.ownerId)).limit(1);
  if (!owner?.username) throw new ByokRequestError(400, "Set a username before sharing a provider");
  const username = input.username.trim().replace(/^@/, "").toLowerCase();
  const [grantee] = await db
    .select({ id: userProfiles.userUuid })
    .from(userProfiles)
    .where(sql`lower(${userProfiles.username}) = ${username}`)
    .limit(1);
  if (!grantee) throw new ByokRequestError(404, `User @${username} not found`);
  if (grantee.id === input.ownerId) throw new ByokRequestError(400, "A provider cannot be shared with its owner");
  const inserted = await db
    .insert(byokProviderGrants)
    .values({ providerId: row.id, granteeId: grantee.id })
    .onConflictDoNothing()
    .returning({ granteeId: byokProviderGrants.granteeId });
  return { granteeId: grantee.id, providerId: row.id, catalogName: byokProviderName(owner.username, row.name), created: inserted.length > 0 };
}

/** Stop sharing a provider with a user. */
export async function revokeByokGrant(db: ByokDb, input: { ownerId: string; name: string; granteeId: string }): Promise<void> {
  const row = await findOwned(db, input.ownerId, input.name);
  const removed = await db
    .delete(byokProviderGrants)
    .where(and(eq(byokProviderGrants.providerId, row.id), eq(byokProviderGrants.granteeId, input.granteeId)))
    .returning({ granteeId: byokProviderGrants.granteeId });
  if (removed.length === 0) throw new ByokRequestError(404, `Provider "${input.name}" is not shared with that user`);
}

/** A grantee removes a provider shared with them. Returns the owner, whose grant list changed. */
export async function leaveByokProvider(db: ByokDb, input: { userId: string; name: string }): Promise<{ ownerId: string }> {
  const shared = (await listShared(db, input.userId)).find((item) => byokProviderName(item.ownerUsername as string, item.provider.name) === input.name);
  if (!shared) throw new ByokRequestError(404, `No provider named "${input.name}" is shared with you`);
  await db
    .delete(byokProviderGrants)
    .where(and(eq(byokProviderGrants.providerId, shared.provider.id), eq(byokProviderGrants.granteeId, input.userId)));
  return { ownerId: shared.provider.userId };
}

/** A page of due providers in ID order, after the `after` ID, so a sweep visits each once even when some keep failing. */
type DuePage = { limit: number; after?: string };

/** Active providers whose access token expires before `before`. */
export async function listByokProvidersDueForRefresh(db: ByokDb, before: Date, page: DuePage): Promise<ByokRuntimeProvider[]> {
  return db
    .select({ id: byokProviders.id, name: byokProviders.name, kind: byokProviders.kind })
    .from(byokProviders)
    .where(and(
      eq(byokProviders.status, "active"),
      lt(byokProviders.expiresAt, before),
      page.after ? gt(byokProviders.id, page.after) : undefined,
    ))
    .orderBy(asc(byokProviders.id))
    .limit(page.limit);
}

/** Active providers whose models were last discovered before `before`, or never. */
export async function listByokProvidersDueForModelSync(db: ByokDb, before: Date, page: DuePage): Promise<ByokRuntimeProvider[]> {
  return db
    .select({ id: byokProviders.id, name: byokProviders.name, kind: byokProviders.kind })
    .from(byokProviders)
    .where(and(
      eq(byokProviders.status, "active"),
      or(isNull(byokProviders.modelsSyncedAt), lt(byokProviders.modelsSyncedAt, before)),
      page.after ? gt(byokProviders.id, page.after) : undefined,
    ))
    .orderBy(asc(byokProviders.id))
    .limit(page.limit);
}

/** Store a provider's discovered models. Returns whether the list changed. */
export async function saveByokModels(db: ByokDb, providerId: string, models: string[]): Promise<boolean> {
  const [row] = await db
    .select({ same: sql<boolean>`${byokProviders.models} is not distinct from ${JSON.stringify(models)}::jsonb` })
    .from(byokProviders)
    .where(eq(byokProviders.id, providerId))
    .limit(1);
  if (!row) return false;
  await db.update(byokProviders).set({ models, modelsSyncedAt: sql`now()` }).where(eq(byokProviders.id, providerId));
  return !row.same;
}
