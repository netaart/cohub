import { and, eq, inArray, isNull, lt, or, sql } from "drizzle-orm";
import { byokProviderGrants, byokProviders } from "@cohub/db";
import { readByokLimits, type ByokVault } from "@cohub/model-runtime/byok";
import type { ByokDb } from "./store.js";

export const BYOK_LIMITS_STALE_MS = 5 * 60_000;
const READ_TIMEOUT_MS = 10_000;

export async function refreshByokLimits(db: ByokDb, vault: ByokVault, userId: string, staleMs = BYOK_LIMITS_STALE_MS): Promise<string[]> {
  // Re-signing in clears the claim, so a read made for the previous account is dropped.
  const claimedAt = new Date();
  const granted = db.select({ id: byokProviderGrants.providerId }).from(byokProviderGrants).where(eq(byokProviderGrants.granteeId, userId));
  const claimed = await db
    .update(byokProviders)
    .set({ limitsSyncedAt: claimedAt })
    .where(and(
      eq(byokProviders.status, "active"),
      or(eq(byokProviders.userId, userId), inArray(byokProviders.id, granted)),
      or(isNull(byokProviders.limitsSyncedAt), lt(byokProviders.limitsSyncedAt, new Date(claimedAt.getTime() - staleMs))),
    ))
    .returning({ id: byokProviders.id, name: byokProviders.name, kind: byokProviders.kind });
  const changed = await Promise.all(claimed.map(async (provider) => {
    const credential = await vault.read(provider, { duringCooldown: true }).catch(() => undefined);
    if (!credential) return null;
    const limits = await readByokLimits(provider.kind, credential, AbortSignal.timeout(READ_TIMEOUT_MS)).catch(() => undefined);
    if (limits === undefined) return null;
    const value = limits ? sql`${JSON.stringify(limits)}::jsonb` : sql`null`;
    const updated = await db.update(byokProviders).set({ limits })
      .where(and(eq(byokProviders.id, provider.id), eq(byokProviders.limitsSyncedAt, claimedAt), sql`${byokProviders.limits} is distinct from ${value}`))
      .returning({ id: byokProviders.id });
    return updated.length ? provider.id : null;
  }));
  return changed.filter((id): id is string => id !== null);
}
