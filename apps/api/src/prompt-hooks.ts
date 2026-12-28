import { createServiceHookChange, createServiceGenerationHooks, createServicePromptHooks, loadHookPreferences, resolveHookPreferences } from "@cohub/core/hooks";
import { sessionHookStates } from "@cohub/db";
import { and, eq, isNotNull, sql } from "drizzle-orm";
import { createAgentPromptHookRunner } from "@cohub/infra/agent-queue";
import { createLogger } from "@cohub/infra/logging";
import { HOOK_PREFERENCES_PATH, PROMPT_HOOK_DEFAULT_TIMEOUT_SECS, type SessionHookSettings } from "@cohub/protocol";
import { readSpaceFile, spaceFsJsonError } from "./space-fs-backend.js";
import { config } from "./config.js";
import { db } from "./db/index.js";
import { loadSpaceHookDefinitionsForApi } from "./space-hooks.js";

const runAgentPromptHook = createAgentPromptHookRunner({ redisUrl: config.bullmqRedisUrl, telemetryServiceName: "cohub-api-prompt-hooks" });

const hookDependencies = {
  db,
  platformConfigRoot: config.platformConfigRoot,
  checkpointCacheRoot: config.checkpointCacheRoot,
  async readSpacePreferences(spaceId: string) {
    try {
      const file = await readSpaceFile(spaceId, HOOK_PREFERENCES_PATH, { visibility: "full" });
      if (!("content" in file)) throw new Error("Space is not ready");
      return file.encoding === "base64" ? Buffer.from(file.content, "base64").toString("utf8") : file.content;
    } catch (error) {
      if (spaceFsJsonError(error).status === 404) return null;
      throw error;
    }
  },
  loadSpaceHooks: async (spaceId: string) => (await loadSpaceHookDefinitionsForApi(spaceId)).definitions,
  runSpaceHook: ({ definition, ...input }: Parameters<Parameters<typeof createServicePromptHooks>[0]["runSpaceHook"]>[0]) => runAgentPromptHook({
    ...input,
    hookPath: definition.path,
    run: definition.run ?? "",
    timeoutSecs: definition.timeoutSecs ?? PROMPT_HOOK_DEFAULT_TIMEOUT_SECS,
  }),
  logger: createLogger({ serviceName: "cohub-api" }),
};

export const changeHook = createServiceHookChange(hookDependencies);
export const promptHooks = createServicePromptHooks(hookDependencies);
export const generationHooks = createServiceGenerationHooks(hookDependencies);

const ownStates = (sessionId: string, userId: string) => and(
  eq(sessionHookStates.sessionId, sessionId), eq(sessionHookStates.userId, userId), isNotNull(sessionHookStates.state),
);

export async function inspectHookSettings(spaceId: string, sessionId: string, userId: string, canViewFiles: boolean) {
  const [rows, definitions] = await Promise.all([
    db.select().from(sessionHookStates).where(ownStates(sessionId, userId)),
    canViewFiles ? hookDependencies.loadSpaceHooks(spaceId).catch(() => {
      hookDependencies.logger.warn(`[HookPreferences] cannot load hook definitions space=${spaceId}`);
      return [];
    }) : [],
  ]);
  const layers = definitions.some(d => d.preferences) ? await loadHookPreferences(hookDependencies, { spaceId, userId }) : [];
  const items: SessionHookSettings[] = [];
  const saved = new Map(rows.map(row => [row.path, row]));
  for (const { path, preferences, stateVersion } of definitions) {
    if (!preferences && !stateVersion) continue;
    const row = saved.get(path);
    const current = row?.scope === "space" && row.version === stateVersion ? row : null;
    if (current) saved.delete(path);
    const resolved = resolveHookPreferences(layers, "space", preferences, hookDependencies.logger);
    if (!current && !Object.keys(resolved.preferences).length) continue;
    items.push({ scope: "space", path, revision: current?.revision ?? null, settings: { state: current?.state ?? null, ...resolved } });
  }
  for (const { scope, revision } of saved.values()) items.push({ scope, revision, path: null, settings: null });
  return items;
}

export async function clearHookState(sessionId: string, userId: string, revision: string) {
  const rows = await db.update(sessionHookStates).set({ state: null, revision: sql`gen_random_uuid()`, updatedAt: new Date() })
    .where(and(ownStates(sessionId, userId), eq(sessionHookStates.revision, revision))).returning({ revision: sessionHookStates.revision });
  return rows.length > 0;
}
