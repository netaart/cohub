import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { test } from "node:test";
import {
  GENERATION_BILLING_RETRY_TASK_TYPE,
  GENERATION_TASK_TYPE,
  TURN_SPEECH_TASK_TYPE,
  type GenerationTaskResult,
} from "@cohub/protocol/generation";
import type { Worker } from "bullmq";
import { attachTaskWorkerEventLogger } from "../src/task-worker-logging.js";

test("task worker logs generation summaries without altering the completion result", (t) => {
  const worker = new EventEmitter();
  attachTaskWorkerEventLogger(worker as unknown as Worker);
  const result = {
    model: "preview-model",
    output: [{ type: "audio", source: { type: "base64", mediaType: "audio/wav", data: "UklGRmZpeHR1cmU=" } }],
    meta: { previewUrl: "data:audio/wav;base64,UklGRmF1ZGlv" },
  } satisfies GenerationTaskResult;
  const original = structuredClone(result);
  const messages: string[] = [];
  const stdout = t.mock.method(process.stdout, "write", (line: string) => {
    messages.push(JSON.parse(line).message);
    return true;
  });
  const job = { id: "preview-job", attemptsMade: 1 };
  worker.emit("completed", { ...job, name: GENERATION_TASK_TYPE }, result);
  worker.emit("completed", { ...job, name: TURN_SPEECH_TASK_TYPE }, result);
  worker.emit("completed", { ...job, name: GENERATION_BILLING_RETRY_TASK_TYPE }, { ok: true });
  stdout.mock.restore();

  assert.deepEqual(messages, [
    '[Worker] bullmq.job.completed queue=cohub-tasks jobId=preview-job jobName=generation attemptsMade=1 result={"outputCount":1}',
    '[Worker] bullmq.job.completed queue=cohub-tasks jobId=preview-job jobName=generation.speech attemptsMade=1 result={"outputCount":1}',
    '[Worker] bullmq.job.completed queue=cohub-tasks jobId=preview-job jobName=generation.billing_retry attemptsMade=1 result={"ok":true}',
  ]);
  assert.deepEqual(result, original);
});
