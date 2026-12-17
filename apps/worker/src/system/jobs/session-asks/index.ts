import { ASK_SYSTEM_JOBS, type AskContinueJobData } from "@cohub/protocol";
import type { Job } from "bullmq";
import { askService } from "../../../asks.js";
import { registerSystemJob } from "../../registry.js";

registerSystemJob(ASK_SYSTEM_JOBS.continue, async (job: Job) => {
  const { askId } = job.data as AskContinueJobData;
  return { askId, outcome: await askService.proceed(askId) };
});

registerSystemJob(ASK_SYSTEM_JOBS.sweep, async () => askService.sweep());
