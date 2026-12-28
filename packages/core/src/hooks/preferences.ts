import { lstat, readFile } from "node:fs/promises";
import { join } from "node:path";
import { HOOK_PREFERENCES_PATH, type PromptHookScope } from "@cohub/protocol";
import { createModLayersCache, listEnabledSpaceMods } from "../space-mods/index.js";

const MAX_BYTES = 16 * 1024;
type Values = Record<string, unknown>;
type Namespaces = Record<string, Values>;
export type PreferenceLayer = { source: string; hooks: Namespaces; shared?: Namespaces };
const record = (v: unknown): v is Values => typeof v === "object" && v !== null && !Array.isArray(v);

export function resolveHookPreferences(layers: PreferenceLayer[], scope: PromptHookScope, name?: string, logger: Pick<Console, "warn"> = console) {
  let preferences: Values = {};
  let preferenceSources: Record<string, string> = {};
  if (!name) return { preferences, preferenceSources };
  for (const layer of layers) {
    const privateLayer = layer.source === "platform" || layer.source === "user";
    const hooks = privateLayer && scope === "space" ? layer.shared : layer.hooks;
    if (!hooks || !Object.hasOwn(hooks, name)) continue;
    const fields = hooks[name];
    if (!fields) continue;
    const next = {
      preferences: { ...preferences, ...fields },
      preferenceSources: { ...preferenceSources, ...Object.fromEntries(Object.keys(fields).map(key => [key, layer.source])) },
    };
    if (Buffer.byteLength(JSON.stringify(next)) > MAX_BYTES * 4) {
      logger.warn(`[HookPreferences] ignoring ${layer.source} layer exceeding 64 KiB for ${name}`);
      continue;
    }
    ({ preferences, preferenceSources } = next);
  }
  return { preferences, preferenceSources };
}

function namespaces(value: unknown): Namespaces {
  if (value === undefined) return {};
  if (!record(value) || !Object.values(value).every(record)) throw new Error("Expected hook preference objects");
  return value as Namespaces;
}

export async function readHookPreferenceFile(root: string) {
  try {
    if (!(await lstat(join(root, ".cohub"))).isDirectory()) return null;
    const path = join(root, HOOK_PREFERENCES_PATH);
    const info = await lstat(path);
    if (!info.isFile() || info.size > MAX_BYTES) throw new Error("Invalid hook preferences file");
    return await readFile(path, "utf8");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return null;
    throw error;
  }
}

const cachedMods = createModLayersCache<PreferenceLayer>();
export type HookConfigFiles = {
  db: Parameters<typeof listEnabledSpaceMods>[0];
  platformConfigRoot: string;
  checkpointCacheRoot: string;
  readSpacePreferences(spaceId: string): Promise<string | null>;
  logger?: Pick<Console, "warn">;
};

export async function loadHookPreferences(files: HookConfigFiles, { spaceId, userId }: { spaceId: string; userId: string }) {
  const { platformConfigRoot, checkpointCacheRoot } = files;
  const logger = files.logger ?? console;
  async function layer(source: string, read: () => Promise<string | null>): Promise<PreferenceLayer> {
    try {
      const raw = await read();
      if (raw !== null) {
        if (Buffer.byteLength(raw) > MAX_BYTES) throw new Error("File too large");
        const config: unknown = JSON.parse(raw);
        if (!record(config) || config.version !== 1) throw new Error("Expected version 1");
        const shared = record(config.spaces) ? namespaces(config.spaces[spaceId]) : undefined;
        return { source, hooks: namespaces(config.hooks), shared };
      }
    } catch {
      logger.warn(`[HookPreferences] ignoring invalid or unreadable ${source} file space=${spaceId}`);
    }
    return { source, hooks: {} };
  }
  const [platform, mods, user, space] = await Promise.all([
    layer("platform", () => readHookPreferenceFile(join(platformConfigRoot, "platform"))),
    cachedMods(checkpointCacheRoot, spaceId, async () => {
      const enabled = await listEnabledSpaceMods(files.db, spaceId);
      return Promise.all(enabled.map(mod => layer(`mod:${mod.mountSlug}`, () => readHookPreferenceFile(join(checkpointCacheRoot, mod.modSpaceId, "latest")))));
    }).catch(() => {
      logger.warn(`[HookPreferences] cannot load mods space=${spaceId}`);
      return [];
    }),
    layer("user", () => readHookPreferenceFile(join(platformConfigRoot, "users", userId))),
    layer("space", () => files.readSpacePreferences(spaceId)),
  ]);
  return [platform, ...mods, user, space];
}
