import { createCipheriv, createDecipheriv, hkdfSync, randomBytes, randomUUID } from "node:crypto";
import { and, asc, eq, lt, sql } from "drizzle-orm";
import type { PostgresJsDatabase } from "drizzle-orm/postgres-js";
import { byokProviders } from "@cohub/db";
import {
  byokModels,
  ByokSignInRequiredError,
  describeByokCredential,
  type ByokRuntimeProvider,
  type ByokVault,
  type OAuthCredential,
} from "@cohub/model-runtime/byok";
import type { ByokProvider, ByokProviderKind } from "@cohub/protocol";
import { getRealtimeUserRoom, type ByokProvidersChangedEvent } from "@cohub/protocol/realtime";

export type ByokDb = PostgresJsDatabase<Record<string, unknown>>;

type ByokRow = typeof byokProviders.$inferSelect;

const SEAL_VERSION = "v1";
const IV_BYTES = 12;
const TAG_BYTES = 16;

export type ByokSecretBox = {
  seal(plaintext: string, owner: { userId: string; name: string }): string;
  open(payload: string, owner: { userId: string; name: string }): string;
};

/** AES-256-GCM under a key derived from the app key; ciphertext is bound to its owner and provider name. */
export function createByokSecretBox(appKey: string): ByokSecretBox {
  let derived: Buffer | undefined;
  const keyOf = () => {
    if (!appKey) throw new Error("Missing APP_ENCRYPTION_KEY for BYOK providers");
    derived ??= Buffer.from(hkdfSync("sha256", appKey, "", "cohub/byok-providers/v1", 32));
    return derived;
  };
  const aad = (owner: { userId: string; name: string }) => Buffer.from(`${owner.userId}\0${owner.name}`, "utf8");
  return {
    seal(plaintext, owner) {
      const iv = randomBytes(IV_BYTES);
      const cipher = createCipheriv("aes-256-gcm", keyOf(), iv);
      cipher.setAAD(aad(owner));
      const body = Buffer.concat([cipher.update(plaintext, "utf8"), cipher.final()]);
      return `${SEAL_VERSION}.${Buffer.concat([iv, cipher.getAuthTag(), body]).toString("base64url")}`;
    },
    open(payload, owner) {
      const [version, data] = payload.split(".");
      if (version !== SEAL_VERSION || !data) throw new Error("Unsupported BYOK secret format");
      const raw = Buffer.from(data, "base64url");
      const decipher = createDecipheriv("aes-256-gcm", keyOf(), raw.subarray(0, IV_BYTES));
      decipher.setAAD(aad(owner));
      decipher.setAuthTag(raw.subarray(IV_BYTES, IV_BYTES + TAG_BYTES));
      return Buffer.concat([decipher.update(raw.subarray(IV_BYTES + TAG_BYTES)), decipher.final()]).toString("utf8");
    },
  };
}

export class ByokProviderConflictError extends Error {
  constructor(readonly providerName: string) {
    super(`Provider name "${providerName}" is already used by another kind of provider`);
    this.name = "ByokProviderConflictError";
  }
}

function toByokProvider(row: ByokRow): ByokProvider {
  return {
    name: row.name,
    kind: row.kind,
    account: row.account,
    plan: row.plan,
    status: row.status,
    error: row.error,
    models: byokModels(row.kind),
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

function parseCredential(text: string): OAuthCredential {
  const value = JSON.parse(text) as Partial<OAuthCredential>;
  if (value?.type !== "oauth" || typeof value.access !== "string" || typeof value.refresh !== "string" || typeof value.expires !== "number") {
    throw new Error("Invalid BYOK credential");
  }
  return value as OAuthCredential;
}

export async function listByokProviders(db: ByokDb, userId: string): Promise<ByokProvider[]> {
  const rows = await db.select().from(byokProviders).where(eq(byokProviders.userId, userId)).orderBy(asc(byokProviders.createdAt));
  return rows.map(toByokProvider);
}

/** Providers that join the user's model catalog, including ones that need a new sign-in. */
export async function listByokRuntimeProviders(db: ByokDb, userId: string): Promise<ByokRuntimeProvider[]> {
  return db
    .select({ id: byokProviders.id, name: byokProviders.name, kind: byokProviders.kind })
    .from(byokProviders)
    .where(eq(byokProviders.userId, userId));
}

/** Create a provider, or replace the credential of the same-named provider of the same kind. */
export async function saveByokProvider(db: ByokDb, box: ByokSecretBox, input: {
  userId: string;
  name: string;
  kind: ByokProviderKind;
  credential: OAuthCredential;
}): Promise<ByokProvider> {
  const { account, plan } = describeByokCredential(input.kind, input.credential);
  const secret = box.seal(JSON.stringify(input.credential), input);
  const now = new Date();
  const values = {
    account,
    plan,
    secret,
    expiresAt: new Date(input.credential.expires),
    status: "active" as const,
    error: null,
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
  if (!row) throw new ByokProviderConflictError(input.name);
  return toByokProvider(row);
}

export async function deleteByokProvider(db: ByokDb, userId: string, name: string): Promise<boolean> {
  const rows = await db
    .delete(byokProviders)
    .where(and(eq(byokProviders.userId, userId), eq(byokProviders.name, name)))
    .returning({ id: byokProviders.id });
  return rows.length > 0;
}

/** Active providers whose access token expires before `before`, soonest first. */
export async function listByokProvidersDueForRefresh(db: ByokDb, before: Date, limit: number) {
  return db
    .select({ id: byokProviders.id, userId: byokProviders.userId, name: byokProviders.name, kind: byokProviders.kind })
    .from(byokProviders)
    .where(and(eq(byokProviders.status, "active"), lt(byokProviders.expiresAt, before)))
    .orderBy(asc(byokProviders.expiresAt))
    .limit(limit);
}

/** Row-locked credential access. `onSignInRequired` runs after a provider is marked for a new sign-in. */
export function createByokVault(db: ByokDb, box: ByokSecretBox, options: {
  onSignInRequired?: (userId: string) => void;
} = {}): ByokVault {
  const open = (row: ByokRow) => parseCredential(box.open(row.secret, row));
  return {
    async read(id) {
      const [row] = await db.select().from(byokProviders).where(eq(byokProviders.id, id)).limit(1);
      if (!row) return undefined;
      if (row.status !== "active") throw new ByokSignInRequiredError(row.name);
      return open(row);
    },
    async modify(id, fn) {
      return db.transaction(async (tx) => {
        const [row] = await tx.select().from(byokProviders).where(eq(byokProviders.id, id)).for("update").limit(1);
        if (!row) return undefined;
        if (row.status !== "active") throw new ByokSignInRequiredError(row.name);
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
        }).where(eq(byokProviders.id, id));
        return next;
      });
    },
    async markSignInRequired(id, error) {
      const [row] = await db
        .update(byokProviders)
        .set({ status: "needs_reauth", error: error.slice(0, 1000), updatedAt: sql`now()` })
        .where(and(eq(byokProviders.id, id), eq(byokProviders.status, "active")))
        .returning({ userId: byokProviders.userId });
      if (row) options.onSignInRequired?.(row.userId);
    },
  };
}

export function byokProvidersChangedEvent(userId: string, providers: ByokProvider[]): ByokProvidersChangedEvent {
  return {
    id: randomUUID(),
    timestamp: Date.now(),
    domain: "byok",
    type: "byok.providers.changed",
    rooms: [getRealtimeUserRoom(userId)],
    payload: { providers },
  };
}

export async function publishByokProvidersChanged(
  db: ByokDb,
  userId: string,
  publish: (event: ByokProvidersChangedEvent) => Promise<unknown>,
): Promise<void> {
  await publish(byokProvidersChangedEvent(userId, await listByokProviders(db, userId)));
}

export const BYOK_REFRESH_JOB = "byok.refresh";
export const BYOK_REFRESH_SCHEDULER_ID = "byok-refresh";
export const BYOK_REFRESH_INTERVAL_MS = 60 * 60 * 1000;
/** Tokens expiring within this window are refreshed ahead of use, which also keeps idle sign-ins alive. */
export const BYOK_REFRESH_LEAD_MS = 24 * 60 * 60 * 1000;
