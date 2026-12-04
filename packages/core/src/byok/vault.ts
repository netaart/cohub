import { createHash } from "node:crypto";
import { and, eq, isNull, sql } from "drizzle-orm";
import { byokProviderGrants, byokProviders } from "@cohub/db";
import {
  byokOAuth,
  ByokRefreshError,
  ByokUnavailableError,
  describeByokCredential,
  findCause,
  type ByokRuntimeProvider,
  type ByokVault,
  type OAuthCredential,
} from "@cohub/model-runtime/byok";
import type { ByokSecretBox } from "./crypto.js";
import { byokProviderAudience, type ByokDb } from "./store.js";

type ProviderRow = typeof byokProviders.$inferSelect;

/** A refresh claim older than this lost its process or its response; see `ByokRefreshError`. */
export const BYOK_REFRESH_CLAIM_STALE_MS = 60_000;
const CLAIM_POLL_MS = 250;
const REFRESH_TIMEOUT_MS = 15_000;

const UNKNOWN_REFRESH_OUTCOME = "A token refresh did not report back, so the refresh token may already be used. Sign in again.";
const REJECTED_AFTER_REFRESH = "ChatGPT rejected the access token again right after it was refreshed. Sign in again.";
/** A token rejected this soon after a 401 made us refresh it won't be helped by another refresh. */
const RECOVERY_WINDOW_MS = 10 * 60 * 1000;

/** Set on a credential refreshed because its predecessor got a 401; with `refreshed_at` it bounds the recovery window. */
type RecoveredCredential = OAuthCredential & { recoveredFrom401?: true };

function parseCredential(text: string): OAuthCredential {
  const value = JSON.parse(text) as Partial<OAuthCredential>;
  if (value?.type !== "oauth" || typeof value.access !== "string" || typeof value.refresh !== "string" || typeof value.expires !== "number") {
    throw new Error("Invalid BYOK credential");
  }
  return value as OAuthCredential;
}

const grantHash = (refreshToken: string) => createHash("sha256").update(refreshToken).digest("hex");
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * The provider row, if the reader still owns it or is still granted it. A
 * provider that needs a new sign-in still serves its access token until
 * `expires_at`, like CLIProxyAPI after a refresh with an unknown outcome; a
 * rejected refresh or access token sets `expires_at` to the time it was rejected.
 */
async function loadAccessible(db: ByokDb, provider: ByokRuntimeProvider): Promise<ProviderRow | undefined> {
  const [row] = await db.select().from(byokProviders).where(eq(byokProviders.id, provider.id)).limit(1);
  if (provider.granteeId) {
    const [grant] = row
      ? await db
        .select({ id: byokProviderGrants.granteeId })
        .from(byokProviderGrants)
        .where(and(eq(byokProviderGrants.providerId, provider.id), eq(byokProviderGrants.granteeId, provider.granteeId)))
        .limit(1)
      : [];
    if (!grant) throw ByokUnavailableError.revoked(provider);
  }
  if (row?.status === "needs_reauth" && row.expiresAt.getTime() <= Date.now()) throw ByokUnavailableError.signInRequired(provider);
  return row;
}

/**
 * Credential access for one process. Refreshes follow CLIProxyAPI's refresh
 * journal: a claim on the refresh token is committed before it is sent, so no
 * process sends it twice, and a refresh whose outcome is unknown is never retried.
 * A rejected refresh stops the provider at once; after an unknown outcome its
 * access token keeps serving until it expires.
 * `onChanged` receives the users whose provider lists changed when a provider
 * needs a new sign-in or hits its usage limit.
 */
export function createByokVault(db: ByokDb, box: ByokSecretBox, options: {
  onChanged?: (userIds: string[]) => void;
} = {}): ByokVault {
  const open = (row: ProviderRow) => parseCredential(box.open(row.secret, row));
  const changed = (providerId: string) => {
    if (!options.onChanged) return;
    void byokProviderAudience(db, providerId).then(options.onChanged, () => undefined);
  };
  /** Only if the row still holds what the caller observed: `secret`, and `claim` when it held one. */
  const requireSignIn = async (provider: ByokRuntimeProvider, error: string, accessRejected: boolean, observed: { secret: string; claim: string | null }) => {
    const rows = await db
      .update(byokProviders)
      .set({
        status: "needs_reauth",
        error: error.slice(0, 1000),
        refreshClaim: null,
        refreshClaimedAt: null,
        ...(accessRejected ? { expiresAt: sql`least(${byokProviders.expiresAt}, now())` } : {}),
        updatedAt: sql`now()`,
      })
      .where(and(
        eq(byokProviders.id, provider.id),
        eq(byokProviders.status, "active"),
        eq(byokProviders.secret, observed.secret),
        observed.claim ? eq(byokProviders.refreshClaim, observed.claim) : undefined,
      ))
      .returning({ id: byokProviders.id });
    if (rows.length > 0) changed(provider.id);
  };
  const release = (provider: ByokRuntimeProvider, claim: string) => db
    .update(byokProviders)
    .set({ refreshClaim: null, refreshClaimedAt: null })
    .where(and(eq(byokProviders.id, provider.id), eq(byokProviders.refreshClaim, claim)));

  const modify: ByokVault["modify"] = async (provider, fn) => {
    for (;;) {
      const row = await loadAccessible(db, provider);
      if (!row) return undefined;
      // No more refreshes; loadAccessible already refused an expired token.
      if (row.status === "needs_reauth") return open(row);
      if (row.refreshClaim) {
        // Another process is refreshing; wait for its result unless it went silent.
        if (Date.now() - (row.refreshClaimedAt?.getTime() ?? 0) > BYOK_REFRESH_CLAIM_STALE_MS) {
          await requireSignIn(provider, UNKNOWN_REFRESH_OUTCOME, false, { secret: row.secret, claim: row.refreshClaim });
          continue;
        }
        await sleep(CLAIM_POLL_MS);
        continue;
      }
      const current = open(row);
      const claim = grantHash(current.refresh);
      const claimed = await db
        .update(byokProviders)
        .set({ refreshClaim: claim, refreshClaimedAt: sql`now()` })
        .where(and(
          eq(byokProviders.id, provider.id),
          eq(byokProviders.status, "active"),
          isNull(byokProviders.refreshClaim),
          eq(byokProviders.secret, row.secret),
        ))
        .returning({ id: byokProviders.id });
      if (claimed.length === 0) continue;

      let next: OAuthCredential | undefined;
      try {
        next = await fn(current);
      } catch (error) {
        const refresh = findCause(error, ByokRefreshError);
        // Anything the refresh did not classify failed before it sent the token.
        if (!refresh || refresh.outcome === "pre-send") {
          await release(provider, claim);
          throw error;
        }
        await requireSignIn(provider, refresh.message, refresh.outcome === "rejected", { secret: row.secret, claim });
        if (refresh.outcome === "rejected") throw error;
        // Unknown: read again, which serves the access token while it lasts.
        continue;
      }
      if (!next) {
        await release(provider, claim);
        return current;
      }
      const { account, plan } = describeByokCredential(row.kind, next);
      const now = new Date();
      await db.update(byokProviders).set({
        secret: box.seal(JSON.stringify(next), row),
        expiresAt: new Date(next.expires),
        account: account ?? row.account,
        plan: plan ?? row.plan,
        error: null,
        refreshClaim: null,
        refreshClaimedAt: null,
        refreshedAt: now,
        updatedAt: now,
      }).where(and(eq(byokProviders.id, provider.id), eq(byokProviders.refreshClaim, claim)));
      return next;
    }
  };

  return {
    modify,
    async read(provider, options) {
      const row = await loadAccessible(db, provider);
      if (!row) return undefined;
      if (!options?.duringCooldown && row.cooldownUntil && row.cooldownUntil.getTime() > Date.now()) throw ByokUnavailableError.coolingDown(provider, row.cooldownUntil);
      return open(row);
    },
    async rejectAccess(provider, accessToken) {
      const [row] = await db.select().from(byokProviders).where(eq(byokProviders.id, provider.id)).limit(1);
      if (!row) return;
      const rejected = open(row) as RecoveredCredential;
      if (rejected.access !== accessToken) return;
      // Like CLIProxyAPI: refresh once while the refresh token is usable, then
      // stop serving the rejected token if no new one replaced it.
      const recovering = rejected.recoveredFrom401 && row.refreshedAt && Date.now() - row.refreshedAt.getTime() < RECOVERY_WINDOW_MS;
      if (row.status === "active" && recovering) {
        await requireSignIn(provider, REJECTED_AFTER_REFRESH, true, { secret: row.secret, claim: null });
        return;
      }
      if (row.status === "active") {
        const refresh = async (current: OAuthCredential): Promise<RecoveredCredential | undefined> => current.access === accessToken
          ? { ...await byokOAuth(row.kind).refresh(current, AbortSignal.timeout(REFRESH_TIMEOUT_MS)), recoveredFrom401: true }
          : undefined;
        const next = await modify(provider, refresh).catch(() => undefined);
        if (next && next.access !== accessToken) return;
      }
      const rows = await db
        .update(byokProviders)
        .set({ expiresAt: sql`least(${byokProviders.expiresAt}, now())`, updatedAt: sql`now()` })
        .where(and(eq(byokProviders.id, provider.id), eq(byokProviders.status, "needs_reauth"), eq(byokProviders.secret, row.secret)))
        .returning({ id: byokProviders.id });
      if (rows.length > 0) changed(provider.id);
    },
    async setCooldown(provider, until) {
      const rows = await db
        .update(byokProviders)
        .set({ cooldownUntil: until, updatedAt: sql`now()` })
        .where(and(
          eq(byokProviders.id, provider.id),
          sql`(${byokProviders.cooldownUntil} is null or ${byokProviders.cooldownUntil} < ${until.toISOString()})`,
        ))
        .returning({ id: byokProviders.id });
      if (rows.length > 0) changed(provider.id);
    },
  };
}
