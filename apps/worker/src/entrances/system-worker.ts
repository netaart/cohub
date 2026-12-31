import "dotenv/config";
import "../tracing.js";
import { assertBillingProviderAvailable, configureBillingRuntime } from "@cohub/billing";
import { createLogger } from "@cohub/infra/logging";


import { DelayedError, Queue, Worker, type Processor } from "bullmq";
import {
  resolveQueueConcurrencyPerWorkerByName,
  attachWorkerEventLogger,
  closeWorkerGracefully,
  recordJobFailure,
  createBullmqRedisConnection,
  createQueueTelemetry,
  defaultJobRetention,
  getRedisHost,
  COHUB_SYSTEM_QUEUE,
} from "@cohub/infra/bullmq";
import { context, SpanStatusCode, trace } from "@opentelemetry/api";
import { getTracer, extractTrace } from "@cohub/infra/tracing/propagator";
import { assertRequiredConfig, config } from "../config.js";
import { getRegisteredSystemJobs, getSystemJobHandler } from "../system/registry.js";
import { SANDBOX_IDLE_REAPER_JOB } from "../system/jobs/sandbox-idle-reaper/types.js";
import { SPACE_SUSPENSION_JOB } from "../system/space-suspensions.js";
import { ASK_SYSTEM_JOBS, CONTRIBUTION_SYNC_JOB } from "@cohub/protocol";
import { startSystemReferralRewardRetryLoop } from "../system/referral-reward-retry.js";
import { startWorkspaceUsage } from "../system/jobs/workspace-usage/index.js";
import {
  APP_DOMAIN_SWEEP_JOB,
  APP_PROMOTION_STATS_FLUSH_INTERVAL_MS,
  APP_PROMOTION_STATS_FLUSH_JOB,
  APP_PROMOTION_STATS_FLUSH_SCHEDULER_ID,
  APP_VIEW_STATS_FLUSH_INTERVAL_MS,
  APP_VIEW_STATS_FLUSH_JOB,
  APP_VIEW_STATS_FLUSH_SCHEDULER_ID,
} from "@cohub/protocol";

import { APP_RTC_LIVENESS_INTERVAL_MS, APP_RTC_SWEEP_JOB, APP_RTC_SWEEP_SCHEDULER_ID } from "@cohub/core/app-rtc";
import { BYOK_REFRESH_INTERVAL_MS, BYOK_REFRESH_JOB, BYOK_REFRESH_SCHEDULER_ID } from "@cohub/core/byok";
import { CONNECTIONS_RENEW_INTERVAL_MS, CONNECTIONS_RENEW_JOB, CONNECTIONS_RENEW_SCHEDULER_ID } from "@cohub/core/connections";

import "../system/jobs/index.js";

const SANDBOX_IDLE_REAPER_SCHEDULER_ID = "sandbox-idle-reaper-daily";
const APP_DOMAIN_SWEEP_SCHEDULER_ID = "app-domain-sweep-hourly";
/** UTC 00:24 — offset from top-of-hour to reduce collisions with other daily jobs. */
const SANDBOX_IDLE_REAPER_CRON = "24 0 * * *";

/** Pre-rename scheduler ids whose job names no longer have handlers. */
const RETIRED_JOB_SCHEDULER_IDS = [
  "work-view-stats-flush",
  "work-promotion-stats-flush",
  "generation-billing-reconcile",
] as const;

const logger = createLogger({ serviceName: "cohub-worker" });
assertRequiredConfig();
configureBillingRuntime({
  config,
  redis: (await import("../redis.js")).redisCommandClient,
});
await assertBillingProviderAvailable();

const connection = createBullmqRedisConnection(config.bullmqRedisUrl);

const tracer = getTracer("cohub-system-worker");

const processor: Processor = async (job) => {
  const handler = getSystemJobHandler(job.name);
  if (!handler) throw new Error(`No system handler registered for job: ${job.name}`);

  const parentCtx = extractTrace(job.data as unknown as Record<string, unknown>);
  const span = tracer.startSpan("system_worker.job.process", {
    attributes: {
      "job.id": job.id ?? "",
      "job.name": job.name,
      "job.queue": job.queueName,
      "job.attempt": job.attemptsMade,
    },
  });

  return context.with(trace.setSpan(parentCtx, span), async () => {
    try {
      return await handler(job);
    } catch (err) {
      // Idle check reschedules via moveToDelayed + DelayedError; not a failure.
      if (err instanceof DelayedError || (err instanceof Error && err.name === "DelayedError")) {
        span.setStatus({ code: SpanStatusCode.OK });
        throw err;
      }
      span.recordException(err instanceof Error ? err : new Error(String(err)));
      span.setStatus({ code: SpanStatusCode.ERROR, message: String(err) });
      await recordJobFailure(job, err, {
        reason: "system_job_failed",
        meta: {
          jobName: job.name,
          queueName: job.queueName,
        },
      });
      throw err;
    } finally {
      span.end();
    }
  });
};

const systemWorker = new Worker(COHUB_SYSTEM_QUEUE, processor, {
  connection,
  concurrency: resolveQueueConcurrencyPerWorkerByName(COHUB_SYSTEM_QUEUE),
  telemetry: createQueueTelemetry("cohub-system-worker"),
});

const systemQueue = new Queue(COHUB_SYSTEM_QUEUE, { connection });
await systemQueue.upsertJobScheduler(SPACE_SUSPENSION_JOB, { every: 5_000 }, {
  name: SPACE_SUSPENSION_JOB, data: {}, opts: { ...defaultJobRetention, removeOnComplete: true },
});
await systemQueue.upsertJobScheduler(ASK_SYSTEM_JOBS.sweep, { every: 30_000 }, {
  name: ASK_SYSTEM_JOBS.sweep, data: {}, opts: { ...defaultJobRetention, removeOnComplete: true },
});

attachWorkerEventLogger(systemWorker, {
  serviceName: "SystemWorker",
  queueName: COHUB_SYSTEM_QUEUE,
});

logger.info("[SystemWorker] Starting system worker...");
logger.info("[SystemWorker] BullMQ Redis:", getRedisHost(config.bullmqRedisUrl));
logger.info("[SystemWorker] App Redis:", getRedisHost(config.redisUrl));
logger.info("[SystemWorker] Queue:", COHUB_SYSTEM_QUEUE);
logger.info("[SystemWorker] Registered jobs:", getRegisteredSystemJobs());

// BullMQ schedulers are keyed by id, so the work->app rename left orphaned
// schedules firing job names that no longer have handlers. Remove them once
// here; absence is not an error.
for (const schedulerId of RETIRED_JOB_SCHEDULER_IDS) {
  try {
    await systemQueue.removeJobScheduler(schedulerId);
  } catch {
    // Already gone or never existed.
  }
}

try {
  await systemQueue.upsertJobScheduler(
    APP_VIEW_STATS_FLUSH_SCHEDULER_ID,
    { every: APP_VIEW_STATS_FLUSH_INTERVAL_MS },
    {
      name: APP_VIEW_STATS_FLUSH_JOB,
      data: {},
      opts: {
        attempts: 3,
        backoff: { type: "exponential", delay: 1_000 },
        ...defaultJobRetention,
      },
    },
  );
  logger.info("[SystemWorker] Ensured app view stats flush schedule", {
    schedulerId: APP_VIEW_STATS_FLUSH_SCHEDULER_ID,
    intervalMs: APP_VIEW_STATS_FLUSH_INTERVAL_MS,
  });
} catch (error) {
  logger.error("[SystemWorker] Failed to ensure app view stats flush schedule", {
    error: error instanceof Error ? error.message : String(error),
  });
}

try {
  await systemQueue.upsertJobScheduler(
    APP_PROMOTION_STATS_FLUSH_SCHEDULER_ID,
    { every: APP_PROMOTION_STATS_FLUSH_INTERVAL_MS },
    {
      name: APP_PROMOTION_STATS_FLUSH_JOB,
      data: {},
      opts: {
        attempts: 3,
        backoff: { type: "exponential", delay: 1_000 },
        ...defaultJobRetention,
      },
    },
  );
  logger.info("[SystemWorker] Ensured app promotion stats flush schedule", {
    schedulerId: APP_PROMOTION_STATS_FLUSH_SCHEDULER_ID,
    intervalMs: APP_PROMOTION_STATS_FLUSH_INTERVAL_MS,
  });
} catch (error) {
  logger.error("[SystemWorker] Failed to ensure app promotion stats flush schedule", {
    error: error instanceof Error ? error.message : String(error),
  });
}

try {
  await systemQueue.upsertJobScheduler(
    APP_RTC_SWEEP_SCHEDULER_ID,
    { every: APP_RTC_LIVENESS_INTERVAL_MS },
    {
      name: APP_RTC_SWEEP_JOB,
      data: {},
      opts: { attempts: 1, ...defaultJobRetention },
    },
  );
  logger.info("[SystemWorker] Ensured app RTC sweep schedule", {
    schedulerId: APP_RTC_SWEEP_SCHEDULER_ID,
    intervalMs: APP_RTC_LIVENESS_INTERVAL_MS,
  });
} catch (error) {
  logger.error("[SystemWorker] Failed to ensure app RTC sweep schedule", {
    error: error instanceof Error ? error.message : String(error),
  });
}

try {
  await systemQueue.upsertJobScheduler(
    BYOK_REFRESH_SCHEDULER_ID,
    { every: BYOK_REFRESH_INTERVAL_MS },
    {
      name: BYOK_REFRESH_JOB,
      data: {},
      opts: { attempts: 1, ...defaultJobRetention },
    },
  );
  logger.info("[SystemWorker] Ensured BYOK refresh schedule", { schedulerId: BYOK_REFRESH_SCHEDULER_ID });
} catch (error) {
  logger.error("[SystemWorker] Failed to ensure BYOK refresh schedule", {
    error: error instanceof Error ? error.message : String(error),
  });
}

try {
  await systemQueue.upsertJobScheduler(
    CONNECTIONS_RENEW_SCHEDULER_ID,
    { every: CONNECTIONS_RENEW_INTERVAL_MS },
    {
      name: CONNECTIONS_RENEW_JOB,
      data: {},
      opts: { attempts: 1, ...defaultJobRetention },
    },
  );
  logger.info("[SystemWorker] Ensured connections renewal schedule", { schedulerId: CONNECTIONS_RENEW_SCHEDULER_ID });
} catch (error) {
  logger.error("[SystemWorker] Failed to ensure connections renewal schedule", {
    error: error instanceof Error ? error.message : String(error),
  });
}

try {
  await systemQueue.upsertJobScheduler(
    SANDBOX_IDLE_REAPER_SCHEDULER_ID,
    { pattern: SANDBOX_IDLE_REAPER_CRON, tz: "UTC" },
    {
      name: SANDBOX_IDLE_REAPER_JOB,
      data: {},
      opts: {
        attempts: 1,
        ...defaultJobRetention,
        removeOnComplete: { age: 7 * 24 * 3600, count: 30 },
        removeOnFail: { age: 14 * 24 * 3600, count: 50 },
      },
    },
  );
  logger.info("[SystemWorker] Ensured sandbox idle reaper schedule", {
    schedulerId: SANDBOX_IDLE_REAPER_SCHEDULER_ID,
    pattern: SANDBOX_IDLE_REAPER_CRON,
    tz: "UTC",
  });
} catch (error) {
  logger.error("[SystemWorker] Failed to ensure sandbox idle reaper schedule", {
    error: error instanceof Error ? error.message : String(error),
  });
}

try {
  await systemQueue.upsertJobScheduler(
    APP_DOMAIN_SWEEP_SCHEDULER_ID,
    { every: 60 * 60 * 1000 },
    {
      name: APP_DOMAIN_SWEEP_JOB,
      data: {},
      opts: { attempts: 1, ...defaultJobRetention },
    },
  );
  logger.info("[SystemWorker] Ensured app domain sweep schedule", { schedulerId: APP_DOMAIN_SWEEP_SCHEDULER_ID });
} catch (error) {
  logger.error("[SystemWorker] Failed to ensure app domain sweep schedule", {
    error: error instanceof Error ? error.message : String(error),
  });
}

const stopWorkspaceUsage = await startWorkspaceUsage(systemQueue).catch((error) => {
  logger.error("[SystemWorker] Failed to start workspace usage", {
    error: error instanceof Error ? error.message : String(error),
  });
  return async () => undefined;
});

for (const stream of ["wallet", "gifts"]) {
  await systemQueue.upsertJobScheduler(`contributions-${stream}`, { every: 60_000 }, {
    name: CONTRIBUTION_SYNC_JOB,
    data: { stream },
    opts: { attempts: 1, ...defaultJobRetention },
  }).catch((error) => logger.error("Failed to schedule contribution sync", { stream, error }));
}

const stopReferralRewardRetry = startSystemReferralRewardRetryLoop();

const shutdown = async (signal: string) => {
  logger.info(`[SystemWorker] Received ${signal}, shutting down...`);
  stopReferralRewardRetry();
  await stopWorkspaceUsage();
  await closeWorkerGracefully(systemWorker, {
    serviceName: "SystemWorker",
    timeoutMs: Number(process.env.SYSTEM_WORKER_SHUTDOWN_TIMEOUT_MS ?? 300_000),
    pauseBeforeClose: true,
  });
  await systemQueue.close().catch(() => undefined);
  await connection.quit().catch(() => undefined);
  process.exit(0);
};

process.on("SIGTERM", () => shutdown("SIGTERM"));
process.on("SIGINT", () => shutdown("SIGINT"));
