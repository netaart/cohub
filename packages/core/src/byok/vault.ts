import { createHash } from "node:crypto";
import { and, eq, isNull, sql } from "drizzle-orm";
import { byokProviderGrants, byokProviders } from "@cohub/db";
import {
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

const UNKNOWN_REFRESH_OUTCOME = "A token refresh did not report back, so the refresh token may already be used. Sign in again.";

function parseCredential(text: string): OAuthCredential {
  const value = JSON.parse(text) as Partial<OAuthCredential>;
  if (value?.type !== "oauth" || typeof value.access !== "string" || typeof value.refresh !== "string" || typeof value.expires !== "number") {
    throw new Error("Invalid BYOK credential");
  }
  return value as OAuthCredential;
}

const grantHash = (refreshToken: string) => createHash("sha256").update(refreshToken).digest("hex");
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** The provider row, if the reader still owns it or is still granted it. */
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
  if (row?.status === "needs_reauth") throw ByokUnavailableError.signInRequired(provider);
  return row;
}

/**
 * Credential access for one process. Refreshes follow CLIProxyAPI's refresh
 * journal: a claim on the refresh token is committed before it is sent, so no
 * process sends it twice, and a refresh whose outcome is unknown is never retried.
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
  const requireSignIn = async (provider: ByokRuntimeProvider, error: string) => {
    const rows = await db
      .update(byokProviders)
      .set({ status: "needs_reauth", error: error.slice(0, 1000), refreshClaim: null, refreshClaimedAt: null, updatedAt: sql`now()` })
      .where(and(eq(byokProviders.id, provider.id), eq(byokProviders.status, "active")))
      .returning({ id: byokProviders.id });
    if (rows.length > 0) changed(provider.id);
  };
  const release = (provider: ByokRuntimeProvider, claim: string) => db
    .update(byokProviders)
    .set({ refreshClaim: null, refreshClaimedAt: null })
    .where(and(eq(byokProviders.id, provider.id), eq(byokProviders.refreshClaim, claim)));

  return {
    async read(provider) {
      const row = await loadAccessible(db, provider);
      if (!row) return undefined;
      if (row.cooldownUntil && row.cooldownUntil.getTime() > Date.now()) throw ByokUnavailableError.coolingDown(provider, row.cooldownUntil);
      return open(row);
    },
    async modify(provider, fn) {
      for (;;) {
        const row = await loadAccessible(db, provider);
        if (!row) return undefined;
        if (row.refreshClaim) {
          // Another process is refreshing; wait for its result unless it went silent.
          if (Date.now() - (row.refreshClaimedAt?.getTime() ?? 0) > BYOK_REFRESH_CLAIM_STALE_MS) {
            await requireSignIn(provider, UNKNOWN_REFRESH_OUTCOME);
            throw ByokUnavailableError.signInRequired(provider);
          }
          await sleep(CLAIM_POLL_MS);
          continue;
        }
        const current = open(row);
        const claim = grantHash(current.refresh);
        const claimed = await db
          .update(byokProviders)
          .set({ refreshClaim: claim, refreshClaimedAt: sql`now()` })
          .where(and(eq(byokProviders.id, provider.id), isNull(byokProviders.refreshClaim), eq(byokProviders.secret, row.secret)))
          .returning({ id: byokProviders.id });
        if (claimed.length === 0) continue;

        let next: OAuthCredential | undefined;
        try {
          next = await fn(current);
        } catch (error) {
          const refresh = findCause(error, ByokRefreshError);
          // Anything the refresh did not classify failed before it sent the token.
          if (!refresh || refresh.outcome === "pre-send") await release(provider, claim);
          else await requireSignIn(provider, refresh.message);
          throw error;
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
