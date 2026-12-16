import type { Job } from "bullmq";
import type { GenerationBillingPayer } from "@cohub/protocol/generation";
import type { TaskPayload } from "@cohub/protocol/task";

type BillingJob = Pick<Job, "data" | "updateData" | "attemptsMade" | "attemptsStarted">;

export function parseGenerationBillingPayer(value: unknown): GenerationBillingPayer | null {
  if (value === undefined || value === null) return null;
  if (value !== "personal" && value !== "space_wallet") {
    throw new Error("Invalid generation task payload: billingPayer must be personal or space_wallet");
  }
  return value;
}

/** Stores the chosen payer on the job before the debit, so a later run charges the same payer under the same operation. */
export async function pinGenerationBillingPayer(
  job: Pick<Job, "data" | "updateData">,
  payer: GenerationBillingPayer,
): Promise<GenerationBillingPayer> {
  const payload = job.data as TaskPayload;
  const pinned = parseGenerationBillingPayer(payload.data?.billingPayer);
  if (pinned) return pinned;
  await job.updateData({ ...payload, data: { ...payload.data, billingPayer: payer } });
  return payer;
}

/**
 * How one run charges the usage of a generation.
 *
 * A run that resumed a provider task an earlier run submitted bills like the first run: that earlier
 * run was interrupted before it could bill, and the charge stays idempotent through the operation ID
 * and the payer stored on the job. Any other rerun is a retry of a run that may already have billed
 * and keeps the retry rules.
 */
export function generationBillingAttempt(input: {
  job: BillingJob;
  /** The payer a reserve hold already fixed. */
  holdPayer: GenerationBillingPayer | null;
  /** The run waited for a task an earlier run submitted. */
  resumed: boolean;
}): {
  retryOnly: boolean;
  payer: GenerationBillingPayer | null;
  pinPayer?: (payer: GenerationBillingPayer) => Promise<GenerationBillingPayer>;
} {
  const { job, holdPayer, resumed } = input;
  if (!resumed && (job.attemptsMade > 0 || job.attemptsStarted > 1)) {
    return { retryOnly: true, payer: holdPayer };
  }
  const pinned = parseGenerationBillingPayer((job.data as TaskPayload).data?.billingPayer);
  return {
    retryOnly: false,
    payer: holdPayer ?? pinned,
    pinPayer: (payer) => pinGenerationBillingPayer(job, payer),
  };
}
