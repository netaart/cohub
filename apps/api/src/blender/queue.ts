import { createHash } from "node:crypto";
import { BLENDER_RENDER, type BlenderRenderSpec } from "@cohub/protocol/task";
import { taskRuns } from "@cohub/db";
import { and, eq, gte, inArray, sql } from "drizzle-orm";
import type { FileVersion } from "@cohub/core/blender";
import { COHUB_SYSTEM_QUEUE, createBullmqQueue, defaultCriticalJobOptions } from "@cohub/infra/bullmq";
import { config } from "../config.js";
import { db } from "../db/index.js";
import { dispatchTaskCreated, dispatchTaskUpdated } from "../realtime-events.js";

type Run = typeof taskRuns.$inferSelect;
const renderQueue = eq(taskRuns.taskType, BLENDER_RENDER);
const live = inArray(taskRuns.status, ["pending", "running"]);
let systemQueue: ReturnType<typeof createBullmqQueue> | undefined;

export async function enqueueRender(run: Run) {
  if (run.status !== "pending") return;
  systemQueue ??= createBullmqQueue(COHUB_SYSTEM_QUEUE, {
    redisUrl: config.bullmqRedisUrl, telemetryServiceName: "cohub-api",
  });
  try {
    await systemQueue.add(BLENDER_RENDER, { taskRunId: run.id }, { ...defaultCriticalJobOptions, jobId: run.jobId });
  } catch {
    const [failed] = await db.update(taskRuns).set({
      status: "failed", result: { phase: "failed" }, errorMessage: "Render queue unavailable",
      finishedAt: new Date(), updatedAt: new Date(),
    }).where(and(eq(taskRuns.id, run.id), eq(taskRuns.status, "pending"))).returning();
    if (failed) await notify(failed);
    throw new Error("Render queue unavailable");
  }
}

export function renderKey(space: string, actor: string, requestId: string) {
  return `render-${createHash("sha256").update(JSON.stringify([space, actor, requestId])).digest("hex")}`;
}

async function notify(run: Run, created = false) {
  const sent = created ? dispatchTaskCreated(run) : dispatchTaskUpdated({ task: run, changed: ["status", "result", "finishedAt", "errorMessage"] });
  await sent.catch(() => console.warn("Blender task notification failed", run.id));
}

export async function submit(spaceId: string, userId: string, jobId: string, spec: BlenderRenderSpec, files: FileVersion[]) {
  const result = await db.transaction(async (tx) => {
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${userId}))`);
    const [existing] = await tx.select().from(taskRuns).where(eq(taskRuns.jobId, jobId));
    if (existing) return { run: existing, created: false };
    const recent = await tx.select({ status: taskRuns.status }).from(taskRuns).where(and(renderQueue,
      eq(taskRuns.userUuid, userId), gte(taskRuns.createdAt, new Date(Date.now() - 86400_000)))).limit(20);
    if (recent.length >= 20 || recent.filter((r) => ["pending", "running"].includes(r.status)).length >= 3) return null;
    const [run] = await tx.insert(taskRuns).values({
      jobId, taskType: BLENDER_RENDER, spaceId, userUuid: userId,
      payload: { type: BLENDER_RENDER, spaceId, userId, data: { spec, files } },
      result: { phase: "queued", total: (spec.last ?? spec.first) - spec.first + 1, attempt: crypto.randomUUID() },
    }).returning();
    if (!run) throw new Error("Render could not be enqueued");
    return { run, created: true };
  });
  if (result?.created) await notify(result.run, true);
  return result?.run;
}

export async function cancelRender(id: string) {
  const [run] = await db.update(taskRuns).set({
    status: sql`case when ${taskRuns.status} = 'pending' then 'completed' else 'running' end`,
    result: sql`${taskRuns.result} || '{"phase":"cancelled"}'::jsonb`,
    finishedAt: sql`case when ${taskRuns.status} = 'pending' then now() else null end`, updatedAt: new Date(),
  }).where(and(eq(taskRuns.id, id), renderQueue, live, sql`${taskRuns.result}->>'phase' <> 'publishing'`)).returning();
  if (run) await notify(run);
  return Boolean(run);
}
