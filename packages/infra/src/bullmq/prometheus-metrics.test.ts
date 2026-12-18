import assert from "node:assert";
import { test } from "node:test";
import { COHUB_AGENT_TURNS_QUEUE, COHUB_TASKS_QUEUE, exportQueuesPrometheusMetrics } from "./index.js";

const bullmqExposition = (queue: string, labels?: Record<string, string>) => {
  const extra = labels ? Object.entries(labels).map(([key, value]) => `, ${key}="${value}"`).join("") : "";
  return [
    "# HELP bullmq_job_count Number of jobs in the queue by state",
    "# TYPE bullmq_job_count gauge",
    `bullmq_job_count{queue="${queue}", state="waiting"${extra}} 1`,
    `bullmq_job_count{queue="${queue}", state="active"${extra}} 2`,
    "# HELP bullmq_job_completed_total Total number of completed jobs",
    "# TYPE bullmq_job_completed_total counter",
    `bullmq_job_completed_total{queue="${queue}"${extra}} 3`,
    "# HELP bullmq_job_failed_total Total number of failed jobs",
    "# TYPE bullmq_job_failed_total counter",
    `bullmq_job_failed_total{queue="${queue}"${extra}} 4`,
  ].join("\n");
};

const fakeQueue = (name: string) => ({
  name,
  exportPrometheusMetrics: async (labels?: Record<string, string>) => bullmqExposition(name, labels),
});

test("queue metrics declare each family once with its samples grouped", async () => {
  const text = await exportQueuesPrometheusMetrics(
    [fakeQueue(COHUB_TASKS_QUEUE), fakeQueue(COHUB_AGENT_TURNS_QUEUE)],
    { includeQueueDefinitionLabels: true },
  );

  assert.equal(text, [
    "# HELP bullmq_job_count Number of jobs in the queue by state",
    "# TYPE bullmq_job_count gauge",
    'bullmq_job_count{queue="cohub-tasks", state="waiting", owner="worker", criticality="critical"} 1',
    'bullmq_job_count{queue="cohub-tasks", state="active", owner="worker", criticality="critical"} 2',
    'bullmq_job_count{queue="cohub-agent-turns", state="waiting", owner="agent", criticality="critical"} 1',
    'bullmq_job_count{queue="cohub-agent-turns", state="active", owner="agent", criticality="critical"} 2',
    "# HELP bullmq_job_completed_total Total number of completed jobs",
    "# TYPE bullmq_job_completed_total counter",
    'bullmq_job_completed_total{queue="cohub-tasks", owner="worker", criticality="critical"} 3',
    'bullmq_job_completed_total{queue="cohub-agent-turns", owner="agent", criticality="critical"} 3',
    "# HELP bullmq_job_failed_total Total number of failed jobs",
    "# TYPE bullmq_job_failed_total counter",
    'bullmq_job_failed_total{queue="cohub-tasks", owner="worker", criticality="critical"} 4',
    'bullmq_job_failed_total{queue="cohub-agent-turns", owner="agent", criticality="critical"} 4',
    "",
  ].join("\n"));
});
