import { claimAskCall, createAskService } from "@cohub/core/asks";
import { publishSessionAwaitingInput } from "./awaiting-input.js";
import { enqueueAgentTurnJob } from "./agent-turn-queue.js";
import { createBatchDrizzlePermissionStore } from "@cohub/core/permissions";
import { COHUB_SYSTEM_QUEUE, createBullmqQueue, defaultJobRetention } from "@cohub/infra/bullmq";
import { injectTrace } from "@cohub/infra/tracing/propagator";
import { ASK_SYSTEM_JOBS, NOTIFICATION_SEND_JOB, RUNTIME_ASK_CHANNEL, type AskContinueJobData, type NotificationSendJobData, type RuntimeAskSettled } from "@cohub/protocol";
import { config } from "./config.js";
import { db } from "./db/index.js";
import { getSessionDomainServices } from "./session-services.js";
import { redisCommandClient } from "./redis.js";
import { isSpaceSuspended } from "./space-suspension.js";

const queue = createBullmqQueue<AskContinueJobData | NotificationSendJobData>(COHUB_SYSTEM_QUEUE, {
  redisUrl: config.bullmqRedisUrl,
  telemetryServiceName: "cohub-api-asks",
});

export const askService = createAskService({
  db,
  services: () => getSessionDomainServices(),
  permissions: createBatchDrizzlePermissionStore(db, isSpaceSuspended),
  enqueueContinue: (askId) => queue.add(ASK_SYSTEM_JOBS.continue, { askId, trace: injectTrace() }, {
    jobId: `ask-continue-${askId}`,
    attempts: 3,
    backoff: { type: "exponential", delay: 5_000 },
    // The id dedupes concurrent requests; a finished job must not block the sweep's retry.
    removeOnComplete: true,
    removeOnFail: true,
  }),
  wakeSession: ({ spaceId, sessionId }) => enqueueAgentTurnJob({ spaceId, sessionId, reason: "ask" }),
  notify: (items) => queue.add(NOTIFICATION_SEND_JOB, { items }, { attempts: 3, backoff: { type: "exponential", delay: 5_000 }, ...defaultJobRetention }),
  onChanged: ({ sessionId }) => publishSessionAwaitingInput(sessionId),
  onLiveSettled: (ask) => ask.turnId && ask.status !== "pending" && ask.status !== "expired"
    ? redisCommandClient.publish(RUNTIME_ASK_CHANNEL, JSON.stringify({
      type: "runtime.ask.settled", spaceId: ask.spaceId, sessionId: ask.sessionId, turnId: ask.turnId, askId: ask.id,
      status: ask.status, cancelReason: ask.cancelReason, answers: ask.answers,
    } satisfies RuntimeAskSettled))
    : Promise.resolve(),
  claimToolCall: async (toolCallId) => await claimAskCall(redisCommandClient, toolCallId, "ask") === "ask",
});
