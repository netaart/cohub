import { mkdtemp, rm } from "node:fs/promises";
import { dirname, join } from "node:path";
import { blenderEnabled, fileVersion, publishOutput } from "@cohub/core/blender";
import { spaces, spaceSandboxes, taskRuns } from "@cohub/db";
import { BLENDER_RENDER, blenderRenderSchema } from "@cohub/protocol/task";
import { DelayedError, type Job, UnrecoverableError } from "bullmq";
import { and, eq, inArray, isNull, sql } from "drizzle-orm";
import { Redis } from "ioredis";
import * as z from "zod";
import { db } from "../../../db.js";
import { getSpaceWorkspaceDir } from "../../../git.js";
import { dispatchTaskUpdated } from "../../../realtime-events.js";
import { publishSpaceFsChanged } from "../../../space-events.js";
import { registerSystemJob } from "../../registry.js";
import { brokerSettings, queueLimit, RenderBroker } from "./dramatiq.js";
import { MAX_OUTPUT, RenderStorage } from "./storage.js";

type Run = typeof taskRuns.$inferSelect;
const stateSchema = z.object({
  attempt: z.uuid(), phase: z.string(), total: z.number().int().positive(), done: z.number().int().default(0),
});
const progressSchema = z.discriminatedUnion("phase", [
  z.object({ phase: z.literal("waiting"), done: z.literal(0), expires: z.number().int() }),
  z.object({ phase: z.enum(["downloading", "rendering", "encoding", "failed"]), done: z.number().int().nonnegative() }),
  z.object({ phase: z.literal("uploaded"), done: z.number().int(), bytes: z.number().int().positive().max(MAX_OUTPUT), digest: z.string().regex(/^[0-9a-f]{64}$/) }),
]);

function connect() {
  const env = (key: string) => z.string().trim().min(1).parse(process.env[key]);
  const storage = new RenderStorage({
    endpoint: env("BLENDER_S3_ENDPOINT"), region: env("BLENDER_S3_REGION"), bucket: env("BLENDER_S3_BUCKET"),
    accessKeyId: env("BLENDER_S3_ACCESS_KEY_ID"), secretAccessKey: env("BLENDER_S3_SECRET_ACCESS_KEY"),
  });
  const settings = brokerSettings.parse(process.env);
  const redis = new Redis(env("BLENDER_REDIS_URL"), {
    commandTimeout: 10_000, maxRetriesPerRequest: 1, autoResendUnfulfilledCommands: false,
  });
  return { storage, broker: new RenderBroker(redis, settings) };
}
let services: ReturnType<typeof connect> | undefined;

async function notify(run: Run) {
  await dispatchTaskUpdated({ task: run, changed: ["status", "result", "startedAt", "finishedAt", "errorMessage"] })
    .catch(() => console.warn("Render notification failed", run.id));
}

async function advance(run: Run, job: Job) {
  const { spaceId, userUuid } = run;
  if (!spaceId || !userUuid || !run.startedAt) throw new Error("Unassigned render");
  const state = stateSchema.parse(run.result);
  const deadline = run.startedAt.getTime() + 55 * 60_000;
  const root = getSpaceWorkspaceDir(spaceId);
  const prefix = `blender/${spaceId}/attempts/${state.attempt}`;
  services ??= connect();
  const { broker, storage } = services;
  const attempt = broker.attempt(run.id, state.attempt);
  const active = and(eq(taskRuns.id, run.id), eq(taskRuns.status, "running"),
    sql`${taskRuns.result}->>'phase' <> 'cancelled'`);

  const check = async () => {
    if (Date.now() >= deadline || !blenderEnabled(spaceId, userUuid)) throw new Error("Render expired or disabled");
    const [owner] = await db.select({ id: spaces.id }).from(taskRuns)
      .innerJoin(spaces, eq(spaces.id, taskRuns.spaceId))
      .leftJoin(spaceSandboxes, eq(spaceSandboxes.spaceId, spaces.id))
      .where(and(active, eq(spaces.userUuid, userUuid), isNull(spaces.suspendedAt), sql`${spaceSandboxes.provider} is distinct from 'local'`));
    if (!owner) throw new Error("Render revoked");
  };

  async function update(phase: string, done: number, output?: string) {
    const now = new Date();
    const [updated] = await db.update(taskRuns).set({
      result: { ...state, phase, done, output }, updatedAt: now,
      ...(output ? { status: "completed", finishedAt: now } : {}),
    }).where(active).returning();
    if (!updated) throw new Error("Render revoked");
    await notify(updated);
  }

  try {
    await check();
    if (run.createdAt && run.startedAt.getTime() - run.createdAt.getTime() >= queueLimit) throw new Error("Render queue timed out");
    const spec = blenderRenderSchema.parse(run.payload.data?.spec);
    let raw = await attempt.progress();
    if (raw === null && state.phase === "preparing") {
      const files = fileVersion.array().parse(run.payload.data?.files);
      const inputs = await storage.stage(root, spaceId, files, check);
      await check();
      const { scene, first, last, samples } = spec;
      await attempt.enqueue({ spec: { scene, first, last, samples }, inputs, output: storage.output(prefix) }, deadline);
      raw = await attempt.progress();
    }
    const progress = progressSchema.parse(raw);
    const { phase, done } = progress;
    if (phase === "failed" || done > state.total) throw new Error("Worker failed");
    if (phase === "waiting" && Date.now() >= progress.expires) throw new Error("Worker queue timed out");
    if (phase !== "uploaded") {
      if (phase !== state.phase || done !== state.done) await update(phase, done);
      await job.moveToDelayed(Date.now() + 4000, job.token);
      throw new DelayedError();
    }
    if (done !== state.total) throw new Error("Incomplete render");
    const output = spec.output ?? `render-${run.id}.${spec.last === undefined ? "png" : "mp4"}`;
    const dir = await mkdtemp(join(dirname(root), ".render-"));
    try {
      const staged = join(dir, "result");
      const info = await storage.collect(prefix, staged, progress.bytes, progress.digest);
      await check();
      await update("publishing", done);
      await publishOutput(root, output, staged);
      await update("completed", done, output);
      await publishSpaceFsChanged(spaceId, { source: "api-fs", changes: [
        { kind: "create", nodeType: "file", path: output, size: info.size, mtimeMs: info.mtimeMs },
      ] }).catch(() => console.warn("Render file notification failed", run.id));
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  } catch (error) {
    if (error instanceof DelayedError) throw error;
    await attempt.revoke();
    throw error;
  }
  await attempt.revoke();
  await storage.clear(prefix).catch(() => console.warn("Render storage cleanup pending", run.id));
}

registerSystemJob(BLENDER_RENDER, async (job) => {
  const id = z.uuid().parse(job.data.taskRunId);
  const owned = and(eq(taskRuns.id, id), eq(taskRuns.taskType, BLENDER_RENDER), eq(taskRuns.jobId, job.id ?? ""));
  const [run] = await db.select().from(taskRuns).where(and(owned, inArray(taskRuns.status, ["pending", "running"])));
  if (!run) return;
  try {
    if (run.status === "pending") {
      const now = new Date();
      const [started] = await db.update(taskRuns).set({
        status: "running", startedAt: now, attemptCount: 1, updatedAt: now,
        result: sql`${taskRuns.result} || '{"phase":"preparing"}'::jsonb`,
      }).where(and(owned, eq(taskRuns.status, "pending"))).returning();
      if (!started) return;
      await notify(started);
      await advance(started, job);
    } else {
      await advance(run, job);
    }
  } catch (error) {
    if (error instanceof DelayedError) throw error;
    // Only expose a fixed message: transport errors can include signed URLs.
    const cancelled = sql`${taskRuns.result}->>'phase' = 'cancelled'`;
    const [ended] = await db.update(taskRuns).set({
      status: sql`case when ${cancelled} then 'completed' else 'failed' end`,
      result: sql`case when ${cancelled} then '{"phase":"cancelled"}'::jsonb else '{"phase":"failed"}'::jsonb end`,
      errorMessage: sql`case when not (${cancelled}) then 'Blender render failed' end`,
      finishedAt: new Date(), updatedAt: new Date(),
    }).where(and(owned, eq(taskRuns.status, "running"))).returning();
    if (!ended) throw new Error("Render state unavailable");
    await notify(ended);
    if (ended.status === "failed") throw new UnrecoverableError("Blender render failed");
  }
});
