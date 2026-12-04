import { createQueueTelemetry } from "@cohub/infra/bullmq";
import { TelemetryAttributes } from "bullmq";

export function createTaskWorkerTelemetry() {
  const telemetry = createQueueTelemetry("cohub-worker");
  const startSpan = telemetry.tracer.startSpan.bind(telemetry.tracer);
  telemetry.tracer.startSpan = (...args) => {
    const span = startSpan(...args);
    const setAttributes = span.setAttributes.bind(span);
    const addEvent = span.addEvent.bind(span);
    let omitResult = false;

    // BullMQ sets the job name on the process span before adding the completion event.
    span.setAttributes = (attributes) => {
      const jobName = attributes[TelemetryAttributes.JobName];
      if (jobName === "generation" || jobName === "generation.speech") omitResult = true;
      setAttributes(attributes);
    };
    span.addEvent = (...eventArgs) => {
      const [event, attributes] = eventArgs;
      if (omitResult && event === "job completed" && attributes) {
        const { [TelemetryAttributes.JobResult]: _, ...metadata } = attributes;
        eventArgs[1] = metadata;
      }
      addEvent(...eventArgs);
    };
    return span;
  };
  return telemetry;
}
