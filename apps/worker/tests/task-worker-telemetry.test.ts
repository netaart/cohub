import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { test } from "node:test";
import { COHUB_TASKS_QUEUE } from "@cohub/infra/bullmq";
import { trace } from "@opentelemetry/api";
import { InMemorySpanExporter, SimpleSpanProcessor } from "@opentelemetry/sdk-trace-base";
import { NodeTracerProvider } from "@opentelemetry/sdk-trace-node";
import { type IQueueBackend, Job, TelemetryAttributes, Worker } from "bullmq";
import { createTaskWorkerTelemetry } from "../src/task-worker-telemetry.js";

test("User Worker exports generation completions without the job result", async (t) => {
  const exporter = new InMemorySpanExporter();
  const provider = new NodeTracerProvider({ spanProcessors: [new SimpleSpanProcessor(exporter)] });
  provider.register();
  t.after(() => provider.shutdown());

  let storedResult: unknown;
  const backend = Object.assign(new EventEmitter(), {
    waitUntilReady: async () => {},
    close: async () => {},
    moveToCompleted: async (_job: unknown, result: unknown) => {
      storedResult = result;
      return { finishedOn: Date.now() };
    },
  });
  const result = { output: "synthetic result" };
  const worker = new Worker(
    COHUB_TASKS_QUEUE,
    async () => {
      trace.getActiveSpan()?.addEvent("processor event");
      return result;
    },
    { autorun: false, connection: {}, telemetry: createTaskWorkerTelemetry() },
    () => backend as unknown as IQueueBackend,
  );
  t.after(() => worker.close());

  for (const name of ["generation", "generation.speech", "run_command"]) {
    const job = new Job(worker, name, {}, {}, name);
    await worker.processJob(job, "test-token", () => false);
    assert.equal(storedResult, result);
    assert.equal(job.returnvalue, result);

    const span = exporter.getFinishedSpans().find((span) =>
      span.name === `process ${COHUB_TASKS_QUEUE}` && span.attributes[TelemetryAttributes.JobName] === name,
    );
    assert.ok(span);
    assert.ok(span.events.some((event) => event.name === "processor event"));
    const completion = span.events.find((event) => event.name === "job completed");
    assert.ok(completion);
    if (name === "run_command") {
      assert.equal(completion.attributes?.[TelemetryAttributes.JobResult], JSON.stringify(result));
    } else {
      assert.ok(!Object.hasOwn(completion.attributes ?? {}, TelemetryAttributes.JobResult));
    }
  }
});
