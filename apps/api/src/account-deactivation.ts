import { billingOperations } from "@cohub/billing";
import {
  accessPolicies,
  apps,
  byokProviders,
  cronJobs,
  pushTargets,
  spaceEnv,
  sessionTurns,
  spaceInvitations,
  spaceSandboxes,
  taskRuns,
  spaceSessions,
  spaces,
  userConnections,
  userProfiles,
  type AccountDeactivationChanges,
  type AccountDeactivationRecord,
} from "@cohub/db";
import { normalizeSpaceEnv } from "@cohub/core/space-env";
import { and, eq, inArray, isNotNull, isNull, or, sql } from "drizzle-orm";
import { LRUCache } from "lru-cache";
import { syncListeners } from "./channel-listeners.js";
import { db } from "./db/index.js";
import { revokeAppBrowserSessions } from "./lib/app-browser-epoch.js";
import { suspendLogtoUser } from "./logto-management.js";
import { announceClosedMachines, closeUserMachines, reconnectUserMachines } from "./machines.js";
import { enqueueSandboxIdleCheck } from "./sandbox-idle-scheduler.js";
import { deleteSpaceEnvCache, enqueueSessionAbort } from "./space-sessions.js";
import { disableCronJob } from "./tasks.js";
import { fallbackPublicUserProfile } from "./user-profiles.js";

const ACCOUNT_DEACTIVATION_ACTOR = "system:account-deactivation";

class AccountDeactivationError extends Error {
  override name = "AccountDeactivationError";
}

export type AccountDeactivationResult = {
  userUuid: string;
  dryRun: boolean;
  resumed: boolean;
  changes: AccountDeactivationChanges;
  subscriptions: Awaited<ReturnType<typeof closeSubscriptions>>;
  cancelledTurns: number;
  abortedTurns: number;
  logto: "suspended" | "already_suspended" | "unbound" | "skipped";
};

type Transaction = Parameters<Parameters<typeof db.transaction>[0]>[0];

class DryRunRollback extends Error {
  constructor(readonly closed: ClosedAccount) {
    super("dry run");
  }
}

type ClosedAccount = {
  record: AccountDeactivationRecord;
  changes: AccountDeactivationChanges;
  resumed: boolean;
  machines: Awaited<ReturnType<typeof closeUserMachines>>;
};

const deactivatedCache = new LRUCache<string, boolean>({
  max: 10_000,
  ttl: 60_000,
  fetchMethod: async (userUuid) => {
    const [row] = await db.select({ deactivatedAt: userProfiles.deactivatedAt }).from(userProfiles)
      .where(eq(userProfiles.userUuid, userUuid)).limit(1);
    return Boolean(row?.deactivatedAt);
  },
});

export async function isAccountDeactivated(userUuid: string): Promise<boolean> {
  return (await deactivatedCache.fetch(userUuid)) ?? false;
}

export async function deactivateAccount(input: {
  userUuid: string;
  reason: string;
  operator: string;
  dryRun?: boolean;
}): Promise<AccountDeactivationResult> {
  const reason = input.reason.trim();
  const operator = input.operator.trim();
  if (!reason) throw new AccountDeactivationError("A reason is required");
  if (!operator) throw new AccountDeactivationError("An operator is required");

  let closed: ClosedAccount;
  try {
    closed = await db.transaction(async (tx) => {
      const result = await closeAccount(tx, { userUuid: input.userUuid, reason, operator });
      if (input.dryRun) throw new DryRunRollback(result);
      return result;
    });
  } catch (error) {
    if (error instanceof DryRunRollback) {
      const subscriptions = await closeSubscriptions(input.userUuid, true);
      return { userUuid: input.userUuid, dryRun: true, resumed: error.closed.resumed, changes: error.closed.changes, subscriptions, cancelledTurns: 0, abortedTurns: 0, logto: "skipped" };
    }
    throw error;
  }
  deactivatedCache.set(input.userUuid, true);

  const { record, changes, resumed, machines } = closed;
  await revokeAppBrowserSessions(input.userUuid);
  await reconnectUserMachines(input.userUuid);
  await announceClosedMachines(machines);
  for (const cronJobId of record.changes.cronJobs) await disableCronJob(cronJobId);
  const connectionIds = record.changes.connections.map((connection) => connection.id);
  if (connectionIds.length > 0) {
    const listeners = await syncListeners(connectionIds);
    if (listeners.failed > 0) throw new AccountDeactivationError(`${listeners.failed} channel listener(s) did not stop; run again to retry`);
  }
  const { cancelledTurns, abortedTurns } = await stopTurns(input.userUuid);
  const logto = await suspendLogto(input.userUuid, record);
  if (logto === "suspended") await markDeactivation(input.userUuid, "logtoSuspendedAt");

  const subscriptions = await closeSubscriptions(input.userUuid, false);
  for (const spaceId of record.changes.neverSandboxSpaceIds ?? []) await enqueueSandboxIdleCheck(spaceId, 0);
  const ownedSpaces = await db.select({ id: spaces.id }).from(spaces).where(eq(spaces.userUuid, input.userUuid));
  await deleteSpaceEnvCache(ownedSpaces.map((space) => space.id));

  await markDeactivation(input.userUuid, "completedAt");
  return { userUuid: input.userUuid, dryRun: false, resumed, changes, subscriptions, cancelledTurns, abortedTurns, logto };
}

async function markDeactivation(userUuid: string, field: "logtoSuspendedAt" | "completedAt") {
  await db.update(userProfiles).set({
    deactivation: sql`${userProfiles.deactivation} || ${JSON.stringify({ [field]: new Date().toISOString() })}::jsonb`,
  }).where(eq(userProfiles.userUuid, userUuid));
}

async function closeSubscriptions(userId: string, dryRun: boolean) {
  if (!billingOperations.status.configured) return "billing_disabled" as const;
  const autoRenew: string[] = [];
  const checkouts: string[] = [];
  const manualReview: string[] = [];
  let page: number | null = 1;
  do {
    const history = await billingOperations.listSubscriptions({ userId, page, createCustomer: false });
    for (const { id, actions, renewalRecovery, status, cancelAtPeriodEnd } of history.items) {
      if (actions.canCancelCheckout) checkouts.push(id);
      else if (renewalRecovery?.state === "closing" || cancelAtPeriodEnd) continue;
      else if (actions.canCancelAutoRenew) autoRenew.push(id);
      else if (status === "active" || status === "trialing" || status === "past_due") manualReview.push(id);
    }
    page = history.pagination.nextPage;
  } while (page !== null);

  if (!dryRun) {
    for (const subscriptionId of autoRenew) await billingOperations.cancelSubscriptionAutoRenew({ userId, subscriptionId });
    for (const subscriptionId of checkouts) await billingOperations.cancelSubscriptionCheckout({ userId, subscriptionId });
  }
  return { autoRenew, checkouts, manualReview };
}

async function closeAccount(tx: Transaction, input: { userUuid: string; reason: string; operator: string }): Promise<ClosedAccount> {
  const [profile] = await tx.select().from(userProfiles).where(eq(userProfiles.userUuid, input.userUuid)).for("update").limit(1);
  if (!profile) throw new AccountDeactivationError(`No Cohub profile for user ${input.userUuid}`);

  const now = new Date();
  const ownedSpaceIds = tx.select({ id: spaces.id }).from(spaces).where(eq(spaces.userUuid, input.userUuid));
  const ownedSessionIds = tx.select({ id: spaceSessions.id }).from(spaceSessions).where(inArray(spaceSessions.spaceId, ownedSpaceIds));

  const policies = await tx.select({
    id: accessPolicies.id,
    resourceType: accessPolicies.resourceType,
    resourceId: accessPolicies.resourceId,
    signedInUserRole: accessPolicies.signedInUserRole,
    anonymousUserRole: accessPolicies.anonymousUserRole,
  }).from(accessPolicies)
    .where(and(
      or(
        and(eq(accessPolicies.resourceType, "space"), inArray(accessPolicies.resourceId, ownedSpaceIds)),
        and(eq(accessPolicies.resourceType, "session"), inArray(accessPolicies.resourceId, ownedSessionIds)),
      ),
      or(isNotNull(accessPolicies.signedInUserRole), isNotNull(accessPolicies.anonymousUserRole)),
    ))
    .for("update");
  if (policies.length > 0) {
    await tx.update(accessPolicies).set({ signedInUserRole: null, anonymousUserRole: null, updatedBy: ACCOUNT_DEACTIVATION_ACTOR, updatedAt: now })
      .where(inArray(accessPolicies.id, policies.map((policy) => policy.id)));
  }

  const sandboxes = await tx.update(spaces).set({
    meta: sql`${spaces.meta} #- '{config,sandbox,autoDestroy}'`,
    updatedAt: now,
  }).where(and(
    eq(spaces.userUuid, input.userUuid),
    sql`${spaces.meta} #>> '{config,sandbox,autoDestroy,mode}' = 'never'`,
    sql`${spaces.meta} #>> '{config,sandbox,provider}' is distinct from 'local'`,
    sql`not exists (select 1 from ${spaceSandboxes} where ${spaceSandboxes.spaceId} = ${spaces.id} and ${spaceSandboxes.provider} = 'local')`,
  )).returning({ id: spaces.id });

  const publicApps = await tx.update(apps).set({ visibility: "space", updatedAt: now })
    .where(and(inArray(apps.spaceId, ownedSpaceIds), eq(apps.visibility, "public")))
    .returning({ id: apps.id });

  const cron = await tx.update(cronJobs).set({ enabled: false, updatedAt: now })
    .where(and(eq(cronJobs.userUuid, input.userUuid), eq(cronJobs.enabled, true), isNull(cronJobs.deletedAt)))
    .returning({ id: cronJobs.id });

  const connections = await tx.update(userConnections).set({ status: "needs_reauth", updatedAt: now })
    .where(and(eq(userConnections.userId, input.userUuid), eq(userConnections.status, "active")))
    .returning({ id: userConnections.id });

  // A needs_reauth provider still serves its access token until it expires; drop the claim so a refresh cannot revive it.
  const byok = await tx.select({ id: byokProviders.id, status: byokProviders.status, expiresAt: byokProviders.expiresAt }).from(byokProviders)
    .where(and(eq(byokProviders.userId, input.userUuid), or(eq(byokProviders.status, "active"), sql`${byokProviders.expiresAt} > now()`)))
    .for("update");
  if (byok.length > 0) {
    await tx.update(byokProviders).set({
      status: "needs_reauth",
      expiresAt: sql`least(${byokProviders.expiresAt}, now())`,
      refreshClaim: null,
      refreshClaimedAt: null,
      updatedAt: now,
    }).where(inArray(byokProviders.id, byok.map((provider) => provider.id)));
  }

  const push = await tx.update(pushTargets).set({ disabledAt: now })
    .where(and(eq(pushTargets.userId, input.userUuid), isNull(pushTargets.disabledAt)))
    .returning({ id: pushTargets.id });

  const invitations = await tx.update(spaceInvitations).set({ revokedAt: now, revokedBy: ACCOUNT_DEACTIVATION_ACTOR, updatedAt: now })
    .where(and(inArray(spaceInvitations.spaceId, ownedSpaceIds), isNull(spaceInvitations.revokedAt)))
    .returning({ id: spaceInvitations.id });

  const machines = await closeUserMachines(tx, input.userUuid);
  const erasedEnv = await eraseOwnedSpaceEnv(tx, input.userUuid, now);

  const changes: AccountDeactivationChanges = {
    accessPolicies: policies.map(({ id: _id, ...policy }) => policy),
    apps: publicApps.map((app) => ({ id: app.id, visibility: "public" })),
    cronJobs: cron.map((job) => job.id),
    connections: connections.map((connection) => ({ id: connection.id, status: "active" })),
    byokProviders: byok.map((provider) => ({ id: provider.id, status: provider.status, expiresAt: provider.expiresAt.toISOString() })),
    pushTargets: push.map((target) => target.id),
    neverSandboxSpaceIds: sandboxes.map((space) => space.id),
    spaceInvitations: invitations.map((invitation) => invitation.id),
    spaceEnv: erasedEnv,
  };

  if (profile.deactivatedAt && profile.deactivation) {
    const record = { ...profile.deactivation, changes: mergeChanges(profile.deactivation.changes, changes), completedAt: null };
    await tx.update(userProfiles).set({ deactivation: record, updatedAt: now }).where(eq(userProfiles.userUuid, input.userUuid));
    return { record, changes, resumed: true, machines };
  }

  const { deactivation: _deactivation, deactivatedAt: _deactivatedAt, ...snapshot } = profile;
  const record: AccountDeactivationRecord = {
    reason: input.reason,
    operator: input.operator,
    profile: JSON.parse(JSON.stringify(snapshot)) as Record<string, unknown>,
    changes,
    logtoSuspendedAt: null,
    completedAt: null,
  };

  await tx.update(userProfiles).set({
    username: null,
    displayName: fallbackPublicUserProfile(input.userUuid).displayName,
    avatarUrl: null,
    email: null,
    locale: null,
    source: {},
    deactivatedAt: now,
    deactivation: record,
    updatedAt: now,
  }).where(eq(userProfiles.userUuid, input.userUuid));

  return { record, changes, resumed: false, machines };
}

function mergeChanges(earlier: AccountDeactivationChanges, latest: AccountDeactivationChanges): AccountDeactivationChanges {
  return {
    accessPolicies: [...earlier.accessPolicies, ...latest.accessPolicies],
    apps: [...earlier.apps, ...latest.apps],
    cronJobs: [...earlier.cronJobs, ...latest.cronJobs],
    connections: [...earlier.connections, ...latest.connections],
    byokProviders: [...earlier.byokProviders, ...latest.byokProviders],
    pushTargets: [...earlier.pushTargets, ...latest.pushTargets],
    neverSandboxSpaceIds: [...new Set([...(earlier.neverSandboxSpaceIds ?? []), ...(latest.neverSandboxSpaceIds ?? [])])],
    spaceInvitations: [...earlier.spaceInvitations, ...latest.spaceInvitations],
    spaceEnv: [...(earlier.spaceEnv ?? []), ...(latest.spaceEnv ?? [])],
  };
}

async function eraseOwnedSpaceEnv(tx: Transaction, userUuid: string, now: Date): Promise<NonNullable<AccountDeactivationChanges["spaceEnv"]>> {
  const owned = await tx.select({ id: spaces.id, extraEnv: sql<unknown>`${spaces.meta}->'extraEnv'` }).from(spaces)
    .where(eq(spaces.userUuid, userUuid))
    .for("update");
  if (owned.length === 0) return [];
  const ownedIds = owned.map((space) => space.id);
  const rows = await tx.delete(spaceEnv).where(inArray(spaceEnv.spaceId, ownedIds))
    .returning({ spaceId: spaceEnv.spaceId, name: spaceEnv.name });
  const legacy = owned.filter((space) => space.extraEnv !== null);
  if (legacy.length > 0) {
    await tx.update(spaces).set({ meta: sql`${spaces.meta} - 'extraEnv'`, updatedAt: now })
      .where(inArray(spaces.id, legacy.map((space) => space.id)));
  }

  const erased = new Map(rows.map((row) => [`${row.spaceId}/${row.name}`, row]));
  for (const space of legacy) {
    for (const { name } of normalizeSpaceEnv(space.extraEnv)) erased.set(`${space.id}/${name}`, { spaceId: space.id, name });
  }
  return [...erased.values()];
}

async function stopTurns(userUuid: string): Promise<{ cancelledTurns: number; abortedTurns: number }> {
  const now = new Date();
  const cancelled = await db.update(sessionTurns).set({ status: "cancelled", stopReason: "account_deactivated", completedAt: now, updatedAt: now })
    .where(and(eq(sessionTurns.userUuid, userUuid), eq(sessionTurns.status, "queued")))
    .returning({ id: sessionTurns.id });
  const generations = await db.select({ id: taskRuns.id }).from(taskRuns)
    .innerJoin(sessionTurns, eq(sessionTurns.id, taskRuns.turnId))
    .where(and(
      eq(sessionTurns.userUuid, userUuid),
      eq(sessionTurns.executionKind, "direct_generation"),
      eq(sessionTurns.stopReason, "account_deactivated"),
    ));
  if (generations.length > 0) {
    // Imported lazily to avoid the wallet-billing import cycle.
    const { releaseCancelledGeneration } = await import("./generation-billing.js");
    for (const task of generations) await releaseCancelledGeneration(task.id);
  }

  const running = await db.select({ id: sessionTurns.id, sessionId: sessionTurns.sessionId }).from(sessionTurns)
    .where(and(
      eq(sessionTurns.userUuid, userUuid),
      eq(sessionTurns.executionKind, "agent"),
      inArray(sessionTurns.status, ["running", "abort_requested", "suspended"]),
    ));
  for (const turn of running) {
    await enqueueSessionAbort({ sessionId: turn.sessionId, turnId: turn.id, actorUserId: null });
  }
  return { cancelledTurns: cancelled.length, abortedTurns: running.length };
}

async function suspendLogto(userUuid: string, record: AccountDeactivationRecord): Promise<AccountDeactivationResult["logto"]> {
  if (record.logtoSuspendedAt) return "already_suspended";
  const logtoUserId = typeof record.profile.logtoUserId === "string" ? record.profile.logtoUserId.trim() : "";
  if (!logtoUserId || logtoUserId === userUuid) return "unbound";
  await suspendLogtoUser(logtoUserId);
  return "suspended";
}
