import { and, eq, inArray, sql } from "drizzle-orm";
import type { PostgresJsDatabase } from "drizzle-orm/postgres-js";
import { sessionHookStates as states } from "@cohub/db";
import { HOOK_STATE_MAX_BYTES, type GenerationHookInput, type HookSettings, type PromptHookInput, type PromptHookScope } from "@cohub/protocol";
import type { PromptHookRef } from "./prompt.js";
import { resolveHookPreferences, type PreferenceLayer } from "./preferences.js";

type Database = PostgresJsDatabase<Record<string, unknown>>;
export type HookActor = { userId: string; sessionId: string; spaceId: string };
export type HookStateWrite = {
  scope: PromptHookScope;
  path: string;
  version: number;
  state: HookSettings["state"];
  revision: string | null;
};

export type HookMemory = Awaited<ReturnType<typeof loadHookMemory>>;
const emptySettings: HookSettings = { state: null, preferences: {}, preferenceSources: {} };

export function encodeHookInput(
  request: Omit<PromptHookInput, keyof HookSettings> | Omit<GenerationHookInput, keyof HookSettings>,
  settings: HookSettings = emptySettings,
  limit: number,
) {
  const raw = JSON.stringify({ ...request, ...settings });
  if (Buffer.byteLength(raw) > limit && Buffer.byteLength(JSON.stringify(request)) > limit) return null;
  return raw;
}

export async function loadHookMemory(
  db: Database, actor: HookActor, hooks: PromptHookRef[],
  loadPreferences: () => Promise<PreferenceLayer[]>, logger: Pick<Console, "warn">,
  pending: HookStateWrite[] = [],
) {
  const { sessionId, userId } = actor;
  const paths = hooks.filter(h => h.definition.stateVersion).map(h => h.definition.path);
  const [rows, layers] = await Promise.all([
    paths.length ? db.select().from(states).where(and(eq(states.sessionId, sessionId), eq(states.userId, userId), inArray(states.path, paths))) : [],
    hooks.some(h => h.definition.preferences) ? loadPreferences() : [],
  ]);
  const current = new Map(rows.map(row => [row.path, row]));
  const writes = [...pending];
  return {
    writes,
    read({ scope, definition }: PromptHookRef): HookSettings {
      const row = current.get(definition.path);
      const state = row && row.scope === scope && row.version === definition.stateVersion ? row.state : null;
      return { state, ...resolveHookPreferences(layers, scope, definition.preferences, logger) };
    },
    stage({ scope, definition }: PromptHookRef, output: Record<string, unknown>) {
      if (!definition.stateVersion || output.state === undefined) return;
      const state = output.state;
      if (state !== null && (typeof state !== "object" || Array.isArray(state))) throw new Error("state must be an object or null");
      if (Buffer.byteLength(JSON.stringify(state)) > HOOK_STATE_MAX_BYTES) throw new Error(`state exceeds ${HOOK_STATE_MAX_BYTES} bytes`);
      const row = current.get(definition.path);
      if (!row && state === null) return;
      writes.push({ scope, path: definition.path, version: definition.stateVersion, state: state as HookSettings["state"], revision: row?.revision ?? null });
    },
    async commit() {
      if (!writes.length) return;
      try {
        await db.transaction(async tx => {
          for (const write of writes.sort((a, b) => a.path.localeCompare(b.path))) {
            const { revision, ...value } = write;
            const columns = { revision: states.revision };
            // Clearing leaves a revision so a concurrent stale writer cannot resurrect the value.
            const saved = revision
              ? await tx.update(states).set({ state: value.state, version: value.version, revision: sql`gen_random_uuid()`, updatedAt: new Date() })
                .where(and(eq(states.sessionId, sessionId), eq(states.userId, userId), eq(states.scope, value.scope), eq(states.path, value.path), eq(states.revision, revision))).returning(columns)
              : await tx.insert(states).values({ sessionId, userId, ...value }).onConflictDoNothing().returning(columns);
            if (!saved.length) tx.rollback();
          }
        });
      } catch (error) {
        logger.warn(`[HookState] state not saved session=${sessionId} error=${error instanceof Error ? error.name : "unknown"}`);
      }
    },
  };
}
