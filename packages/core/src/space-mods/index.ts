import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { and, asc, eq, inArray, isNull, or, sql } from "drizzle-orm";
import type { PostgresJsDatabase } from "drizzle-orm/postgres-js";
import { spaceMods, spaceSandboxes, spaces } from "@cohub/db";
import { parseModelsConfig, type ModelsConfigModLayer } from "@cohub/infra/config-runtime/models";

export const SANDBOX_MODS_PATH = "/mods";

export type SpaceModRecord = typeof spaceMods.$inferSelect;

export type SpaceModListItem = SpaceModRecord & {
  modSpaceName: string | null;
  modSpaceDescription: string | null;
  mountPath: string;
};

type SpaceModsDb = PostgresJsDatabase<Record<string, unknown>>;

export function normalizeMountSlug(value: string): string {
  return value
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_-]/g, "-")
    .replace(/-+/g, "-")
    .replace(/_+/g, "_")
    .replace(/^[-_]+|[-_]+$/g, "")
    .slice(0, 63);
}

export function assertValidMountSlug(value: string): string {
  const slug = normalizeMountSlug(value);
  if (!/^[a-z0-9](?:[a-z0-9_-]{0,61}[a-z0-9])?$/.test(slug)) {
    throw new Error("mountSlug must be 1-63 chars of lowercase letters, numbers, hyphens, or underscores");
  }
  return slug;
}

export function getSpaceModMountPath(mountSlug: string) {
  return `${SANDBOX_MODS_PATH}/${assertValidMountSlug(mountSlug)}`;
}

export function createDefaultMountSlug(modSpaceId: string, existingSlugs: Iterable<string> = []) {
  const compact = modSpaceId.replaceAll("-", "").toLowerCase();
  const taken = new Set(Array.from(existingSlugs, (item) => item.toLowerCase()));
  for (const length of [8, 12, 16, 20, 32]) {
    const candidate = assertValidMountSlug(compact.slice(0, length));
    if (!taken.has(candidate)) return candidate;
  }
  for (let index = 2; index < 1000; index += 1) {
    const candidate = assertValidMountSlug(`${compact.slice(0, 8)}-${index}`);
    if (!taken.has(candidate)) return candidate;
  }
  throw new Error("failed to generate unique mod mount slug");
}

export function getSpaceModMountSignature(mods: Pick<SpaceModRecord, "modSpaceId" | "mountSlug" | "enabled" | "sortOrder">[]) {
  return JSON.stringify(
    mods
      .filter((mod) => mod.enabled)
      .map((mod) => ({ modSpaceId: mod.modSpaceId, mountSlug: mod.mountSlug, sortOrder: mod.sortOrder }))
      .sort((a, b) => a.sortOrder - b.sortOrder || a.mountSlug.localeCompare(b.mountSlug)),
  );
}

async function readSpaceMods(db: SpaceModsDb, spaceId: string) {
  const rows = await db
    .select({
      mod: spaceMods,
      suspendedAt: spaces.suspendedAt,
      modSpaceName: spaces.name,
      modSpaceDescription: spaces.description,
    })
    .from(spaceMods)
    .leftJoin(spaces, eq(spaceMods.modSpaceId, spaces.id))
    .where(eq(spaceMods.spaceId, spaceId))
    .orderBy(asc(spaceMods.sortOrder), asc(spaceMods.createdAt));
  const mods = rows.filter((row) => !row.suspendedAt).map((row) => ({
    ...row.mod,
    modSpaceName: row.modSpaceName,
    modSpaceDescription: row.modSpaceDescription,
    mountPath: getSpaceModMountPath(row.mod.mountSlug),
  }));
  return { mods, suspendedModIds: rows.filter((row) => row.suspendedAt && row.mod.enabled).map((row) => row.mod.modSpaceId) };
}

export async function listSpaceMods(db: SpaceModsDb, spaceId: string): Promise<SpaceModListItem[]> {
  return (await readSpaceMods(db, spaceId)).mods;
}

export async function sandboxModMountPlan(db: SpaceModsDb, spaceId: string) {
  const { mods, suspendedModIds } = await readSpaceMods(db, spaceId);
  return { enabledMods: mods.filter((mod) => mod.enabled), suspendedModIds };
}

// Compare the pod's actual mounts and omissions, not just the current Mod configuration.
export function staleModSandboxes(db: SpaceModsDb, spaceId?: string) {
  return db.select({ spaceId: spaceSandboxes.spaceId }).from(spaceSandboxes)
    .innerJoin(spaces, eq(spaces.id, spaceSandboxes.spaceId))
    .where(and(
      spaceId ? eq(spaceSandboxes.spaceId, spaceId) : undefined,
      eq(spaceSandboxes.provider, "cloud"), isNull(spaces.suspendedAt),
      or(
        inArray(spaceSandboxes.status, ["ready", "running"]),
        and(inArray(spaceSandboxes.status, ["error", "provisioning"]), sql`${spaceSandboxes.meta}->>'recoverySource' = 'mod_suspension'`),
      ),
      sql`(exists (
        select 1 from jsonb_array_elements(${spaceSandboxes.meta}->'modMounts') mount
        join v2.spaces source on source.id = (mount->>'modSpaceId')::uuid
        where source.suspended_at is not null
      ) or exists (
        select 1 from v2.space_mods m join v2.spaces source on source.id = m.mod_space_id
        where m.space_id = ${spaceSandboxes.spaceId} and m.enabled and source.suspended_at is null
        and ${spaceSandboxes.meta}->'suspendedModIds' ? m.mod_space_id::text
      ))`,
    ));
}

export async function listEnabledSpaceMods(db: SpaceModsDb, spaceId: string): Promise<SpaceModListItem[]> {
  return (await sandboxModMountPlan(db, spaceId)).enabledMods;
}

export function createModLayersCache<T>() {
  const entries = new Map<string, { expiresAt: number; layers: Promise<T[]> }>();
  return (root: string, id: string, load: () => Promise<T[]>) => {
    const key = `${root}\0${id}`;
    const now = Date.now();
    const cached = entries.get(key);
    if (cached && cached.expiresAt > now) return cached.layers;
    for (const [k, entry] of entries) if (entry.expiresAt <= now) entries.delete(k);
    const oldest = entries.keys().next().value;
    if (entries.size >= 256 && oldest !== undefined) entries.delete(oldest);
    const layers = load();
    entries.set(key, { expiresAt: now + 15_000, layers });
    void layers.catch(() => {
      if (entries.get(key)?.layers === layers) entries.delete(key);
    });
    return layers;
  };
}

const cachedModelLayers = createModLayersCache<ModelsConfigModLayer>();

/**
 * Read enabled mods' `.cohub/models.json` from their latest checkpoint snapshot,
 * in mount order. Mod config never fails the caller: problems go to `warn`.
 * Results are memoized per space for a few seconds because this runs on every Turn.
 */
export function loadSpaceModModelLayers(
  db: SpaceModsDb,
  spaceId: string | null | undefined,
  options: {
    checkpointCacheRoot: string;
    warn: (message: string) => void;
    readFile?: (path: string, encoding: "utf-8") => Promise<string>;
  },
): Promise<ModelsConfigModLayer[]> {
  const id = spaceId?.trim();
  if (!id) return Promise.resolve([]);
  return cachedModelLayers(options.checkpointCacheRoot, id, () => readSpaceModModelLayers(db, id, options));
}

async function readSpaceModModelLayers(
  db: SpaceModsDb,
  spaceId: string,
  options: Parameters<typeof loadSpaceModModelLayers>[2],
): Promise<ModelsConfigModLayer[]> {
  let mods: SpaceModListItem[];
  try {
    mods = await listEnabledSpaceMods(db, spaceId);
  } catch (error) {
    options.warn(`Cannot list mods for space ${spaceId}: ${error instanceof Error ? error.message : String(error)}`);
    return [];
  }
  const read = options.readFile ?? readFile;
  const layers = await Promise.all(mods.map(async (mod): Promise<ModelsConfigModLayer | null> => {
    const path = join(options.checkpointCacheRoot, mod.modSpaceId, "latest", ".cohub", "models.json");
    let rawText: string;
    try {
      rawText = await read(path, "utf-8");
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") {
        options.warn(`Cannot read mod models.json at ${path}: ${error instanceof Error ? error.message : String(error)}`);
      }
      return null;
    }
    try {
      return { ref: mod.mountSlug, config: parseModelsConfig(rawText) };
    } catch (error) {
      options.warn(`Ignoring invalid mod models.json at ${path}: ${error instanceof Error ? error.message : String(error)}`);
      return null;
    }
  }));
  return layers.filter((layer): layer is ModelsConfigModLayer => layer !== null);
}
