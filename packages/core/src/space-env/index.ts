import { and, eq, inArray, sql } from "drizzle-orm";
import type { PgDatabase, PgQueryResultHKT } from "drizzle-orm/pg-core";
import { spaceEnv, spaces } from "@cohub/db";
import { SPACE_ENV_SECRET_MIN_LENGTH } from "@cohub/protocol/sandbox";
import { createSecretBox } from "../security/secret-box.js";

// biome-ignore lint/suspicious/noExplicitAny: any Postgres driver, including transactions.
type Executor = PgDatabase<PgQueryResultHKT, any, any>;

export type SpaceEnvEntry = { name: string; value: string; secret: boolean };

export const SPACE_ENV_LIMITS = {
  entries: 50,
  nameLength: 128,
  valueBytes: 64 * 1024,
  totalBytes: 256 * 1024,
} as const;

const NAME_PATTERN = /^[A-Za-z_][A-Za-z0-9_]*$/;

export class SpaceEnvError extends Error {
  override name = "SpaceEnvError";
}

export type SpaceEnvBox = {
  seal(value: string, spaceId: string, name: string): string;
  open(sealed: string, spaceId: string, name: string): string;
};

export function createSpaceEnvBox(appKey: string): SpaceEnvBox {
  const box = createSecretBox(appKey, "cohub/space-env/v1");
  return {
    seal: (value, spaceId, name) => box.seal(value, `${spaceId}\0${name}`),
    open: (sealed, spaceId, name) => box.open(sealed, `${spaceId}\0${name}`),
  };
}

export function normalizeSpaceEnv(input: unknown): SpaceEnvEntry[] {
  if (!Array.isArray(input)) return [];
  return input
    .filter((item): item is { name?: unknown; value?: unknown; secret?: unknown } => Boolean(item) && typeof item === "object")
    .map((item) => ({ name: String(item.name ?? "").trim(), value: String(item.value ?? ""), secret: item.secret === true }))
    .filter((item) => item.name.length > 0);
}

export function validateSpaceEnv(entries: SpaceEnvEntry[]): void {
  if (entries.length > SPACE_ENV_LIMITS.entries) throw new SpaceEnvError(`A Space can have at most ${SPACE_ENV_LIMITS.entries} env vars`);
  const seen = new Set<string>();
  let total = 0;
  for (const { name, value, secret } of entries) {
    if (name.length > SPACE_ENV_LIMITS.nameLength) throw new SpaceEnvError(`env name is longer than ${SPACE_ENV_LIMITS.nameLength} characters`);
    if (!NAME_PATTERN.test(name)) throw new SpaceEnvError("env name must start with a letter or underscore and contain only letters, numbers, and underscores");
    if (seen.has(name)) throw new SpaceEnvError(`duplicate env name: ${name}`);
    seen.add(name);
    const bytes = Buffer.byteLength(value, "utf8");
    if (bytes > SPACE_ENV_LIMITS.valueBytes) throw new SpaceEnvError(`env "${name}" is larger than ${SPACE_ENV_LIMITS.valueBytes / 1024} KB`);
    if (secret && value.trim().length < SPACE_ENV_SECRET_MIN_LENGTH) throw new SpaceEnvError(`secret env "${name}" must be at least ${SPACE_ENV_SECRET_MIN_LENGTH} characters`);
    total += bytes;
  }
  if (total > SPACE_ENV_LIMITS.totalBytes) throw new SpaceEnvError(`Space env is larger than ${SPACE_ENV_LIMITS.totalBytes / 1024} KB in total`);
}

export type ListSpaceEnvOptions = {
  onUnreadable?: (name: string, error: unknown) => void;
};

export async function listSpaceEnv(db: Executor, box: SpaceEnvBox, spaceId: string, options: ListSpaceEnvOptions = {}): Promise<SpaceEnvEntry[]> {
  const rows = await db.select({ name: spaceEnv.name, sealed: spaceEnv.sealed, secret: spaceEnv.secret }).from(spaceEnv)
    .where(eq(spaceEnv.spaceId, spaceId));
  if (rows.length === 0) return readLegacySpaceEnv(db, spaceId);

  const entries: SpaceEnvEntry[] = [];
  for (const row of rows) {
    try {
      entries.push({ name: row.name, value: box.open(row.sealed, spaceId, row.name), secret: row.secret });
    } catch (error) {
      options.onUnreadable?.(row.name, error);
    }
  }
  return byName(entries);
}

async function readLegacySpaceEnv(db: Executor, spaceId: string): Promise<SpaceEnvEntry[]> {
  const [space] = await db.select({ extraEnv: sql<unknown>`${spaces.meta}->'extraEnv'` }).from(spaces)
    .where(eq(spaces.id, spaceId)).limit(1);
  return byName(normalizeSpaceEnv(space?.extraEnv));
}

const byName = (entries: SpaceEnvEntry[]) => [...entries].sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));

export type SpaceEnvChange = { entries: SpaceEnvEntry[]; written: number; deleted: number };

/** `meta.extraEnv` as old API pods write it: they drop any other field, so `secret` lives only in `space_env`. */
export const toLegacySpaceEnv = (entries: SpaceEnvEntry[]) => entries.map(({ name, value }) => ({ name, value }));

/** `spaces.meta.extraEnv` stays the list of record until old API pods are gone; `space_env` is synced from it. */
export async function updateSpaceEnv(
  db: Executor,
  box: SpaceEnvBox,
  input: { spaceId: string; actor: string | null; validate?: boolean },
  change: (current: SpaceEnvEntry[]) => SpaceEnvEntry[] | null,
): Promise<SpaceEnvChange | null> {
  return db.transaction(async (tx) => {
    const [space] = await tx.select({ extraEnv: sql<unknown>`${spaces.meta}->'extraEnv'` }).from(spaces)
      .where(eq(spaces.id, input.spaceId)).for("update").limit(1);
    if (!space) return null;
    const rows = await tx.select({ name: spaceEnv.name, secret: spaceEnv.secret }).from(spaceEnv).where(eq(spaceEnv.spaceId, input.spaceId));
    const secrets = new Set(rows.filter((row) => row.secret).map((row) => row.name));
    const current = normalizeSpaceEnv(space.extraEnv).map((entry) => ({ ...entry, secret: secrets.has(entry.name) }));
    const next = change(current);
    if (!next) return null;
    if (input.validate !== false) validateSpaceEnv(next);

    const legacy = JSON.stringify(toLegacySpaceEnv(next));
    if (legacy !== JSON.stringify(toLegacySpaceEnv(current))) {
      await tx.update(spaces).set({
        meta: sql`jsonb_set(coalesce(${spaces.meta}, '{}'::jsonb), '{extraEnv}', ${legacy}::jsonb)`,
        updatedAt: new Date(),
        lastActivityAt: new Date(),
      }).where(eq(spaces.id, input.spaceId));
    }
    const synced = await syncSpaceEnvRows(tx, box, input.spaceId, next, input.actor);
    return { entries: byName(next), ...synced };
  });
}

export async function syncSpaceEnvRows(
  db: Executor,
  box: SpaceEnvBox,
  spaceId: string,
  entries: SpaceEnvEntry[],
  actor: string | null,
): Promise<{ written: number; deleted: number }> {
  const rows = await db.select({ name: spaceEnv.name, sealed: spaceEnv.sealed, secret: spaceEnv.secret }).from(spaceEnv).where(eq(spaceEnv.spaceId, spaceId));
  const stored = new Map(rows.map((row) => [row.name, row]));
  const unchanged = (entry: SpaceEnvEntry) => {
    const row = stored.get(entry.name);
    if (!row || row.secret !== entry.secret) return false;
    try {
      return box.open(row.sealed, spaceId, entry.name) === entry.value;
    } catch {
      return false;
    }
  };

  const keep = new Set(entries.map((entry) => entry.name));
  const removed = rows.filter((row) => !keep.has(row.name)).map((row) => row.name);
  if (removed.length > 0) await db.delete(spaceEnv).where(and(eq(spaceEnv.spaceId, spaceId), inArray(spaceEnv.name, removed)));

  const changed = entries.filter((entry) => !unchanged(entry));
  if (changed.length > 0) {
    const now = new Date();
    await db.insert(spaceEnv).values(changed.map((entry) => ({
      spaceId,
      name: entry.name,
      sealed: box.seal(entry.value, spaceId, entry.name),
      secret: entry.secret,
      size: Buffer.byteLength(entry.value, "utf8"),
      updatedBy: actor,
      createdAt: now,
      updatedAt: now,
    }))).onConflictDoUpdate({
      target: [spaceEnv.spaceId, spaceEnv.name],
      set: {
        sealed: sql`excluded.sealed`,
        secret: sql`excluded.secret`,
        size: sql`excluded.size`,
        updatedBy: sql`excluded.updated_by`,
        updatedAt: sql`excluded.updated_at`,
      },
    });
  }
  return { written: changed.length, deleted: removed.length };
}
