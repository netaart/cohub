import { parseGenerationReserveHold } from "@cohub/core/generation-billing";
import { taskRuns } from "@cohub/db";
import { GENERATION_BILLING_RETRY_TASK_TYPE, GENERATION_TASK_TYPE } from "@cohub/protocol/generation";
import { and, inArray, sql } from "drizzle-orm";
import { db } from "../../db.js";
import { generationReserveHolds } from "../../generation-billing.js";
import { taskQueue } from "../../tasks/enqueue.js";
import { registerSystemJob } from "../registry.js";

export const GENERATION_RESERVE_RENEW_JOB = "generation-reserve-renew";

registerSystemJob(GENERATION_RESERVE_RENEW_JOB, async () => {
  // BullMQ includes retries in backoff and excludes abandoned task rows. Fetch IDs only, never media.
  const jobs = await taskQueue.getRanges(["wait", "prioritized", "active", "delayed"], 0, -1);
  for (let i = 0; i < jobs.length; i += 500) {
    const live = db.select({
      id: sql<string>`case when ${taskRuns.taskType} = ${GENERATION_BILLING_RETRY_TASK_TYPE}
        then (${taskRuns.payload} #>> '{data,taskRunId}')::uuid else ${taskRuns.id} end`,
    }).from(taskRuns).where(and(
      inArray(taskRuns.jobId, jobs.slice(i, i + 500)),
      inArray(taskRuns.taskType, [GENERATION_TASK_TYPE, GENERATION_BILLING_RETRY_TASK_TYPE]),
    ));
    const rows = await db.select({ id: taskRuns.id, hold: sql`${taskRuns.payload} #> '{data,reserveHold}'` })
      .from(taskRuns).where(inArray(taskRuns.id, live));
    await Promise.all(rows.map(async (row) => {
      const hold = parseGenerationReserveHold(row.hold);
      if (hold?.renewable) await generationReserveHolds.renew(row.id, hold.payer);
    }));
  }
  return { jobs: jobs.length };
});
