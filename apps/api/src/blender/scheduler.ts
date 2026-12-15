import { randomUUID } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { dirname, join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { spaces, taskRuns } from "@cohub/db";
import { blenderRenderSchema } from "@cohub/protocol/task";
import { and, asc, eq, isNull, lt, sql } from "drizzle-orm";
import * as z from "zod";
import { db } from "../db/index.js";
import { dispatchSpaceFsChanged } from "../space-events.js";
import { getSpaceRoot } from "../space-fs.js";
import { isLocalSpace } from "../space-fs-backend.js";
import { AllocationRejected, type AutoDL } from "./autodl.js";
import { fileVersion, publishOutput } from "./files.js";
import { enabled, notify, renderQueue, type Run } from "./queue.js";
import { MAX_OUTPUT, type RenderStorage } from "./storage.js";

const stateSchema = z.object({
  phase: z.string(), total: z.number().int(), done: z.number().int().default(0),
  attempt: z.uuid(), issued: z.number().optional(), uuid: z.string().optional(), output: z.string().optional(),
});
const progressSchema = z.discriminatedUnion("phase", [
  z.object({ phase: z.enum(["downloading", "rendering", "encoding", "failed"]), done: z.number().int().nonnegative() }),
  z.object({ phase: z.literal("uploaded"), done: z.number().int(), bytes: z.number().int().positive().max(MAX_OUTPUT), digest: z.string().regex(/^[0-9a-f]{64}$/) }),
]);
const pending = and(renderQueue, eq(taskRuns.status, "pending"));
const running = and(renderQueue, eq(taskRuns.status, "running"));
const queueLimit = 15 * 60_000;

async function claim() {
  return db.transaction(async (tx) => {
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext('blender.render'))`);
    const active = await tx.select({ user: taskRuns.userUuid }).from(taskRuns).where(running);
    if (active.length >= 2) return;
    const [job] = await tx.select().from(taskRuns).where(and(pending,
      active[0] ? sql`${taskRuns.userUuid} <> ${active[0].user}` : undefined,
    )).orderBy(asc(taskRuns.createdAt)).limit(1).for("update", { skipLocked: true });
    if (!job) return;
    const spec = blenderRenderSchema.parse(job.payload.data?.spec);
    const total = (spec.last ?? spec.first) - spec.first + 1;
    const [run] = await tx.update(taskRuns).set({ status: "running", startedAt: new Date(), updatedAt: new Date(),
      attemptCount: 1, result: { phase: "preparing", total, attempt: randomUUID() },
    }).where(eq(taskRuns.id, job.id)).returning();
    return run;
  });
}

async function authorized(run: Run) {
  if (!run.spaceId || !run.userUuid || !enabled(run.spaceId, run.userUuid) || await isLocalSpace(run.spaceId)) return false;
  const [owner] = await db.select({ id: spaces.id }).from(spaces).where(and(
    eq(spaces.id, run.spaceId), eq(spaces.userUuid, run.userUuid), isNull(spaces.suspendedAt),
  ));
  return Boolean(owner);
}

class Render {
  private readonly state: z.infer<typeof stateSchema>;
  private readonly prefix: string;
  private readonly name: string;
  private readonly root: string;
  private readonly spaceId: string;
  private readonly started: number;
  private readonly spec;
  private readonly owned;

  constructor(private run: Run, private gpu: AutoDL, private storage: RenderStorage) {
    if (!run.startedAt || !run.spaceId) throw new Error("Unassigned Blender task");
    this.spaceId = run.spaceId;
    this.started = run.startedAt.getTime();
    this.state = stateSchema.parse(run.result);
    this.spec = blenderRenderSchema.parse(run.payload.data?.spec);
    this.root = getSpaceRoot(run.spaceId);
    this.prefix = `blender/${run.spaceId}/attempts/${this.state.attempt}`;
    this.name = `render-${this.state.attempt.replaceAll("-", "").slice(0, 20)}`;
    this.owned = and(running, eq(taskRuns.id, run.id), sql`${taskRuns.result}->>'attempt' = ${this.state.attempt}`);
  }

  private async check() {
    const [row] = await db.select({ result: taskRuns.result }).from(taskRuns).where(this.owned);
    if (!row || stateSchema.parse(row.result).phase === "cancelled" || !await authorized(this.run)) throw new Error("Render revoked");
    if (Date.now() - this.started > 55 * 60_000) throw new Error("Render timed out");
  }

  private async update(phase: string, done = this.state.done, extra: { issued?: number; output?: string } = {}) {
    const next = { ...this.state, phase, done, ...extra };
    const [updated] = await db.update(taskRuns).set({ result: next, updatedAt: new Date() })
      .where(and(this.owned, sql`${taskRuns.result}->>'phase' <> 'cancelled'`)).returning();
    if (!updated) throw new Error("Render no longer active");
    this.state.phase = phase;
    this.state.done = done;
    await notify(updated);
  }

  private async launch() {
    const files = z.array(fileVersion).parse(this.run.payload.data?.files);
    const inputs = await this.storage.stage(this.root, this.spaceId, files, () => this.check());
    const manifest = await this.storage.issue(this.prefix, { spec: this.spec, inputs });
    await this.check();
    const issued = Date.now();
    // Record intent before the non-idempotent POST. Cancellation can win this update.
    await this.update("starting", 0, { issued });
    this.state.issued = issued;
    try {
      this.state.uuid = await this.gpu.create(this.name, manifest);
    } catch (error) {
      if (error instanceof AllocationRejected) {
        this.state.issued = undefined;
        throw error;
      }
      // An ambiguous response may still have started the worker. Never POST a second time.
      console.warn("Reconciling AutoDL allocation", this.run.id, this.name);
      return;
    }
    await this.update("starting");
  }

  private async waitForOutput() {
    const issued = this.state.issued;
    if (!issued) throw new Error("No render allocation");
    for (;;) {
      await this.check();
      const raw = await this.storage.progress(this.prefix);
      if (raw !== null) {
        const progress = progressSchema.parse(raw);
        if (progress.phase === "failed" || progress.done > this.state.total) throw new Error("Worker failed");
        if (progress.phase === "uploaded") {
          if (progress.done !== this.state.total) throw new Error("Incomplete render");
          return progress;
        }
        if (progress.phase !== this.state.phase || progress.done !== this.state.done) await this.update(progress.phase, progress.done);
      } else if (Date.now() - issued > queueLimit) throw new Error("GPU unavailable");
      await sleep(4000);
    }
  }

  private async collect() {
    const { bytes, digest, done } = await this.waitForOutput();
    const output = this.spec.output ?? `render-${this.run.id}.${this.spec.last === undefined ? "png" : "mp4"}`;
    const dir = await mkdtemp(join(dirname(this.root), ".render-"));
    try {
      const staged = join(dir, "result");
      const info = await this.storage.collect(this.prefix, staged, bytes, digest);
      await this.check();
      await this.update("publishing", done);
      await publishOutput(this.root, output, staged);
      await this.update("publishing", done, { output });
      await dispatchSpaceFsChanged(this.spaceId, { source: "api-fs", changes: [
        { kind: "create", nodeType: "file", path: output, size: bytes, mtimeMs: info.mtimeMs },
      ] }).catch(() => console.warn("Render file notification failed", this.run.id));
      return output;
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  }

  private async release() {
    if (this.state.issued) {
      const deployment = await this.gpu.find(this.name);
      if (!deployment && !this.state.uuid && Date.now() - this.state.issued > queueLimit) {
        console.error("No allocation visible after the entire startup window", this.run.id, this.name);
        return;
      }
      if (!deployment || (this.state.uuid && deployment.uuid !== this.state.uuid)) throw new Error("Unconfirmed allocation");
      if (deployment.status !== "stopped") {
        await this.gpu.stop(deployment.uuid);
        if ((await this.gpu.find(this.name))?.status !== "stopped") throw new Error("Shutdown pending");
      }
    }
  }

  async execute() {
    let output = this.state.output;
    const cancelled = this.state.phase === "cancelled";
    try {
      if (!cancelled && !output) {
        await this.check();
        if (this.state.phase === "preparing") await this.launch();
        output = await this.collect();
      }
    } catch {
      // Never propagate provider response bodies or signed URLs to Tasks or logs.
      console.warn("Render interrupted", this.run.id, this.state.phase);
    }
    for (;;) {
      try {
        await this.release();
        break;
      } catch {
        console.error("Render allocation requires reconciliation", this.run.id, this.name);
        await sleep(15000);
      }
    }
    const [ended] = await db.update(taskRuns).set({
      status: output ? "completed" : sql`case when ${taskRuns.result}->>'phase' = 'cancelled' then 'completed' else 'failed' end`,
      result: sql`case when ${taskRuns.result}->>'phase' = 'cancelled' then '{"phase":"cancelled"}'::jsonb else ${JSON.stringify({ phase: output ? "completed" : "failed", output, done: this.state.done, total: this.state.total })}::jsonb end`,
      errorMessage: output ? null : sql`case when ${taskRuns.result}->>'phase' <> 'cancelled' then ${`Render failed during ${this.state.phase}`} end`,
      finishedAt: new Date(), updatedAt: new Date(),
    }).where(this.owned).returning();
    await this.storage.clear(this.prefix).catch(() => console.warn("Render storage cleanup pending", this.run.id));
    if (ended) await notify(ended);
  }
}

export async function schedule(gpu: AutoDL, storage: RenderStorage) {
  const active = new Set<string>();
  const start = (run: Run) => {
    active.add(run.id);
    void new Render(run, gpu, storage).execute().finally(() => active.delete(run.id));
  };
  for (const run of await db.select().from(taskRuns).where(running)) start(run);
  for (;;) {
    const expired = await db.update(taskRuns).set({ status: "failed", result: { phase: "failed" },
      errorMessage: "GPU queue timed out", finishedAt: new Date(), updatedAt: new Date(),
    }).where(and(pending, lt(taskRuns.createdAt, new Date(Date.now() - queueLimit)))).returning();
    for (const run of expired) await notify(run);
    if (active.size < 2) {
      const run = await claim();
      if (run) {
        await notify(run);
        start(run);
      }
    }
    await sleep(3000);
  }
}
