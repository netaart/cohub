import { and, eq, sql } from "drizzle-orm";
import { byokProviderGrants, byokProviders } from "@cohub/db";
import {
  ByokUnavailableError,
  describeByokCredential,
  type ByokRuntimeProvider,
  type ByokVault,
  type OAuthCredential,
} from "@cohub/model-runtime/byok";
import type { ByokSecretBox } from "./crypto.js";
import { byokProviderAudience, type ByokDb } from "./store.js";

type ProviderRow = typeof byokProviders.$inferSelect;
type Executor = ByokDb | Parameters<Parameters<ByokDb["transaction"]>[0]>[0];

function parseCredential(text: string): OAuthCredential {
  const value = JSON.parse(text) as Partial<OAuthCredential>;
  if (value?.type !== "oauth" || typeof value.access !== "string" || typeof value.refresh !== "string" || typeof value.expires !== "number") {
    throw new Error("Invalid BYOK credential");
  }
  return value as OAuthCredential;
}

/** The provider row, if the reader still owns it or is still granted it. */
async function loadAccessible(db: Executor, provider: ByokRuntimeProvider, lock: boolean): Promise<ProviderRow | undefined> {
  const query = db.select().from(byokProviders).where(eq(byokProviders.id, provider.id)).limit(1);
  const [row] = lock ? await query.for("update") : await query;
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
 * Row-locked credential access for one process. `onChanged` receives the users
 * whose provider lists changed when a provider needs a new sign-in or hits its usage limit.
 */
export function createByokVault(db: ByokDb, box: ByokSecretBox, options: {
  onChanged?: (userIds: string[]) => void;
} = {}): ByokVault {
  const open = (row: ProviderRow) => parseCredential(box.open(row.secret, row));
  const changed = (providerId: string) => {
    if (!options.onChanged) return;
    void byokProviderAudience(db, providerId).then(options.onChanged, () => undefined);
  };
  return {
    async read(provider) {
      const row = await loadAccessible(db, provider, false);
      if (!row) return undefined;
      if (row.cooldownUntil && row.cooldownUntil.getTime() > Date.now()) throw ByokUnavailableError.coolingDown(provider, row.cooldownUntil);
      return open(row);
    },
    async modify(provider, fn) {
      return db.transaction(async (tx) => {
        const row = await loadAccessible(tx, provider, true);
        if (!row) return undefined;
        const current = open(row);
        const next = await fn(current);
        if (!next) return current;
        const { account, plan } = describeByokCredential(row.kind, next);
        const now = new Date();
        await tx.update(byokProviders).set({
          secret: box.seal(JSON.stringify(next), row),
          expiresAt: new Date(next.expires),
          account: account ?? row.account,
          plan: plan ?? row.plan,
          error: null,
          refreshedAt: now,
          updatedAt: now,
        }).where(eq(byokProviders.id, provider.id));
        return next;
      });
    },
    async markSignInRequired(provider, error) {
      const rows = await db
        .update(byokProviders)
        .set({ status: "needs_reauth", error: error.slice(0, 1000), updatedAt: sql`now()` })
        .where(and(eq(byokProviders.id, provider.id), eq(byokProviders.status, "active")))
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
