import type { GenerationSubmission } from "./generation-task-fetch.js";
import { redisCommandClient } from "./redis.js";

const SUBMISSION_TTL_SECONDS = 6 * 60 * 60;

const keyFor = (taskRunId: string) => `cohub:generation:submission:${taskRunId}`;

/** Lets a requeued task poll its provider submission instead of paying for a second one. */
export const generationSubmissions = {
  async load(taskRunId: string): Promise<GenerationSubmission | null> {
    const saved = await redisCommandClient.get(keyFor(taskRunId));
    return saved ? JSON.parse(saved) as GenerationSubmission : null;
  },
  async save(taskRunId: string, submission: GenerationSubmission) {
    await redisCommandClient.set(keyFor(taskRunId), JSON.stringify(submission), "EX", SUBMISSION_TTL_SECONDS);
  },
  async clear(taskRunId: string) {
    await redisCommandClient.del(keyFor(taskRunId));
  },
};
