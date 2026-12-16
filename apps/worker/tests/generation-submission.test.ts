import assert from "node:assert/strict";
import { test } from "node:test";
import {
  GenerationResumeUnsupportedError,
  type GenerateOptions,
  type GenerationResult,
} from "@neta-art/generation";
import type { GenerationTaskData } from "@cohub/protocol/generation";
import type { TaskPayload } from "@cohub/protocol/task";
import type { Job } from "bullmq";
import { withGenerationRetry } from "../src/generation-errors.js";
import {
  GenerationSubmissionNotResumableError,
  parseGenerationTaskSubmission,
  runGenerationAttempt,
} from "../src/tasks/generation-submission.js";

type QueueJob = Pick<Job, "data" | "updateData">;

/** Keeps job data the way the queue does: an update replaces what the next run of the job reads. */
class FakeQueue {
  stored: TaskPayload;

  constructor(data: GenerationTaskData) {
    this.stored = { type: "generation", spaceId: "space-1", userId: "user-1", data };
  }

  /** A worker picking the job up, as a restarted worker does once the run was marked stalled. */
  fetch(): QueueJob {
    const queue = this;
    const job: QueueJob = {
      data: structuredClone(queue.stored),
      async updateData(data) {
        job.data = data as TaskPayload;
        queue.stored = structuredClone(job.data);
      },
    };
    return job;
  }
}

type AdapterOptions = { resumable: boolean; stopAt?: "beforeSubmit" | "whilePolling" };

/** An in-memory submit-then-poll adapter that follows the SDK client contract. */
function fakeAdapter(options: AdapterOptions) {
  const state = {
    submits: 0,
    polls: 0,
    calls: [] as string[],
    /** What the queue held when the adapter first asked the provider for the task status. */
    storedAtFirstPoll: undefined as unknown,
  };
  let notifyStopped: (() => void) | undefined;
  const stopped = new Promise<void>((resolve) => {
    notifyStopped = resolve;
  });
  /** The worker disappears here: the run never finishes and never reports anything back. */
  const disappear = (): Promise<never> => {
    notifyStopped?.();
    return new Promise<never>(() => undefined);
  };
  const poll = async (taskId: string): Promise<GenerationResult> => {
    state.polls += 1;
    state.storedAtFirstPoll ??= readStored?.();
    if (options.stopAt === "whilePolling") return disappear();
    return {
      content: [{ type: "video", source: { type: "url", url: `https://example.com/${taskId}.mp4` } }],
      cost: 0.5,
    };
  };
  const generate = async (call: GenerateOptions): Promise<GenerationResult> => {
    if (call.resume) {
      state.calls.push(`resume:${call.resume.taskId}`);
      if (!options.resumable) throw new GenerationResumeUnsupportedError("fake.video");
      return poll(call.resume.taskId);
    }
    state.calls.push("submit");
    if (options.stopAt === "beforeSubmit") return disappear();
    state.submits += 1;
    const taskId = `task-${state.submits}`;
    await call.onSubmitted?.({ taskId });
    return poll(taskId);
  };
  let readStored: (() => unknown) | undefined;
  return { state, generate, stopped, observeStorage: (read: () => unknown) => (readStored = read) };
}

const taskData = (): GenerationTaskData => ({ model: "fake-video", content: [{ type: "text", text: "a paper boat" }] });

function attempt(queue: FakeQueue, adapter: ReturnType<typeof fakeAdapter>) {
  return runGenerationAttempt({ job: queue.fetch(), generate: adapter.generate, onSubmissionRecordError: () => undefined });
}

test("the first run submits once and stores the provider task before asking for its status", async () => {
  const queue = new FakeQueue(taskData());
  const adapter = fakeAdapter({ resumable: true });
  adapter.observeStorage(() => queue.stored.data?.submission);

  const { result, resumed } = await attempt(queue, adapter);

  assert.equal(resumed, false);
  assert.equal(adapter.state.submits, 1);
  assert.deepEqual(adapter.state.calls, ["submit"]);
  const storedAtFirstPoll = parseGenerationTaskSubmission(adapter.state.storedAtFirstPoll);
  assert.equal(storedAtFirstPoll?.taskId, "task-1");
  assert.equal(typeof storedAtFirstPoll?.submittedAt, "string");
  assert.match(String(result.content[0]?.source.url), /task-1\.mp4$/);
  assert.equal(result.cost, 0.5);
});

test("a run interrupted while waiting resumes the stored task without submitting again", async () => {
  const queue = new FakeQueue(taskData());
  const interrupted = fakeAdapter({ resumable: true, stopAt: "whilePolling" });
  void attempt(queue, interrupted);
  await interrupted.stopped;
  const stored = queue.stored.data?.submission;
  assert.equal(parseGenerationTaskSubmission(stored)?.taskId, "task-1");

  const restarted = fakeAdapter({ resumable: true });
  const { result, resumed } = await attempt(queue, restarted);

  assert.equal(resumed, true);
  assert.equal(restarted.state.submits, 0);
  assert.deepEqual(restarted.state.calls, ["resume:task-1"]);
  assert.match(String(result.content[0]?.source.url), /task-1\.mp4$/);
  assert.equal(result.cost, 0.5);
  assert.deepEqual(queue.stored.data?.submission, stored);
});

test("a model that cannot resume fails the rerun explicitly and never submits again", async () => {
  const queue = new FakeQueue({
    ...taskData(),
    submission: { taskId: "task-1", submittedAt: "2026-12-14T00:00:00.000Z" },
  });
  const adapter = fakeAdapter({ resumable: false });
  let gatewayRequests = 0;
  const generate = (options: GenerateOptions) => {
    gatewayRequests += 1;
    return adapter.generate(options);
  };
  const rerun = () =>
    withGenerationRetry(
      () => runGenerationAttempt({ job: queue.fetch(), generate, onSubmissionRecordError: () => undefined }),
      {
        gatewayRequests: () => gatewayRequests,
        onRetry: () => assert.fail("a task that cannot be resumed must not be retried"),
      },
    );

  await assert.rejects(rerun(), (error: unknown) => {
    assert.ok(error instanceof GenerationSubmissionNotResumableError);
    assert.equal(error.submission.taskId, "task-1");
    assert.match(error.message, /task-1 by an earlier run that did not finish/);
    assert.match(error.message, /failed without submitting again/);
    return true;
  });
  assert.equal(adapter.state.submits, 0);
  assert.deepEqual(adapter.state.calls, ["resume:task-1"]);
  assert.deepEqual(queue.stored.data?.submission, { taskId: "task-1", submittedAt: "2026-12-14T00:00:00.000Z" });
});

test("a run interrupted before submitting submits once when it is rerun", async () => {
  const queue = new FakeQueue(taskData());
  const interrupted = fakeAdapter({ resumable: true, stopAt: "beforeSubmit" });
  void attempt(queue, interrupted);
  await interrupted.stopped;
  assert.equal(queue.stored.data?.submission, undefined);

  const restarted = fakeAdapter({ resumable: true });
  const { result, resumed } = await attempt(queue, restarted);

  assert.equal(resumed, false);
  assert.equal(restarted.state.submits, 1);
  assert.deepEqual(restarted.state.calls, ["submit"]);
  assert.equal(parseGenerationTaskSubmission(queue.stored.data?.submission)?.taskId, "task-1");
  assert.match(String(result.content[0]?.source.url), /task-1\.mp4$/);
});

test("a stored task that cannot be read fails the run instead of submitting again", () => {
  assert.throws(() => parseGenerationTaskSubmission({ taskId: "" }), /submission.taskId is required/);
  assert.throws(() => parseGenerationTaskSubmission("task-1"), /submission must be an object/);
  assert.equal(parseGenerationTaskSubmission(undefined), null);
  assert.equal(parseGenerationTaskSubmission(null), null);
});

test("a provider task that cannot be stored does not interrupt the run", async () => {
  const adapter = fakeAdapter({ resumable: true });
  const errors: unknown[] = [];
  const job: QueueJob = {
    data: { type: "generation", data: taskData() },
    updateData: async () => {
      throw new Error("redis unavailable");
    },
  };

  const { result, resumed } = await runGenerationAttempt({
    job,
    generate: adapter.generate,
    onSubmissionRecordError: (error) => errors.push(error),
  });

  assert.equal(resumed, false);
  assert.match(String(result.content[0]?.source.url), /task-1\.mp4$/);
  assert.equal(adapter.state.polls, 1);
  assert.equal(errors.length, 1);
  assert.match(String(errors[0]), /redis unavailable/);
});
