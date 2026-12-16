import assert from "node:assert/strict";
import { test } from "node:test";
import {
  COHUB_BILLING_TOKEN_TYPES,
  COHUB_BILLING_USAGE_TYPES,
  createDisabledBillingOperations,
  type BillingUsageRecordInput,
  type BillingUsageRecordResult,
} from "@cohub/billing";
import { createSpaceWalletBilling, spaceWalletCustomerId } from "@cohub/core/space-wallet";
import type { GenerationBillingPayer, GenerationReserveHold, GenerationTaskData } from "@cohub/protocol/generation";
import type { TaskPayload } from "@cohub/protocol/task";
import type { Job } from "bullmq";
import {
  generationBillingAttempt,
  parseGenerationBillingPayer,
} from "../src/tasks/generation-billing-attempt.js";

type BillingJob = Pick<Job, "data" | "updateData" | "attemptsMade" | "attemptsStarted">;

const submission = { taskId: "task-1", submittedAt: "2026-12-14T00:00:00.000Z" };
const hold = (payer: GenerationBillingPayer): GenerationReserveHold => ({ payer: { type: payer, id: "payer-1" }, amountUsd: 0.5 });

/** Job data plus the attempt counters BullMQ keeps; an update replaces what the next run of the job reads. */
class FakeQueue {
  stored: TaskPayload;

  constructor(data: GenerationTaskData) {
    this.stored = { type: "generation", spaceId: "space-1", userId: "user-1", data };
  }

  /** The job as the worker picks it up on the given start; a job that failed before also reports attemptsMade. */
  fetch(attemptsStarted: number, attemptsMade = 0): BillingJob {
    const queue = this;
    const job: BillingJob = {
      data: structuredClone(queue.stored),
      attemptsMade,
      attemptsStarted,
      async updateData(data) {
        job.data = data as TaskPayload;
        queue.stored = structuredClone(job.data);
      },
    };
    return job;
  }
}

/**
 * In-memory billing with Space wallets enabled. Like the billing service, it debits an operation
 * once per customer: a repeated operation ID for the same customer returns the first result.
 */
function billingService(options: { wallet: number; personal?: number } = { wallet: 10 }) {
  const debits: BillingUsageRecordInput[] = [];
  const warnings: string[] = [];
  const settled = new Map<string, BillingUsageRecordResult>();
  let walletBalance = options.wallet;
  const debit = async (input: BillingUsageRecordInput): Promise<BillingUsageRecordResult> => {
    const key = `${input.userId}:${input.operationId}`;
    const existing = settled.get(key);
    if (existing) return existing;
    debits.push(input);
    const result = { status: "recorded" as const, amountUsd: input.amountUsd, tokenType: "usd_micro_cent", response: null };
    settled.set(key, result);
    return result;
  };
  const billing = {
    ...createDisabledBillingOperations(),
    status: { configured: true, provider: "talesofai" as const },
    async getCreditStatus() {
      return { netUsd: options.personal ?? 0, groups: [] };
    },
    recordUsage: debit,
  };
  const walletBilling = {
    ...billing,
    businessKey: "cohub_space_wallet",
    status: { configured: true, provider: "talesofai" as const },
    async getCreditStatus() {
      return { netUsd: walletBalance, globalAvailableUsd: 0, groups: [] };
    },
    async preflightUsage() {
      return {
        allowed: walletBalance >= 0.5,
        tokenType: "usd_micro_cent",
        estimatedAmountUsd: 0.5,
        availableBalance: walletBalance,
        netBalance: walletBalance,
        shortfall: Math.max(0, 0.5 - walletBalance),
      };
    },
    async recordUsage(input: BillingUsageRecordInput) {
      const result = await debit(input);
      walletBalance -= input.amountUsd;
      return result;
    },
  };
  const service = createSpaceWalletBilling({
    billing,
    walletBilling,
    trialCredit: { allows: async () => true },
    warn: (message) => warnings.push(message),
  });
  return { service, debits, warnings };
}

const usage: BillingUsageRecordInput = {
  spaceId: "space-1",
  userId: "user-1",
  amountUsd: 0.5,
  usageType: COHUB_BILLING_USAGE_TYPES.generationVideo,
  sourceId: "task-run-1",
  operationId: "generation:task-run-1",
  tokenType: COHUB_BILLING_TOKEN_TYPES.usdMicroCent,
  reason: "Generation fake-video",
};

/** Charges the usage the way the worker does for one run of the job. */
async function charge(
  service: ReturnType<typeof billingService>["service"],
  job: BillingJob,
  input: { hold?: GenerationReserveHold; resumed: boolean },
) {
  const attempt = generationBillingAttempt({ job, holdPayer: input.hold?.payer.type ?? null, resumed: input.resumed });
  const request = { ...usage, retryOnly: attempt.retryOnly, payer: attempt.payer };
  const result = await service.recordUsage(attempt.pinPayer ? { ...request, pinPayer: attempt.pinPayer } : request);
  return { attempt, result };
}

const taskData = (extra: Partial<GenerationTaskData> = {}): GenerationTaskData => ({
  model: "fake-video",
  content: [{ type: "text", text: "a paper boat" }],
  ...extra,
});

test("a resumed run without a hold charges the Space wallet once, like a first run", async () => {
  const billing = billingService({ wallet: 0.5, personal: 10 });
  const queue = new FakeQueue(taskData({ submission }));

  const resumed = await charge(billing.service, queue.fetch(2), { resumed: true });

  assert.equal(resumed.attempt.retryOnly, false);
  assert.equal(resumed.result.status, "recorded");
  assert.equal(resumed.result.payer, "space_wallet");
  assert.deepEqual(billing.debits.map((debit) => debit.userId), [spaceWalletCustomerId("space-1")]);

  // The worker dies after the debit and before the job completes; the next run resumes the same task.
  const again = await charge(billing.service, queue.fetch(3), { resumed: true });

  assert.equal(again.attempt.retryOnly, false);
  assert.equal(again.attempt.payer, "space_wallet");
  assert.equal(again.result.status, "recorded");
  assert.deepEqual(billing.debits.map((debit) => debit.userId), [spaceWalletCustomerId("space-1")]);
  assert.equal(parseGenerationBillingPayer(queue.stored.data?.billingPayer), "space_wallet");
});

test("a resumed run with a hold charges the held payer once", async () => {
  const billing = billingService();
  const queue = new FakeQueue(taskData({ submission, reserveHold: hold("personal") }));

  const first = await charge(billing.service, queue.fetch(2), { hold: hold("personal"), resumed: true });
  const again = await charge(billing.service, queue.fetch(3), { hold: hold("personal"), resumed: true });

  assert.equal(first.attempt.retryOnly, false);
  assert.equal(first.attempt.payer, "personal");
  assert.equal(first.result.status, "recorded");
  assert.equal(again.result.status, "recorded");
  assert.deepEqual(billing.debits.map((debit) => debit.userId), ["user-1"]);
  assert.equal(queue.stored.data?.billingPayer, undefined);
});

test("a rerun that did not resume a task keeps the retry rules", async () => {
  const skipped = billingService();
  const queue = new FakeQueue(taskData());
  const retried = await charge(skipped.service, queue.fetch(2), { resumed: false });

  assert.equal(retried.attempt.retryOnly, true);
  assert.equal(retried.attempt.payer, null);
  assert.equal(retried.attempt.pinPayer, undefined);
  assert.equal(retried.result.status, "skipped");
  assert.deepEqual(skipped.debits, []);
  assert.ok(skipped.warnings.some((message) => message.includes("manual billing verification")));
  assert.equal(queue.stored.data?.billingPayer, undefined);

  const held = billingService();
  const heldRetried = await charge(held.service, queue.fetch(2, 1), { hold: hold("personal"), resumed: false });

  assert.equal(heldRetried.attempt.retryOnly, true);
  assert.equal(heldRetried.attempt.payer, "personal");
  assert.equal(heldRetried.result.status, "recorded");
  assert.deepEqual(held.debits.map((debit) => debit.userId), ["user-1"]);
});

test("a first run charges once and stores the payer it used", async () => {
  const billing = billingService();
  const queue = new FakeQueue(taskData());

  const first = await charge(billing.service, queue.fetch(1), { resumed: false });

  assert.equal(first.attempt.retryOnly, false);
  assert.equal(first.result.status, "recorded");
  assert.deepEqual(billing.debits.map((debit) => debit.userId), [spaceWalletCustomerId("space-1")]);
  assert.equal(parseGenerationBillingPayer(queue.stored.data?.billingPayer), "space_wallet");
});

test("a stored payer that cannot be read fails the run", () => {
  assert.throws(() => parseGenerationBillingPayer("team"), /billingPayer must be personal or space_wallet/);
  assert.equal(parseGenerationBillingPayer(null), null);
});
