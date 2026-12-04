import { attachWorkerEventLogger, COHUB_TASKS_QUEUE } from "@cohub/infra/bullmq";
import { isGenerationTaskType } from "@cohub/protocol/generation";
import type { Worker } from "bullmq";

export function attachTaskWorkerEventLogger(worker: Worker) {
  attachWorkerEventLogger(worker, {
    serviceName: "Worker",
    queueName: COHUB_TASKS_QUEUE,
    logCompletedResult: true,
    mapCompletedResultForLog: (jobName, result) => {
      if (!isGenerationTaskType(jobName)) return result;
      const output = result && typeof result === "object" && "output" in result ? result.output : undefined;
      return { outputCount: Array.isArray(output) ? output.length : null };
    },
  });
}
