import { eq } from "drizzle-orm";
import type { PostgresJsDatabase } from "drizzle-orm/postgres-js";
import type * as schema from "@cohub/db";
import { spaces, taskRuns, userProfiles } from "@cohub/db";
import { SPACE_HOOK_TASK_TYPE } from "@cohub/protocol";
import type { TaskPayload } from "@cohub/protocol/task";
import { createPlatformHooksLoader, runPlatformHookProcess } from "./platform.js";
import { createPromptHooksService, type PromptHooksServiceDependencies, type PromptHookTaskRecord } from "./prompt-service.js";
import { loadHookMemory } from "./memory.js";
import { loadHookPreferences, type HookConfigFiles } from "./preferences.js";
import { createHookChangeRunner } from "./change.js";
import { createGenerationHooksService } from "./generation.js";
import type { SpaceHookRunResult, SpaceHookTaskResult } from "./types.js";

const OUTPUT_MAX_CHARS = 16 * 1024;

const clamp = (value: string) => value.length > OUTPUT_MAX_CHARS ? `${value.slice(0, OUTPUT_MAX_CHARS)}\n…[truncated]` : value;

export async function recordPromptHookTaskRun(db: PostgresJsDatabase<typeof schema>, record: PromptHookTaskRecord) {
  const hooks: SpaceHookRunResult[] = record.runs.map((run) => ({
    path: run.path,
    status: run.status === "failed" ? "failed" : "completed",
    action: "run",
    outcome: run.status,
    scope: run.scope,
    exitCode: run.exitCode,
    durationMs: run.durationMs,
    ...(run.changed?.length ? { changed: run.changed } : {}),
    ...(run.stderr ? { output: clamp(run.stderr) } : {}),
    ...(run.stdout ? { stdout: clamp(run.stdout) } : {}),
    ...(run.error ? { [run.status === "blocked" ? "reason" : "error"]: run.error } : {}),
  }));
  const result: SpaceHookTaskResult = {
    eventId: record.event.id,
    eventType: record.event.type,
    hooks,
    matchedCount: hooks.length,
    durationMs: record.durationMs,
    blocked: record.blocked,
  };
  const failed = hooks.some((hook) => hook.status === "failed");
  const finishedAt = new Date(record.event.timestamp + record.durationMs);
  const payload: TaskPayload = {
    type: SPACE_HOOK_TASK_TYPE,
    spaceId: record.event.spaceId,
    sessionId: record.event.sessionId ?? undefined,
    userId: record.userId,
    data: { event: record.event },
  };
  await db.insert(taskRuns).values({
    id: record.taskRunId,
    jobId: `prompt-hook-${record.taskRunId}`,
    taskType: SPACE_HOOK_TASK_TYPE,
    status: failed ? "failed" : "completed",
    payload,
    result,
    errorMessage: failed ? hooks.find((hook) => hook.status === "failed")?.error ?? null : null,
    attemptCount: 1,
    spaceId: record.event.spaceId,
    sessionId: record.event.sessionId ?? null,
    userUuid: record.userId,
    startedAt: new Date(record.event.timestamp),
    finishedAt,
  }).onConflictDoNothing();
}

type ServiceHooksInput = Pick<HookConfigFiles, "checkpointCacheRoot" | "readSpacePreferences"> & {
  db: PostgresJsDatabase<typeof schema>;
  platformConfigRoot: string;
  loadSpaceHooks: PromptHooksServiceDependencies["loadSpaceHooks"];
  runSpaceHook: PromptHooksServiceDependencies["runSpaceHook"];
  logger?: Pick<Console, "warn">;
};

function serviceHookDependencies(input: ServiceHooksInput): PromptHooksServiceDependencies {
  const platformHooks = createPlatformHooksLoader({ root: input.platformConfigRoot, logger: input.logger });
  return {
    loadSpaceHooks: input.loadSpaceHooks,
    loadPlatformHooks: platformHooks.load,
    resolveSpaceOwner: async (spaceId) => {
      const [space] = await input.db.select({ userUuid: spaces.userUuid }).from(spaces).where(eq(spaces.id, spaceId)).limit(1);
      return space?.userUuid ?? null;
    },
    loadMemory: (actor, hooks, pending) => loadHookMemory(input.db, actor, hooks, () => loadHookPreferences(input, actor), input.logger ?? console, pending),
    readLocale: async (userId) => {
      const [profile] = await input.db.select({ locale: userProfiles.locale }).from(userProfiles).where(eq(userProfiles.userUuid, userId)).limit(1);
      return profile?.locale ?? null;
    },
    runSpaceHook: input.runSpaceHook,
    runPlatformHook: (hook) => runPlatformHookProcess({ root: input.platformConfigRoot, ...hook }),
    recordTaskRun: (record) => recordPromptHookTaskRun(input.db, record),
    logger: input.logger,
  };
}

export const createServiceHookChange = (input: ServiceHooksInput) => createHookChangeRunner(serviceHookDependencies(input));

export const createServicePromptHooks = (input: ServiceHooksInput) => createPromptHooksService(serviceHookDependencies(input));

export const createServiceGenerationHooks = (input: ServiceHooksInput) => createGenerationHooksService(serviceHookDependencies(input));
