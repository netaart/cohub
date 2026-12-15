import { ASK_SYSTEM_JOBS, type AskContinueJobData } from "@cohub/protocol";
import { DelayedError, type Job } from "bullmq";
import { askService } from "../../../asks.js";
import { registerSystemJob } from "../../registry.js";

const DEFERRED_RECHECK_MS = 3_000;
const DEFERRED_RECHECK_MAX_MS = 60_000;

registerSystemJob(ASK_SYSTEM_JOBS.continue, async (job: Job) => {
  const { askId, waits = 0 } = job.data as AskContinueJobData;
  const outcome = await askService.proceed(askId);
  if (outcome !== "deferred") return { askId, outcome };
  if (!job.token) throw new Error(`ask continue job missing token askId=${askId}`);
  await job.updateData({ ...job.data, waits: waits + 1 });
  await job.moveToDelayed(Date.now() + Math.min(DEFERRED_RECHECK_MS * 2 ** waits, DEFERRED_RECHECK_MAX_MS), job.token);
  throw new DelayedError();
});

registerSystemJob(ASK_SYSTEM_JOBS.sweep, async () => askService.sweep());
