import { GenerationResumeUnsupportedError, type GenerateOptions, type GenerationResult } from "@neta-art/generation";
import type { Job } from "bullmq";
import type { GenerationTaskSubmission } from "@cohub/protocol/generation";
import type { TaskPayload } from "@cohub/protocol/task";

/** The run found a submitted task that the model cannot wait for again, so it failed without submitting twice. */
export class GenerationSubmissionNotResumableError extends Error {
  constructor(readonly submission: GenerationTaskSubmission) {
    super(
      `Generation was submitted to the provider as task ${submission.taskId} by an earlier run that did not finish, ` +
        "and this model cannot resume a submitted task. The task failed without submitting again.",
    );
    this.name = "GenerationSubmissionNotResumableError";
  }
}

export function parseGenerationTaskSubmission(value: unknown): GenerationTaskSubmission | null {
  if (value === undefined || value === null) return null;
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new Error("Invalid generation task payload: submission must be an object");
  }
  const { taskId, submittedAt } = value as Record<string, unknown>;
  if (typeof taskId !== "string" || !taskId) {
    throw new Error("Invalid generation task payload: submission.taskId is required");
  }
  return { taskId, submittedAt: typeof submittedAt === "string" ? submittedAt : new Date(0).toISOString() };
}

type SubmissionJob = Pick<Job, "data" | "updateData">;

/** Stores the provider task on the job before the adapter asks for its status. */
export async function recordGenerationSubmission(job: SubmissionJob, taskId: string): Promise<void> {
  const payload = job.data as TaskPayload;
  const submission: GenerationTaskSubmission = { taskId, submittedAt: new Date().toISOString() };
  await job.updateData({ ...payload, data: { ...payload.data, submission } });
}

/**
 * Runs one attempt of a generation whose provider finishes the work after accepting the request.
 *
 * The attempt that submits the request records the accepted task on the job before waiting for it.
 * An attempt that finds a recorded task, such as after the worker was restarted mid-run, waits for
 * that task instead of submitting the request again.
 */
export async function runGenerationAttempt(input: {
  job: SubmissionJob;
  /** Calls the model adapter with `resume` when an earlier attempt already submitted the request. */
  generate: (options: GenerateOptions) => Promise<GenerationResult>;
  /** A recorded task that could not be stored leaves this attempt waiting as before; a restart may then submit again. */
  onSubmissionRecordError: (error: unknown) => void;
}): Promise<{ result: GenerationResult; resumed: boolean }> {
  const { job, generate } = input;
  const submission = parseGenerationTaskSubmission((job.data as TaskPayload).data?.submission);
  if (!submission) {
    const result = await generate({
      onSubmitted: async ({ taskId }) => {
        await recordGenerationSubmission(job, taskId).catch(input.onSubmissionRecordError);
      },
    });
    return { result, resumed: false };
  }
  try {
    return { result: await generate({ resume: { taskId: submission.taskId } }), resumed: true };
  } catch (error) {
    if (error instanceof GenerationResumeUnsupportedError) throw new GenerationSubmissionNotResumableError(submission);
    throw error;
  }
}
